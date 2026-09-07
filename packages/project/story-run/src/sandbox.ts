/**
 * Everything one run does on its sandbox machine: the per-run checkout it is
 * given, the commands it runs there, and the diff it is judged on.
 *
 * Every command in this module travels the remote-host domain's pooled SSH
 * connection, so the harness machine never holds the repository. The GitHub
 * token reaches the clone over that connection's stdin and is read into a
 * shell variable rather than written into the command line or into
 * `.git/config`: an argv on the sandbox is readable by every account on it,
 * and a token left in a clone outlives the run that needed it.
 *
 * @module @deepseek-ai/dsh-story-run/src/sandbox
 */

import { shellQuote } from '@deepseek-ai/dsh-remote-host'
import type { RemoteExecutionAddress, SshConnection } from '@deepseek-ai/dsh-remote-host'
import { sshExec } from '@deepseek-ai/dsh-remote-host'

/** The outcome of one command this module ran on the sandbox. */
export interface SandboxCommandOutcome {
  /** The command as it was sent, with no credential material in it. */
  readonly command: string
  /** Exit status; null when a signal ended the command. */
  readonly exitCode: number | null
  /** Captured stdout, truncated at the caller's budget. */
  readonly stdout: string
  /** Captured stderr, truncated at the caller's budget. */
  readonly stderr: string
}

/** Per-call budgets for one sandbox command. */
export interface SandboxCommandBudget {
  /** Per-stream capture budget in bytes. */
  readonly maxBytes: number
  /** Whole-command deadline in milliseconds. */
  readonly timeoutMs: number
  /** Cancels the command when it fires. */
  readonly signal?: AbortSignal
}

/** What {@link provisionCheckout} needs to create one run's working copy. */
export interface ProvisionRequest {
  /** Absolute directory on the sandbox the checkout is created at. */
  readonly workdir: string
  /** Plain HTTPS remote to clone, never token-bearing. */
  readonly remoteUrl: string
  /**
   * Branch to clone, and the branch the run's diff and pull request are
   * measured against. Created from an empty root commit and pushed when the
   * remote has no branches at all; see {@link provisionScript}.
   */
  readonly baseBranch: string
  /** Branch created for this run's commits. */
  readonly workBranch: string
  /** GitHub token, delivered over stdin and never stored on the sandbox. */
  readonly token: string
  /** `user.name` recorded on this checkout's commits. */
  readonly committerName: string
  /** `user.email` recorded on this checkout's commits. */
  readonly committerEmail: string
}

/**
 * A sandbox command that exited non-zero, carrying the streams a person needs
 * to see why. The message never repeats the command's environment, which is
 * where the token was.
 */
export class SandboxCommandError extends Error {
  /**
   * @param outcome - the failed command and its captured output.
   */
  constructor(readonly outcome: SandboxCommandOutcome) {
    super(`sandbox command failed (exit ${String(outcome.exitCode)}): ${outcome.stderr.trim() || outcome.stdout.trim()}`)
    this.name = 'SandboxCommandError'
  }
}

/**
 * Run one command on the sandbox and capture both streams.
 * @param connection - the pooled SSH connection to that machine.
 * @param command - the shell command to run.
 * @param workdir - absolute directory to run it in; absent uses the login shell's.
 * @param budget - capture, deadline, and cancellation for this call.
 * @param stdin - bytes written to the command before its stdin is closed.
 * @returns the exit status and both captured streams.
 */
export async function runSandboxCommand(
  connection: SshConnection,
  command: string,
  workdir: string | undefined,
  budget: SandboxCommandBudget,
  stdin?: string,
): Promise<SandboxCommandOutcome> {
  const result = await sshExec(connection.client, command, {
    maxBytes: budget.maxBytes,
    timeoutMs: budget.timeoutMs,
    ...workdir === undefined ? {} : { workdir },
    ...budget.signal === undefined ? {} : { signal: budget.signal },
    ...stdin === undefined ? {} : { stdin },
  })
  return {
    command,
    exitCode: result.exitCode,
    stdout: result.stdout.text,
    stderr: result.stderr.text,
  }
}

/**
 * Run one command and reject when it exits non-zero.
 * @param connection - the pooled SSH connection to that machine.
 * @param command - the shell command to run.
 * @param workdir - absolute directory to run it in.
 * @param budget - capture, deadline, and cancellation for this call.
 * @param stdin - bytes written to the command before its stdin is closed.
 * @returns the successful outcome.
 * @throws {@link SandboxCommandError} when the command exits non-zero.
 */
export async function requireSandboxCommand(
  connection: SshConnection,
  command: string,
  workdir: string | undefined,
  budget: SandboxCommandBudget,
  stdin?: string,
): Promise<SandboxCommandOutcome> {
  const outcome = await runSandboxCommand(connection, command, workdir, budget, stdin)
  if (outcome.exitCode !== 0) throw new SandboxCommandError(outcome)
  return outcome
}

/**
 * Write one file into the checkout, content-safe.
 *
 * The content travels base64-encoded on stdin and is decoded on the machine,
 * so a specification document containing quotes, backticks, `$`, or newlines
 * lands byte-for-byte instead of being re-interpreted by a shell. Interpolating
 * it into a heredoc would be a command-injection seam pointed at a file the
 * operator uploaded.
 *
 * @param connection - the pooled SSH connection to that machine.
 * @param path - absolute path on the sandbox to write.
 * @param contentBase64 - the file's bytes, base64-encoded.
 * @param budget - capture, deadline, and cancellation for this call.
 * @returns after the write succeeds.
 * @throws {@link SandboxCommandError} when the write fails.
 */
export async function writeRemoteFile(
  connection: SshConnection,
  path: string,
  contentBase64: string,
  budget: SandboxCommandBudget,
): Promise<void> {
  const quoted = shellQuote(path)
  await requireSandboxCommand(
    connection,
    `mkdir -p "$(dirname ${quoted})" && base64 -d > ${quoted}`,
    undefined,
    budget,
    contentBase64,
  )
}

/**
 * Keep a path out of the run's commits without touching the repository's own
 * `.gitignore`.
 *
 * `.git/info/exclude` is the right seam: it is local to the clone, is never
 * committed, and so cannot appear in the pull request as a change nobody asked
 * for. The specification a run was built from belongs in the checkout for the
 * agents to read and NOT in the diff a person reviews.
 *
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - absolute path of the checkout.
 * @param pattern - the path pattern to exclude, checkout-relative.
 * @param budget - capture, deadline, and cancellation for this call.
 * @returns after the exclude is in place.
 */
export async function excludeFromGit(
  connection: SshConnection,
  workdir: string,
  pattern: string,
  budget: SandboxCommandBudget,
): Promise<void> {
  const dir = shellQuote(workdir)
  const value = shellQuote(pattern)
  await runSandboxCommand(
    connection,
    `cd ${dir} && mkdir -p .git/info && `
    + `grep -qxF -- ${value} .git/info/exclude 2>/dev/null || printf '%s
' ${value} >> .git/info/exclude`,
    undefined,
    budget,
  )
}

/**
 * The git credential helper the clone authenticates with: it answers from the
 * shell variable the script read off stdin, so the token is never an argument
 * and never reaches `.git/config`.
 */
const CREDENTIAL_HELPER
  = '!f() { printf \'username=x-access-token\\npassword=%s\\n\' "$DSH_STORY_RUN_TOKEN"; }; f'

/**
 * Compose the provisioning script. Split out from {@link provisionCheckout} so
 * the exact text a sandbox is asked to run is testable without a machine.
 *
 * The script asks the remote what branches it has BEFORE it clones, because
 * the three answers need three different responses and only one of them is a
 * failure.
 *
 * **No branches at all** is a repository someone just created and has never
 * pushed to. GitHub still reports `default_branch: "main"` for one of those,
 * so the base branch this run was given names a branch that does not exist
 * yet, and `git clone --branch main` fails with "Remote branch main not found
 * in upstream origin". That is a repository waiting for its first commit, not
 * a broken run: the script creates the base branch from an empty root commit
 * and pushes it. The remote-tracking ref that push creates is what
 * {@link readDiff} measures against and what the pull request is opened
 * against, so both exist for the rest of the run.
 *
 * **The base branch is missing from a repository that has other branches** is
 * the failure. Creating it there would put an orphan root commit beside real
 * history and hand the coding phase an empty tree to build on, so the script
 * refuses and names the branches the remote does have.
 *
 * **The base branch is present** clones as before.
 *
 * @param request - the checkout to create.
 * @returns the script, which reads its token from the first line of stdin.
 */
export function provisionScript(request: ProvisionRequest): string {
  const dir = shellQuote(request.workdir)
  const helper = `-c credential.helper=${shellQuote(CREDENTIAL_HELPER)}`
  const url = shellQuote(request.remoteUrl)
  const base = shellQuote(request.baseBranch)
  const identity = [
    `git config user.name ${shellQuote(request.committerName)}`,
    `git config user.email ${shellQuote(request.committerEmail)}`,
  ]
  return [
    'set -e',
    'IFS= read -r DSH_STORY_RUN_TOKEN',
    'export DSH_STORY_RUN_TOKEN',
    `if [ -e ${dir} ]; then printf '%s\\n' "story-run: ${request.workdir} already exists" >&2; exit 3; fi`,
    `mkdir -p ${shellQuote(parentOf(request.workdir))}`,
    'export GIT_TERMINAL_PROMPT=0',
    // Unpiped, so a failed read is a failed assignment rather than `cut`
    // exiting 0 over it — an unreadable remote must not look like an empty one.
    `DSH_REMOTE_REFS=$(git ${helper} ls-remote --heads ${url}) || {`,
    `  printf '%s\\n' "story-run: could not list branches on ${request.remoteUrl}" >&2; exit 4; }`,
    'DSH_REMOTE_HEADS=$(printf \'%s\\n\' "$DSH_REMOTE_REFS" | cut -f2)',
    'if [ -z "$DSH_REMOTE_REFS" ]; then',
    `  git init --quiet ${dir}`,
    `  cd ${dir}`,
    `  git symbolic-ref HEAD ${shellQuote(`refs/heads/${request.baseBranch}`)}`,
    `  git remote add origin ${url}`,
    ...identity.map(line => `  ${line}`),
    "  git commit --quiet --allow-empty -m 'Initial commit'",
    `  git ${helper} push --quiet --set-upstream origin ${base}`,
    `elif printf '%s\\n' "$DSH_REMOTE_HEADS" | grep -Fqx ${shellQuote(`refs/heads/${request.baseBranch}`)}; then`,
    `  git ${helper} clone --quiet --single-branch --branch ${base} ${url} ${dir}`,
    `  cd ${dir}`,
    ...identity.map(line => `  ${line}`),
    'else',
    `  printf 'story-run: %s has no branch "%s"; it has: %s\\n' ${url} ${base} \\`,
    '    "$(printf \'%s\\n\' "$DSH_REMOTE_HEADS" | sed \'s#^refs/heads/##\' | tr \'\\n\' \' \')" >&2',
    '  exit 5',
    'fi',
    `git checkout -q -b ${shellQuote(request.workBranch)}`,
    'git rev-parse HEAD',
  ].join('\n')
}

/**
 * Create one run's working copy on the sandbox: clone the base branch into the
 * run's own directory, stamp the committer identity, and branch for the work.
 * @param connection - the pooled SSH connection to that machine.
 * @param request - the checkout to create.
 * @param budget - capture, deadline, and cancellation for the clone.
 * @returns the commit the work branch starts at.
 * @throws {@link SandboxCommandError} when the clone or the branch fails.
 */
export async function provisionCheckout(
  connection: SshConnection,
  request: ProvisionRequest,
  budget: SandboxCommandBudget,
): Promise<string> {
  const outcome = await requireSandboxCommand(
    connection,
    provisionScript(request),
    undefined,
    budget,
    `${request.token}\n`,
  )
  return outcome.stdout.trim()
}

/**
 * Generated dependency lockfiles, omitted from every diff this module reads.
 *
 * Not a style preference — a budget one. An Angular scaffold's
 * `package-lock.json` is around seven thousand lines and a quarter of a
 * megabyte, which is most of {@link readDiff}'s whole capture on its own. Left
 * in, it pushes every hand-written file in the repository past the ceiling, and
 * both the reviewer reading the tab and the model reading the diff are handed a
 * change that appears to consist of nothing but a lockfile.
 *
 * Nothing meaningful is lost. A lockfile is derived from a manifest, and the
 * manifests stay in the diff, so a dependency that was added or moved is still
 * visible where a person would look for it — and now actually fits.
 */
export const GENERATED_LOCKFILES: readonly string[] = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'poetry.lock',
  'Pipfile.lock',
  'Gemfile.lock',
  'composer.lock',
  'Cargo.lock',
  'go.sum',
]

/**
 * The `git diff` pathspecs that drop {@link GENERATED_LOCKFILES} at any depth.
 *
 * `:(exclude,glob)` rather than a bare pattern: without `glob` magic git's `*`
 * matches across directory separators, so `*package-lock.json` would also drop
 * a hand-written `my-package-lock.json`. With it, a leading double star and
 * slash means "zero or more leading directories" and the name is matched whole.
 *
 * Exported so the syntax can be exercised against a real git rather than
 * asserted against a string: a pathspec that is subtly wrong does not fail, it
 * quietly stops excluding.
 * @returns one quoted pathspec argument per lockfile, ready to append after `--`.
 */
export function lockfileExclusions(): string {
  return GENERATED_LOCKFILES
    .map(name => shellQuote(`:(exclude,glob)**/${name}`))
    .join(' ')
}

/**
 * Read the unified diff of a run's work so far: everything on the work branch
 * that is not on its base, plus anything still uncommitted.
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - the run's checkout.
 * @param baseBranch - the branch the work is measured against.
 * @param budget - capture, deadline, and cancellation for the call.
 * @returns the diff text, empty when nothing has changed yet.
 */
export async function readDiff(
  connection: SshConnection,
  workdir: string,
  baseBranch: string,
  budget: SandboxCommandBudget,
): Promise<string> {
  const outcome = await runSandboxCommand(
    connection,
    `git add -A && git diff ${shellQuote(`origin/${baseBranch}`)} -- ${lockfileExclusions()}`,
    workdir,
    budget,
  )
  return outcome.exitCode === 0 ? outcome.stdout : ''
}


/** Separates the two halves of {@link readDiffStat}'s output. */
const DIFF_STAT_SPLIT = '---dsh-diff-stat-split---'

/** Ceiling on how many files one repository contributes to a run's inventory. */
const MAX_DIFF_STAT_ENTRIES = 2000

/** One changed file, as the inventory knows it. */
export interface DiffStatEntry {
  /** Repository-relative path. */
  readonly path: string
  /** What happened to the file as a whole. */
  readonly status: 'added' | 'modified' | 'deleted'
  /** Added line count, zero for a binary file. */
  readonly additions: number
  /** Deleted line count, zero for a binary file. */
  readonly deletions: number
  /** Whether git reported the change as binary, whose lines cannot be counted. */
  readonly binary: boolean
}

/**
 * Read the complete inventory of files a run changed.
 *
 * Separate from {@link readDiff}, and deliberately unbounded where that one is
 * capped, because the two answer different questions. The diff answers "what
 * changed in this file", which is worth reading for as many files as a budget
 * allows. The inventory answers "which files changed", which is worthless
 * partially: a list that stops at the letter P looks exactly like a change that
 * touched nothing after it, and that is how a seventy-four file pull request
 * comes to be shown as eight.
 *
 * It can afford to be complete because it is small. One line per file — two
 * numbers and a path — so the inventory of a change whose text runs to
 * megabytes is a few kilobytes.
 *
 * Lockfiles are NOT excluded here, unlike in the diff text. Omitting a file's
 * content to save a budget is a judgement about what is worth reading;
 * omitting its name is a claim that it did not change.
 *
 * `--no-renames` so a path is always a literal path: with rename detection on,
 * numstat writes `dir/{old => new}` in the path column, and every consumer of
 * this then has to know that. A rename listed as a delete and an add is
 * unambiguous, and this is an inventory rather than a history.
 *
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - the run's checkout.
 * @param baseBranch - the branch the work is measured against.
 * @param budget - capture, deadline, and cancellation for the call.
 * @returns the raw two-part output, empty when the call failed.
 */
export async function readDiffStat(
  connection: SshConnection,
  workdir: string,
  baseBranch: string,
  budget: SandboxCommandBudget,
): Promise<string> {
  const base = shellQuote(`origin/${baseBranch}`)
  const outcome = await runSandboxCommand(
    connection,
    `git add -A && git diff ${base} --numstat --no-renames`
    + ` && echo ${shellQuote(DIFF_STAT_SPLIT)}`
    + ` && git diff ${base} --name-status --no-renames`,
    workdir,
    budget,
  )
  return outcome.exitCode === 0 ? outcome.stdout : ''
}

/**
 * Parse what {@link readDiffStat} printed into one entry per changed file.
 *
 * Split from the reading so the shape of git's output is testable without a
 * machine. Tolerant by design: a line it cannot read is skipped rather than
 * failing the inventory, since a single odd path must not cost a reviewer the
 * whole list.
 *
 * @param text - the raw output, both halves and the separator.
 * @returns one entry per file, in git's order, capped at a sane ceiling.
 */
export function parseDiffStat(text: string): readonly DiffStatEntry[] {
  const [counts = '', statuses = ''] = text.split(`${DIFF_STAT_SPLIT}\n`)

  const status = new Map<string, DiffStatEntry['status']>()
  for (const line of statuses.split('\n')) {
    const [code, path] = line.split('\t')
    if (code === undefined || path === undefined || path.length === 0) continue
    status.set(path, code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified')
  }

  const entries: DiffStatEntry[] = []
  for (const line of counts.split('\n')) {
    const [added, deleted, path] = line.split('\t')
    if (added === undefined || deleted === undefined || path === undefined) continue
    if (path.length === 0) continue
    // git writes `-` for both counts of a binary file, which is not zero
    // changes; it is a change whose lines were never countable.
    const binary = added === '-' || deleted === '-'
    entries.push({
      path,
      status: status.get(path) ?? 'modified',
      additions: binary ? 0 : Number.parseInt(added, 10) || 0,
      deletions: binary ? 0 : Number.parseInt(deleted, 10) || 0,
      binary,
    })
    if (entries.length >= MAX_DIFF_STAT_ENTRIES) break
  }
  return entries
}

/**
 * Commit whatever the coding phase left in the working tree.
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - the run's checkout.
 * @param message - the commit message.
 * @param budget - capture, deadline, and cancellation for the call.
 * @returns the outcome; a tree with nothing staged exits non-zero and is the
 * caller's to interpret, because "the agent changed nothing" is a run outcome
 * rather than an infrastructure failure.
 */
export async function commitWork(
  connection: SshConnection,
  workdir: string,
  message: string,
  budget: SandboxCommandBudget,
): Promise<SandboxCommandOutcome> {
  return await runSandboxCommand(
    connection,
    `git add -A && git commit -q -m ${shellQuote(message)}`,
    workdir,
    budget,
  )
}

/**
 * Compose the push script. Split out like {@link provisionScript} so the exact
 * text a sandbox runs is testable without a machine, and for the same reason
 * it reads its token from stdin rather than carrying it in the command.
 * @param workBranch - the branch to publish.
 * @returns the script, which reads its token from the first line of stdin.
 */
export function pushScript(workBranch: string): string {
  return [
    'set -e',
    'IFS= read -r DSH_STORY_RUN_TOKEN',
    'export DSH_STORY_RUN_TOKEN',
    'export GIT_TERMINAL_PROMPT=0',
    [
      'git',
      `-c credential.helper=${shellQuote(CREDENTIAL_HELPER)}`,
      'push --set-upstream origin',
      shellQuote(workBranch),
    ].join(' '),
  ].join('\n')
}

/**
 * Publish one run's branch to its GitHub remote.
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - the run's checkout.
 * @param workBranch - the branch to push.
 * @param token - GitHub token, delivered over stdin and never stored.
 * @param budget - capture, deadline, and cancellation for the push.
 * @returns the push outcome; a non-zero exit is the caller's to classify.
 */
export async function pushBranch(
  connection: SshConnection,
  workdir: string,
  workBranch: string,
  token: string,
  budget: SandboxCommandBudget,
): Promise<SandboxCommandOutcome> {
  return await runSandboxCommand(connection, pushScript(workBranch), workdir, budget, `${token}\n`)
}

/**
 * Turn a refused push into something the operator can act on.
 *
 * Git reports an unusable credential as a wall of remote output, and the two
 * causes behind it read almost identically to whoever is watching the run: a
 * token GitHub will not accept at all, and a token GitHub accepts but that
 * carries no write access to this repository. Only the second names the
 * account it authenticated as, so that is what separates them here, and each
 * is answered with the remedy that actually clears it. Git's own output is
 * kept on the end either way, because a third cause neither branch
 * anticipated must still be readable.
 * @param repository - the `owner/name` the push was aimed at.
 * @param outcome - the push that exited non-zero.
 * @returns the explanation the run fails with.
 */
export function pushFailureMessage(repository: string, outcome: SandboxCommandOutcome): string {
  const output = outcome.stderr.trim() || outcome.stdout.trim()
  const denied = /permission to .+ denied|\b403\b/i.test(output)
  const rejected = /authentication failed|invalid username or (?:password|token)|could not read username|\b401\b/i.test(output)
  if (denied) {
    return `the connected GitHub account can read ${repository} but cannot push to it.`
      + ' The GitHub sign-in mints a GitHub App user token, which reaches only the repositories that'
      + ' app was installed on and only with the permissions it was granted — write need not be among'
      + ` them. Install the app on ${repository} with write access, or put a classic token carrying the`
      + ` "repo" scope in GITHUB_TOKEN in the harness credentials file. Git reported: ${output}`
  }
  if (rejected) {
    return `GitHub refused the connected token for ${repository}.`
      + ' Sign in to GitHub again, or replace GITHUB_TOKEN in the harness credentials file with a'
      + ` current token carrying the "repo" scope. Git reported: ${output}`
  }
  return output
}

/**
 * Remove one run's checkout from the sandbox.
 * @param connection - the pooled SSH connection to that machine.
 * @param workdir - the directory to remove.
 * @param budget - capture, deadline, and cancellation for the call.
 * @returns the outcome; a directory that is already gone exits zero.
 */
export async function removeCheckout(
  connection: SshConnection,
  workdir: string,
  budget: SandboxCommandBudget,
): Promise<SandboxCommandOutcome> {
  return await runSandboxCommand(connection, `rm -rf ${shellQuote(workdir)}`, undefined, budget)
}

/**
 * The address the shell seam routes a run's agents to: the sandbox plus the
 * run's own directory on it.
 * @param sandboxId - the remote-host configuration.
 * @param sandboxName - its display label, for the message a failed call reports.
 * @param workdir - the run's checkout on that machine.
 * @returns the routing address.
 */
export function executionAddress(
  sandboxId: string,
  sandboxName: string,
  workdir: string,
): RemoteExecutionAddress {
  return { id: sandboxId, name: sandboxName, workdir }
}

/**
 * The parent of an absolute POSIX path. Written here rather than taken from
 * `node:path` because the path names a directory on the SANDBOX, and this
 * process may be a Windows host whose `path.dirname` would answer in the wrong
 * separator.
 * @param path - an absolute POSIX path.
 * @returns its parent directory, or `/` for a first-level path.
 */
export function parentOf(path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path
  const cut = trimmed.lastIndexOf('/')
  return cut <= 0 ? '/' : trimmed.slice(0, cut)
}

/**
 * Join POSIX path segments for the sandbox, for the same reason
 * {@link parentOf} exists.
 * @param segments - the segments, the first of which is absolute.
 * @returns the joined path with no repeated or trailing separators.
 */
export function joinRemote(...segments: readonly string[]): string {
  const joined = segments
    .map(segment => segment.replace(/^\/+|\/+$/g, ''))
    .filter(segment => segment.length > 0)
    .join('/')
  return segments[0]?.startsWith('/') === true ? `/${joined}` : joined
}

/**
 * Reduce arbitrary text to one path or git-ref segment: lowercase, with every
 * run of unsupported characters collapsed to a single hyphen. Used for the
 * directory and branch a run is given, so a story titled with punctuation or
 * non-Latin text still produces a usable name.
 * @param value - the raw text.
 * @param fallback - the segment to use when nothing survives the reduction.
 * @returns the sanitized segment.
 */
export function pathSegment(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned.length > 0 ? cleaned : fallback
}
