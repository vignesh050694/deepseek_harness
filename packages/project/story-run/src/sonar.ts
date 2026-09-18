/**
 * SonarQube as a third reviewer.
 *
 * The two agent reviewers argue about a diff; this one measures the checkout.
 * Its issues become {@link StoryReviewFinding}s of their own review pass, so
 * they reach the fix pass, the Reviews tab and the pull-request body through
 * exactly the same path the agents' findings take — a static-analysis rule and
 * a reviewer's opinion are both "something a person would have to answer", and
 * a second mechanism for the second kind would be a second place to forget.
 *
 * Everything happens in the sandbox. The scanner runs there because that is
 * where the checkout is, and the issues are fetched there too rather than from
 * this process: a self-hosted SonarQube reachable from the build host is not
 * necessarily reachable from wherever Cadence Factory itself runs.
 *
 * @module @deepseek-ai/dsh-story-run/src/sonar
 */

import { shellQuote } from '@deepseek-ai/dsh-remote-host'
import type { StoryFindingSeverity, StoryReviewFinding } from './types.ts'

/** Marks the scan's own status line, so it survives the scanner's own output. */
export const SONAR_PREFIX = '---dsh-sonar---'

/** Separates the scan log from the issues JSON in one command's stdout. */
export const SONAR_ISSUES_PREFIX = '---dsh-sonar-issues---'

/** What one repository's scan needs to know. */
export interface SonarScanRequest {
  /** The checkout to scan. */
  readonly workdir: string
  /** Base URL of the SonarQube server, no trailing slash. */
  readonly serverUrl: string
  /** The project key to report under. */
  readonly projectKey: string
  /** The scanner binary or command; `sonar-scanner` on a normal install. */
  readonly scannerCommand: string
  /** How long the scanner may take, in seconds. */
  readonly timeoutSeconds: number
}

/**
 * How a SonarQube severity lands on this run's scale.
 *
 * SonarQube has five and this has three, so the two top ones collapse: a
 * BLOCKER and a CRITICAL both mean "do not ship this", and splitting them
 * would invent a distinction the fix threshold cannot act on anyway. INFO
 * folds into `minor` for the same reason in the other direction.
 */
const SEVERITY_MAP: Readonly<Record<string, StoryFindingSeverity>> = {
  BLOCKER: 'blocker',
  CRITICAL: 'blocker',
  MAJOR: 'major',
  MINOR: 'minor',
  INFO: 'minor',
  // SonarQube 10.4+ reports clean-code impact severities alongside the legacy
  // ones, and a server configured for the new model answers only with these.
  HIGH: 'blocker',
  MEDIUM: 'major',
  LOW: 'minor',
}

/**
 * The script that scans one checkout and prints its open issues.
 *
 * The token arrives on STDIN and never appears in the script. A `-D` argument
 * or an inline assignment would put it in the command's own text, which is
 * recorded on the run, rendered in the Terminal tab and visible to every other
 * process on the box through `ps`. The caller writes the token as the first
 * line of stdin; the script reads it into the environment and the scanner and
 * `curl` both pick it up from there.
 *
 * Never exits non-zero for a scan's own result. A server that is down and a
 * scanner that is not installed are both ordinary in a fresh sandbox, and
 * neither is a reason to fail a run that has working code in it — the status
 * line says which happened and the caller decides.
 *
 * @param request - the checkout, server and scanner to use.
 * @returns a `sh` script that reads the token from stdin and whose stdout
 * carries the status line and the issues JSON.
 */
export function buildSonarScript(request: SonarScanRequest): string {
  const url = request.serverUrl.replace(/\/+$/, '')
  return [
    // First line of stdin, never echoed. `read` strips it from the stream, so
    // nothing downstream in this script can see it either.
    'IFS= read -r SONAR_TOKEN || true',
    'export SONAR_TOKEN',
    `cd ${shellQuote(request.workdir)} || { printf '%s skipped no-checkout\\n' ${shellQuote(SONAR_PREFIX)}; exit 0; }`,
    `if ! command -v ${shellQuote(request.scannerCommand)} >/dev/null 2>&1; then`,
    `  printf '%s skipped no-scanner\\n' ${shellQuote(SONAR_PREFIX)}; exit 0`,
    'fi',
    // `qualitygate.wait` is what makes the issues below readable: without it
    // the scanner returns as soon as the report is uploaded, and the server has
    // not finished computing the issues the fetch then asks for.
    `if ! timeout ${String(request.timeoutSeconds)} ${shellQuote(request.scannerCommand)} \\`,
    `  -Dsonar.host.url=${shellQuote(url)} \\`,
    `  -Dsonar.projectKey=${shellQuote(request.projectKey)} \\`,
    '  -Dsonar.sources=. \\',
    '  -Dsonar.qualitygate.wait=true; then',
    `  printf '%s failed scan-error\\n' ${shellQuote(SONAR_PREFIX)}; exit 0`,
    'fi',
    `printf '%s passed\\n' ${shellQuote(SONAR_PREFIX)}`,
    `printf '%s\\n' ${shellQuote(SONAR_ISSUES_PREFIX)}`,
    // -u "$SONAR_TOKEN:" is SonarQube's own token-as-username basic auth, and
    // works against every server version this might meet.
    `curl -sS -u "$SONAR_TOKEN:" ${shellQuote(`${url}/api/issues/search`)} \\`,
    `  --get --data-urlencode ${shellQuote(`componentKeys=${request.projectKey}`)} \\`,
    '  --data-urlencode "resolved=false" --data-urlencode "ps=500" || true',
  ].join('\n')
}

/** What a scan concluded, before its issues are read. */
export type SonarScanVerdict = 'passed' | 'failed' | 'skipped'

/** One scan's outcome, as {@link readSonarOutput} reads it back. */
export interface SonarScanResult {
  /** Whether the scan ran at all, and whether it completed. */
  readonly verdict: SonarScanVerdict
  /** Why it did not run, absent when it did. */
  readonly reason?: string
  /** The open issues it reported, empty unless the verdict is `passed`. */
  readonly findings: readonly StoryReviewFinding[]
}

/**
 * Read a scan's status line and issues out of one command's stdout.
 *
 * @param stdout - what {@link buildSonarScript} printed.
 * @param repository - `owner/name`, used to qualify each finding's path.
 * @param pass - the review round, so finding ids stay unique across passes.
 * @returns the verdict and the findings it earned.
 */
export function readSonarOutput(
  stdout: string,
  repository: string,
  pass: number,
): SonarScanResult {
  const status = stdout.split('\n')
    .map(line => line.trim())
    .find(line => line.startsWith(SONAR_PREFIX))
  if (status === undefined) {
    return { verdict: 'skipped', reason: 'no-status', findings: [] }
  }
  const [, verdict, reason] = status.split(/\s+/)
  if (verdict !== 'passed') {
    return {
      verdict: verdict === 'failed' ? 'failed' : 'skipped',
      ...reason === undefined ? {} : { reason },
      findings: [],
    }
  }
  const cut = stdout.indexOf(SONAR_ISSUES_PREFIX)
  const body = cut === -1 ? '' : stdout.slice(cut + SONAR_ISSUES_PREFIX.length).trim()
  return { verdict: 'passed', findings: readSonarIssues(body, repository, pass) }
}

/**
 * Convert SonarQube's `api/issues/search` body into findings.
 *
 * Tolerant by construction: a body that is not JSON, or is JSON of a shape
 * this does not recognise, yields no findings rather than throwing. The scan
 * already succeeded at that point, and failing the review over the server's
 * response envelope would discard a diff that two agents have reviewed.
 *
 * @param body - the response body.
 * @param repository - `owner/name`, prefixed onto each issue's path.
 * @param pass - the review round, so ids stay unique across passes.
 * @returns one finding per issue that names a rule.
 */
export function readSonarIssues(
  body: string,
  repository: string,
  pass: number,
): readonly StoryReviewFinding[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return []
  }
  if (typeof parsed !== 'object' || parsed === null) return []
  const issues = (parsed as { issues?: unknown }).issues
  if (!Array.isArray(issues)) return []

  const findings: StoryReviewFinding[] = []
  for (const raw of issues) {
    if (typeof raw !== 'object' || raw === null) continue
    const issue = raw as Record<string, unknown>
    const message = typeof issue.message === 'string' ? issue.message : undefined
    if (message === undefined || message.length === 0) continue
    const rule = typeof issue.rule === 'string' ? issue.rule : 'unknown-rule'
    // The component is `projectKey:path/within/project`; only the path half
    // means anything to somebody reading the finding against the checkout.
    const component = typeof issue.component === 'string' ? issue.component : ''
    const path = component.includes(':') ? component.slice(component.indexOf(':') + 1) : component
    const line = typeof issue.line === 'number' && Number.isInteger(issue.line) ? issue.line : undefined
    const key = typeof issue.key === 'string' ? issue.key : `${rule}-${String(findings.length)}`
    const type = typeof issue.type === 'string' ? issue.type : undefined
    findings.push({
      id: `sonar-${String(pass)}-${key}`,
      severity: sonarSeverity(issue),
      summary: message,
      detail: `SonarQube rule ${rule}${type === undefined ? '' : ` (${type})`}. `
        + `Reported on ${repository}${path.length === 0 ? '' : ` at ${path}`}`
        + `${line === undefined ? '' : `:${String(line)}`}.`,
      ...path.length === 0 ? {} : { file: path },
      ...line === undefined ? {} : { line },
    })
  }
  return findings
}

/**
 * One issue's severity on this run's three-point scale.
 *
 * Reads the clean-code `impacts` first and the legacy `severity` second, so a
 * server on either model is understood; an issue that states neither is
 * `major`, which is the middle rather than a guess in either direction.
 * @param issue - the raw issue object.
 * @returns the mapped severity.
 */
function sonarSeverity(issue: Record<string, unknown>): StoryFindingSeverity {
  const impacts = issue.impacts
  if (Array.isArray(impacts)) {
    for (const impact of impacts) {
      if (typeof impact !== 'object' || impact === null) continue
      const level = (impact as { severity?: unknown }).severity
      if (typeof level === 'string' && SEVERITY_MAP[level.toUpperCase()] !== undefined) {
        return SEVERITY_MAP[level.toUpperCase()] as StoryFindingSeverity
      }
    }
  }
  const legacy = issue.severity
  if (typeof legacy === 'string' && SEVERITY_MAP[legacy.toUpperCase()] !== undefined) {
    return SEVERITY_MAP[legacy.toUpperCase()] as StoryFindingSeverity
  }
  return 'major'
}

/**
 * The project key a repository reports under when none is configured.
 *
 * Derived from `owner/name` rather than the story or the run: a key that
 * changed per run would make every scan a first scan, and SonarQube's whole
 * value — this issue is new, that one you already accepted — is in comparing a
 * project against its own history.
 *
 * @param repository - `owner/name`.
 * @returns a key SonarQube accepts.
 */
export function sonarProjectKeyFor(repository: string): string {
  return repository.replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '') || 'cadence-factory'
}
