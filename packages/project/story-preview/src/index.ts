/**
 * Root-scoped story-preview domain: running a story run's checkout and showing
 * it to the operator who has to judge it.
 *
 * The pipeline ends at a pull request and deliberately never deploys, which
 * leaves whoever approves the work reading a diff to decide whether a screen
 * is right. This service closes that gap without widening the pipeline's
 * authority — it adds no phase, writes nothing into the checkout, and cannot
 * be reached by an agent. An operator asks for a preview; the repository's own
 * dev command runs in the checkout the run already owns; one port comes back
 * over the connection the run already uses.
 *
 * Three ownership rules run through the package.
 *
 * **The command belongs to a person.** It is the deployment's configuration,
 * or the operator's own text, or a proposal a person accepted. Detection is
 * offered through `get` precisely so it can be shown before it is run — this
 * service never starts something it inferred on its own.
 *
 * **Nothing is exposed.** The dev server binds the sandbox's loopback, the
 * tunnel binds the harness machine's loopback, and the port between them is an
 * SSH channel. A preview is reachable from a browser on the harness machine
 * and from nowhere else.
 *
 * **A preview is never confused with a result.** It is not recorded on the
 * run, does not appear in the pull request, and stopping it changes nothing
 * the run produced.
 *
 * @module @deepseek-ai/dsh-story-preview
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves ctx.storageDomain for the service inject.
import type {} from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves the services this domain reads and routes through.
import type {} from '@deepseek-ai/dsh-story-run'
import type {} from '@deepseek-ai/dsh-remote-host'
import type { SshConnection } from '@deepseek-ai/dsh-remote-host'
import { executionAddress, runSandboxCommand } from '@deepseek-ai/dsh-story-run'
import type { StoryRunSandbox } from '@deepseek-ai/dsh-story-run/types'
import { storyPreviewDomainSpec } from './spec.ts'
import { StoryPreviewError, StoryPreviewId } from './runtime.ts'
import {
  checkoutFacts,
  detectPreviewCommand,
  portInCommand,
  portIsMovable,
  renderCommand,
  DEFAULT_PREVIEW_PORT,
  PORT_PLACEHOLDER,
} from './detect.ts'
import {
  freePortScript,
  launchScript,
  logScript,
  portProbeScript,
  reclaimPortScript,
  stopScript,
  PREVIEW_LOG,
} from './script.ts'
import { LOOPBACK, openTunnel, waitForPort } from './tunnel.ts'
import type { PreviewTunnel } from './tunnel.ts'
import type {
  DetectedPreviewCommand,
  GetStoryPreviewRequest,
  GetStoryPreviewResult,
  StartStoryPreviewRequest,
  StartStoryPreviewResult,
  StopStoryPreviewRequest,
  StopStoryPreviewResult,
  StoryPreview,
  StoryPreviewCommandSource,
} from './types.ts'

export type * from './types.ts'
export { storyPreviewDomainSpec, storyPreviewSchema } from './spec.ts'
export { StoryPreviewError, StoryPreviewId } from './runtime.ts'
export type { StoryPreviewErrorCode } from './runtime.ts'
export { DEFAULT_PREVIEW_PORT, PORT_PLACEHOLDER, checkoutFacts, detectPreviewCommand, portInCommand, portIsMovable, renderCommand } from './detect.ts'
export { PREVIEW_DIR, PREVIEW_LOG, PREVIEW_PID, freePortScript, launchScript, livenessScript, logScript, portProbeScript, reclaimPortScript, stopScript } from './script.ts'
export type { LaunchRequest } from './script.ts'
export { LOOPBACK, openTunnel, probePort, waitForPort } from './tunnel.ts'
export type { PreviewTunnel } from './tunnel.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    storyPreviews: StoryPreviewService
  }

  interface Events {
    /**
     * One preview session reached a new durable state. Fires after the write
     * that recorded it resolves, so a listener that reads the session sees the
     * state the payload names.
     * @param payload.preview - the session as stored at the moment of the change.
     * @param payload.reachable - whether this process holds an open tunnel for it.
     * @mode emit
     */
    'story-preview/changed'(payload: {
      preview: StoryPreview
      reachable: boolean
    }): void
  }
}

/**
 * Deployment configuration for story previews.
 *
 * `command` and `remotePort` exist so a deployment whose repositories all
 * start the same way states it once instead of every operator retyping it.
 * Left unset, each run is detected from its own checkout.
 */
export interface Config {
  /**
   * The dev command every preview runs, overriding detection. A `{{port}}`
   * placeholder is substituted with the resolved port.
   */
  command?: string
  /** The loopback port that command binds on the sandbox. */
  remotePort?: number
  /** How long to wait for the port to accept a connection before giving up. */
  readyTimeoutMs?: number
  /** Pause between readiness probes. */
  probeIntervalMs?: number
  /** Deadline for the launch, stop, and log commands themselves. */
  commandTimeoutMs?: number
  /** Ceiling on the stored tail of a preview's log. */
  maxLogBytes?: number
}

/** Schemastery validator for {@link Config}. */
export const Config: z<Config> = z.object({
  command: z.string(),
  remotePort: z.number().step(1).min(1).max(65_535),
  readyTimeoutMs: z.number().step(1).min(1000).default(120_000),
  probeIntervalMs: z.number().step(1).min(100).default(1000),
  commandTimeoutMs: z.number().step(1).min(1000).default(60_000),
  maxLogBytes: z.number().step(1).min(256).default(16_384),
})

/** Cordis plugin name. */
export const name = 'story-preview'

/** Services required before this domain can serve a request. */
export const inject = ['storageDomain', 'storyRuns', 'remoteHosts']

/**
 * How many consecutive ports an unpinned preview will try before giving up.
 *
 * Bounded because the search runs one command per port on a machine reached
 * over SSH: a sandbox whose whole range is occupied is a sandbox someone must
 * look at, and walking thousands of ports to say so helps nobody.
 */
const PORT_SEARCH_SPAN = 64

/** Freeze one session for a reader outside the domain. */
function snapshot(preview: StoryPreview): StoryPreview {
  return Object.freeze({ ...preview })
}

/** Whether a session is one an operator could still open. */
function isLive(preview: StoryPreview | undefined): boolean {
  return preview !== undefined && (preview.state === 'starting' || preview.state === 'ready')
}

/**
 * The StoryPreviewService (`ctx.storyPreviews`): the durable session record,
 * the launch and teardown of a run's dev server, and the tunnel that carries
 * it to a browser.
 */
export class StoryPreviewService extends TypertRemoteService {
  static inject = ['storageDomain', 'storyRuns', 'remoteHosts']
  static Config: z<Config> = Config

  private table?: KvTable<string, StoryPreview>
  /** Live tunnels by run id; never durable, because a socket does not survive a restart. */
  private readonly tunnels = new Map<string, PreviewTunnel>()

  /**
   * @param ctx - the host context carrying every injected service.
   * @param config - the deployment's validated configuration.
   */
  constructor(ctx: Context, readonly config: Config = {}) {
    super(ctx, 'storyPreviews')
    ctx.effect(() => async () => {
      // Close the listeners, not the remote processes: teardown here is often a
      // reload, and killing a dev server an operator is mid-way through reading
      // would cost more than the socket it saves. `start` reaps any orphan
      // before it launches.
      await Promise.all([...this.tunnels.values()].map(tunnel => tunnel.close()))
      this.tunnels.clear()
    }, 'story-preview: close tunnels')
  }

  /** Open and own the story-preview domain, and repair sessions this process cannot own. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(storyPreviewDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'story-preview.domainClose')
    this.table = domain.table('sessions')
    await this.repairStranded()
  }

  /**
   * Mark every session this process did not open as stopped.
   *
   * A tunnel is a socket in one process: after a restart, a record still
   * saying `ready` names a URL that answers nothing. The remote process may
   * genuinely still run, which is why the record is kept rather than deleted —
   * {@link start} reads its checkout path to reap the orphan before launching
   * again.
   */
  private async repairStranded(): Promise<void> {
    const table = this.requireTable()
    for (const preview of [...table.entries()].map(([, row]) => row)) {
      if (!isLive(preview)) continue
      await this.record({
        ...preview,
        state: 'stopped',
        stoppedAt: Date.now(),
        failure: 'the harness restarted while this preview was running',
      })
    }
  }

  private requireTable(): KvTable<string, StoryPreview> {
    if (this.table === undefined) {
      throw new Error('story-preview: durable domain is not initialized')
    }
    return this.table
  }

  /**
   * Store one session and announce it.
   *
   * Every writer goes through here so the event fires exactly once per durable
   * change and never before the write resolved — the same discipline
   * `story-run` keeps around its phase transitions.
   *
   * @param preview - the session to store, keyed by the run it belongs to.
   * @returns the stored session, frozen for a reader outside the domain.
   */
  private async record(preview: StoryPreview): Promise<StoryPreview> {
    await this.requireTable().put(preview.runId, preview)
    const frozen = snapshot(preview)
    this.ctx.emit('story-preview/changed', {
      preview: frozen,
      reachable: this.tunnels.has(preview.runId),
    })
    return frozen
  }

  /** The command budget one sandbox call runs under. */
  private budget(signal?: AbortSignal) {
    return {
      maxBytes: this.config.maxLogBytes ?? 16_384,
      timeoutMs: this.config.commandTimeoutMs ?? 60_000,
      ...signal === undefined ? {} : { signal },
    }
  }

  /** The run's checkout, or a refusal naming what is missing. */
  private async requireCheckout(runId: string): Promise<StoryRunSandbox> {
    const { run } = await this.ctx.storyRuns.get({ runId })
    if (run === undefined) {
      throw new StoryPreviewError(`no story run "${runId}"`, 'STORY_PREVIEW_RUN_NOT_FOUND')
    }
    if (run.sandbox === undefined) {
      throw new StoryPreviewError(
        'this run has no checkout yet; a preview needs the repository on the sandbox',
        'STORY_PREVIEW_NO_CHECKOUT',
      )
    }
    return run.sandbox
  }

  /** Connect to the machine holding one run's checkout. */
  private async connect(sandbox: StoryRunSandbox): Promise<SshConnection> {
    const { connection } = await this.ctx.remoteHosts.connect(
      executionAddress(sandbox.sandboxId, sandbox.sandboxName, sandbox.workdir),
    )
    return connection
  }

  /**
   * Read the root listing and `package.json` of a checkout in one round trip.
   *
   * Both halves are optional: a repository with no `package.json` is ordinary,
   * and the detector is written to answer from the listing alone.
   *
   * The listing is the root plus a bounded probe for the two file names a
   * Python module entry uses, one level down. A root listing cannot see
   * `app/main.py`, and without it that rule could only claim on the presence of
   * a directory called `app` — which a Next.js router and a Flask package also
   * have. The probe names the two files rather than walking the tree, so a
   * large checkout costs nothing extra.
   */
  private async readFacts(
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    signal?: AbortSignal,
  ): Promise<DetectedPreviewCommand | undefined> {
    return (await this.claimedCheckout(connection, sandbox, signal))?.proposal
  }

  /**
   * The checkout a preview would run in, and the proposal it produced.
   *
   * Each checkout is probed in provisioning order and the first that any rule
   * claims wins. A run holding a front end and the service it calls has two
   * runnable trees and only one tunnel, so the choice is made here rather than
   * asked of the operator, who can override the command but not the directory.
   *
   * When no checkout is claimed the first one is still answered, with no
   * proposal: an operator typing their own command needs it to run somewhere
   * that has a repository in it, not at the run root where nothing does.
   * @param connection - the pooled SSH connection to that machine.
   * @param sandbox - the run's directory and its checkouts.
   * @param signal - cancels the probes.
   * @returns the chosen checkout and any proposal, or `undefined` when the run
   * has no checkouts at all.
   */
  private async claimedCheckout(
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    signal?: AbortSignal,
  ): Promise<{ workdir: string; proposal?: DetectedPreviewCommand } | undefined> {
    const first = sandbox.repositories[0]
    if (first === undefined) return undefined

    const marker = '---dsh-preview-split---'
    for (const checkout of sandbox.repositories) {
      const outcome = await runSandboxCommand(
        connection,
        `ls -1A; find . -mindepth 2 -maxdepth 2 '(' -name main.py -o -name __main__.py ')' 2>/dev/null | sed 's|^\./||'; echo '${marker}'; cat package.json 2>/dev/null || true`,
        checkout.workdir,
        this.budget(signal),
      )
      if (outcome.exitCode !== 0) continue
      const [listing = '', manifest] = outcome.stdout.split(`${marker}\n`)
      const entries = listing.split('\n').map(line => line.trim()).filter(line => line.length > 0)
      const proposal = detectPreviewCommand(checkoutFacts(entries, manifest))
      if (proposal !== undefined) return { workdir: checkout.workdir, proposal }
    }
    return { workdir: first.workdir }
  }

  /** Read the tail of a preview's log, tolerating a checkout that is already gone. */
  private async readLog(
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    signal?: AbortSignal,
  ): Promise<string> {
    const outcome = await runSandboxCommand(
      connection,
      logScript(sandbox.workdir, this.config.maxLogBytes ?? 16_384),
      undefined,
      this.budget(signal),
    )
    return outcome.stdout
  }

  /**
   * Read one run's preview and what could be started for it.
   *
   * The proposal is served beside the session rather than only when there is
   * none, so a surface can show what a restart would run while the current
   * preview is still up.
   *
   * @param request - the run to read.
   * @param signal - abandons the checkout inspection.
   * @returns the session when one exists, and the detected command when the checkout offers one.
   */
  @Remote('get')
  async get(request: GetStoryPreviewRequest, signal?: AbortSignal): Promise<GetStoryPreviewResult> {
    const preview = this.requireTable().get(request.runId)
    let proposal: DetectedPreviewCommand | undefined
    try {
      const sandbox = await this.requireCheckout(request.runId)
      const connection = await this.connect(sandbox)
      proposal = await this.readFacts(connection, sandbox, signal)
    } catch {
      // A run with no checkout, or a sandbox that is down, has no proposal to
      // offer. That is not a failure of this read: the stored session is still
      // the thing the caller asked for, and hiding it behind an unreachable
      // machine would lose the record of what once ran.
      proposal = undefined
    }
    return {
      ...preview === undefined ? {} : { preview: snapshot(preview) },
      ...proposal === undefined ? {} : { proposal },
    }
  }

  /**
   * Start a preview of one run's checkout.
   *
   * Reaps any process left by an earlier session before launching: an orphan
   * from a harness restart still holds the port, and a second launch would
   * fail to bind against a server the operator cannot see.
   *
   * @param request - the run, and optionally the command and port to use.
   * @param signal - abandons the launch; the session is recorded as failed.
   * @returns the session, `ready` with a URL or `failed` with the reason.
   * @throws {@link StoryPreviewError} when the run has no checkout, nothing to run, or never answers.
   */
  @Remote('start')
  async start(request: StartStoryPreviewRequest, signal?: AbortSignal): Promise<StartStoryPreviewResult> {
    const table = this.requireTable()
    const existing = table.get(request.runId)
    if (isLive(existing) && this.tunnels.has(request.runId)) {
      throw new StoryPreviewError(
        'this run already has a running preview; stop it before starting another',
        'STORY_PREVIEW_ALREADY_RUNNING',
      )
    }

    const sandbox = await this.requireCheckout(request.runId)
    const connection = await this.connect(sandbox)

    const resolved = await this.resolveCommand(request, connection, sandbox, signal)
    // Resolved again rather than carried from detection: an operator-supplied
    // command skips detection entirely and still has to run somewhere with a
    // repository in it.
    const chosen = await this.claimedCheckout(connection, sandbox, signal)

    // Clear whatever an earlier session left behind, here rather than at
    // teardown: this is the one moment we know a machine is reachable AND that
    // nothing is meant to be running.
    await this.tunnels.get(request.runId)?.close()
    this.tunnels.delete(request.runId)
    await runSandboxCommand(connection, stopScript(sandbox.workdir), undefined, this.budget(signal))

    // Then the port itself, because the stop above could not have freed it. The
    // pid file names one launch — the last — so a server orphaned by an earlier
    // one is unreachable through it, and it sits on the port refusing every
    // preview this run will ever ask for. Reclaiming is scoped by the holder's
    // working directory, so it takes back only what this run started.
    await this.reclaimPort(connection, sandbox, resolved.remotePort, signal)

    // Only AFTER both: this run's own leftover server is a thing we just
    // cleared, and refusing on it would make a restart impossible. What remains
    // on the port belongs to something else — another run's preview on the same
    // sandbox, or an unrelated process — and tunnelling to it would show the
    // operator a different story's application as though it were this one.
    const remotePort = await this.settlePort(connection, resolved, signal)
    const command = renderCommand(resolved.template, remotePort)

    const startedAt = Date.now()
    const session: StoryPreview = {
      id: StoryPreviewId(randomUUID()),
      runId: request.runId,
      state: 'starting',
      command,
      template: resolved.template,
      source: resolved.source,
      remotePort: remotePort,
      logPath: `${sandbox.workdir}/${PREVIEW_LOG}`,
      log: '',
      startedAt,
    }
    await this.record(session)

    const launched = await runSandboxCommand(
      connection,
      launchScript({
        workdir: sandbox.workdir,
        ...chosen === undefined
          ? {}
          : { directory: chosen.workdir.slice(sandbox.workdir.length + 1) },
        command,
      }),
      undefined,
      this.budget(signal),
    )
    if (launched.exitCode !== 0) {
      const log = `${launched.stdout}${launched.stderr}`.trim()
      return { preview: await this.fail(session, 'the preview command did not start', log) }
    }
    const pid = Number.parseInt(launched.stdout.trim().split('\n').at(-1) ?? '', 10)

    const ready = await waitForPort(
      connection,
      remotePort,
      this.config.readyTimeoutMs ?? 120_000,
      this.config.probeIntervalMs ?? 1000,
      signal,
    )
    if (!ready) {
      const log = await this.readLog(connection, sandbox, signal)
      return {
        preview: await this.fail(
          { ...session, ...Number.isNaN(pid) ? {} : { pid } },
          `nothing accepted a connection on 127.0.0.1:${String(remotePort)} within the deadline`,
          log,
        ),
      }
    }

    const tunnel = await openTunnel(connection, remotePort)
    this.tunnels.set(request.runId, tunnel)

    const settled: StoryPreview = {
      ...session,
      ...Number.isNaN(pid) ? {} : { pid },
      state: 'ready',
      localPort: tunnel.localPort,
      url: `http://${LOOPBACK}:${String(tunnel.localPort)}/`,
      log: await this.readLog(connection, sandbox, signal),
      readyAt: Date.now(),
    }
    return { preview: await this.record(settled) }
  }

  /**
   * Decide which port this preview actually binds.
   *
   * A PINNED port — one a person put in the request or the deployment config —
   * is verified and never moved: it is an answer about the application, and
   * quietly serving somewhere else would make that answer wrong. An UNPINNED
   * port came from detection or from this package's default and carries no such
   * intent, so a collision moves it rather than failing a preview over a number
   * nobody chose.
   *
   * @param connection - the pooled connection to the sandbox.
   * @param resolved - the port this preview would use, and whether a person chose it.
   * @param signal - cancels the probe.
   * @returns the port to bind the dev server and the tunnel to.
   * @throws {@link StoryPreviewError} `STORY_PREVIEW_PORT_IN_USE` when a pinned
   * port is taken, or when the whole search span is.
   */
  private async settlePort(
    connection: SshConnection,
    resolved: { template: string; remotePort: number; portPinned: boolean },
    signal?: AbortSignal,
  ): Promise<number> {
    if (!portIsMovable(resolved.template, resolved.portPinned)) {
      const probe = await runSandboxCommand(
        connection,
        portProbeScript(resolved.remotePort),
        undefined,
        this.budget(signal),
      )
      // Anything but a definite `busy` proceeds: `unknown` is a machine with no
      // tool to ask with, and refusing on it would ground every preview there.
      if (probe.stdout.trim() !== 'busy') return resolved.remotePort
      throw new StoryPreviewError(
        `port ${String(resolved.remotePort)} on the sandbox is in use by something this run did not start, `
        + (resolved.portPinned
          ? 'and it was pinned by configuration, so this service will not move it. '
            + 'Stop whatever holds that port, or pin a different one.'
          : `and the command names ${String(resolved.remotePort)} directly, so moving the port would `
            + 'point the tunnel somewhere the server was never told to bind. '
            + `Put ${PORT_PLACEHOLDER} in the command where the port goes and this will pick a free one, `
            + 'or stop whatever holds that port.'),
        'STORY_PREVIEW_PORT_IN_USE',
      )
    }
    const search = await runSandboxCommand(
      connection,
      freePortScript(resolved.remotePort, PORT_SEARCH_SPAN),
      undefined,
      this.budget(signal),
    )
    // `none` parses to NaN, which is the whole-span-occupied case.
    const found = Number.parseInt(search.stdout.trim(), 10)
    if (!Number.isInteger(found) || found < 1 || found > 65_535) {
      throw new StoryPreviewError(
        `no free port between ${String(resolved.remotePort)} and `
        + `${String(resolved.remotePort + PORT_SEARCH_SPAN - 1)} on the sandbox; `
        + 'stop the dev servers still holding them.',
        'STORY_PREVIEW_PORT_IN_USE',
      )
    }
    return found
  }

  /**
   * Take back a port this run's own orphaned dev server is still holding.
   *
   * Best effort and never fatal: this is a repair attempted on the way to a
   * launch, and a machine that cannot say who holds a port is a machine where
   * the launch should proceed to the ordinary refusal rather than to an error
   * about the repair. The script itself declines to kill anything it cannot
   * prove belongs to this run, so a failure here costs a preview nothing it
   * would otherwise have had.
   *
   * @param connection - the pooled connection to the sandbox.
   * @param sandbox - the run's checkout, whose workdir bounds what may be killed.
   * @param port - the port to reclaim.
   * @param signal - cancels the attempt.
   * @returns once the attempt has been made.
   */
  private async reclaimPort(
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    port: number,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      await runSandboxCommand(
        connection,
        reclaimPortScript(sandbox.workdir, port),
        undefined,
        this.budget(signal),
      )
    } catch {
      // Deliberately swallowed: see the doc comment.
    }
  }

  /**
   * Decide which port this preview is ABOUT, before anything is launched.
   *
   * The port this service probes, waits on, and tunnels to has to be the port
   * the dev server will actually bind, and there are two ways to know it. A
   * command carrying {@link PORT_PLACEHOLDER} is told the port, so the answer is
   * whatever this service resolves. A command WITHOUT the placeholder was told
   * nothing: it names its port in its own text, and that text is the only
   * authority on the matter — a default this service picked instead would be a
   * number nobody connected to the command, free precisely because nothing is
   * listening on it, and the preview would then spend its whole readiness
   * deadline waiting on silence while the server ran happily one port away.
   *
   * That is not a corner case. The surface that offers the last command for
   * editing hands back what was RUN, and what was run has the placeholder
   * already substituted — so the second start of any preview reaches this with a
   * hard port in the text and none in the request.
   *
   * @param template - the command as it will be rendered.
   * @param pinned - the port a person put in the request or the configuration.
   * @param fallback - the port to use when neither the command nor a person names one.
   * @returns the port to probe, wait on, and tunnel to.
   * @throws {@link StoryPreviewError} `STORY_PREVIEW_PORT_CONFLICT` when a pinned
   * port and the command's own text name different ports.
   */
  private portFor(template: string, pinned: number | undefined, fallback: number): number {
    if (template.includes(PORT_PLACEHOLDER)) return pinned ?? fallback
    const named = portInCommand(template)
    if (named === undefined) return pinned ?? fallback
    if (pinned !== undefined && pinned !== named) {
      throw new StoryPreviewError(
        `the command binds port ${String(named)} but port ${String(pinned)} was pinned for this preview, `
        + 'so the tunnel would point at a port the server was never told to bind. '
        + `Put ${PORT_PLACEHOLDER} in the command where the port goes, or pin ${String(named)}.`,
        'STORY_PREVIEW_PORT_CONFLICT',
      )
    }
    return named
  }

  /**
   * Decide what to run, and say where the decision came from.
   *
   * Configuration outranks detection and the operator outranks both: a person
   * who typed a command has just told this service the detector is wrong.
   */
  private async resolveCommand(
    request: StartStoryPreviewRequest,
    connection: SshConnection,
    sandbox: StoryRunSandbox,
    signal?: AbortSignal,
  ): Promise<{
    template: string
    remotePort: number
    source: StoryPreviewCommandSource
    /**
     * Whether a person chose this port. A pinned port is never moved to dodge a
     * collision: it is an answer about the application, and serving somewhere
     * else would make that answer wrong.
     */
    portPinned: boolean
  }> {
    const pinned = request.remotePort ?? this.config.remotePort
    const portPinned = pinned !== undefined
    if (request.command !== undefined && request.command.trim().length > 0) {
      const template = request.command.trim()
      return {
        template,
        remotePort: this.portFor(template, pinned, DEFAULT_PREVIEW_PORT),
        source: 'operator',
        portPinned,
      }
    }
    if (this.config.command !== undefined && this.config.command.trim().length > 0) {
      const template = this.config.command.trim()
      return {
        template,
        remotePort: this.portFor(template, pinned, DEFAULT_PREVIEW_PORT),
        source: 'configured',
        portPinned,
      }
    }
    const proposal = await this.readFacts(connection, sandbox, signal)
    if (proposal === undefined) {
      throw new StoryPreviewError(
        'nothing in this checkout names a way to run it; supply a command to preview it',
        'STORY_PREVIEW_NO_COMMAND',
      )
    }
    return {
      template: proposal.command,
      remotePort: this.portFor(proposal.command, pinned, proposal.remotePort),
      source: 'detected',
      portPinned,
    }
  }

  /** Record a session that never became reachable, and say so to the caller. */
  private async fail(
    session: StoryPreview,
    reason: string,
    log: string,
  ): Promise<StoryPreview> {
    const failed: StoryPreview = {
      ...session,
      state: 'failed',
      failure: reason,
      log,
      stoppedAt: Date.now(),
    }
    return this.record(failed)
  }

  /**
   * Stop one run's preview: close the tunnel, then kill the process tree on
   * the sandbox.
   *
   * Tolerant by design — a session whose machine is unreachable is still
   * recorded as stopped, because the alternative is a record no one can ever
   * clear and a run that can never be previewed again.
   *
   * @param request - the run whose preview to stop.
   * @param signal - abandons the remote teardown; the session is still recorded as stopped.
   * @returns the session in its terminal state.
   * @throws {@link StoryPreviewError} when the run never had a preview.
   */
  @Remote('stop')
  async stop(request: StopStoryPreviewRequest, signal?: AbortSignal): Promise<StopStoryPreviewResult> {
    const table = this.requireTable()
    const existing = table.get(request.runId)
    if (existing === undefined) {
      throw new StoryPreviewError(
        `no preview has been started for story run "${request.runId}"`,
        'STORY_PREVIEW_NOT_RUNNING',
      )
    }

    await this.tunnels.get(request.runId)?.close()
    this.tunnels.delete(request.runId)

    let log = existing.log
    try {
      const sandbox = await this.requireCheckout(request.runId)
      const connection = await this.connect(sandbox)
      log = await this.readLog(connection, sandbox, signal)
      await runSandboxCommand(connection, stopScript(sandbox.workdir), undefined, this.budget(signal))
    } catch {
      // Deliberately swallowed: see the doc comment. The tunnel is already
      // closed, so nothing is reachable through this harness either way.
    }

    const stopped: StoryPreview = {
      ...existing,
      state: 'stopped',
      log,
      stoppedAt: Date.now(),
    }
    return { preview: await this.record(stopped) }
  }
}

export default StoryPreviewService
