/**
 * Routing Service Provider for the bash capability seam. It IS the sandboxing
 * local executor — every mechanic, deadline, and confinement rule inherited
 * verbatim — with one addition: a call whose resolved spec names a remote
 * target runs on that machine over SSH instead of on this one.
 *
 * The routing decision is not made here. The tool layer resolves the calling
 * session's target through `ctx.remoteHosts` and stamps it on the spec, so this
 * executor only reads it. A call with no target takes the inherited local path
 * unchanged, which is why a workspace configured for local execution behaves
 * exactly as it did before this package existed.
 *
 * A remote command is confined by the machine it runs on, so no
 * {@link ShellSandboxInfo} is stamped on a routed result: reporting a local
 * sandbox mode for a command that never touched this filesystem would describe
 * an enclosure that did not apply.
 *
 * @module @deepseek-ai/dsh-bash-remote
 */

import { Context } from '@deepseek-ai/cordis'
import { ENV_OVERRIDES } from '@deepseek-ai/dsh-bash-local'
import type { Config as LocalConfig } from '@deepseek-ai/dsh-bash-local'
import { SandboxBashExecutor } from '@deepseek-ai/dsh-bash-sandbox'
import type {
  CollectedOutput, ShellExecSpec, ShellProcess, ShellProcessRead, ShellRemoteTarget, ShellRunResult,
} from '@deepseek-ai/dsh-shell'
import { classifyConnectFailure, sandboxConnectionError, sshExec, sshOpen } from '@deepseek-ai/dsh-remote-host'
import type { RemoteHost, SshExecResult } from '@deepseek-ai/dsh-remote-host'
// Type-only: resolves ctx.remoteHosts for the service inject.
import type {} from '@deepseek-ai/dsh-remote-host'
import type { ClientChannel } from 'ssh2'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'

/**
 * Plugin config: the local executor's knobs, verbatim. Where a session's
 * commands run is per-workspace durable state, not a deployment constant, and
 * how to reach a machine is the remote-host configuration's — so neither is
 * here.
 */
export type Config = LocalConfig

/**
 * One remote stream's unread tail. Bounded like the local executor's buffers:
 * a reader that falls behind loses the overflow and is told so, rather than
 * letting a chatty command grow the host process without limit.
 */
export class RemoteStreamBuffer {
  private pending: string[] = []
  private bytes = 0
  private lossy = false

  /** @param maxBytes - retained-tail budget; output past it is dropped. */
  constructor(private readonly maxBytes: number) {}

  /**
   * Retain one chunk for the next read.
   * @param chunk - bytes read from the remote stream.
   */
  push(chunk: Buffer): void {
    if (this.bytes >= this.maxBytes) {
      this.lossy = true
      return
    }
    const room = this.maxBytes - this.bytes
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk
    if (kept.length < chunk.length) this.lossy = true
    this.pending.push(kept.toString('utf8'))
    this.bytes += kept.length
  }

  /**
   * Take everything retained since the previous read.
   * @returns the unread text and whether anything was dropped since that read.
   */
  drain(): { text: string; lossy: boolean } {
    const text = this.pending.join('')
    const lossy = this.lossy
    this.pending = []
    this.bytes = 0
    this.lossy = false
    return { text, lossy }
  }
}

/**
 * Project one SSH exit signal onto the seam's Node signal vocabulary. SSH
 * reports the bare name (`KILL`), Node the prefixed one.
 * @param signal - the signal name the remote shell reported, if any.
 * @returns the prefixed signal name, or null for a normal exit.
 */
export function nodeSignal(signal: string | null): NodeJS.Signals | null {
  if (signal === null || signal.length === 0) return null
  return (signal.startsWith('SIG') ? signal : `SIG${signal}`) as NodeJS.Signals
}

/** Project one captured remote stream onto the seam's collected-output shape. */
function collected(stream: SshExecResult['stdout']): CollectedOutput {
  return { text: stream.text, truncated: stream.truncated }
}

/**
 * Registers as `ctx.shell` in place of the sandboxing local executor, adding
 * the remote arm. It requires `ctx.remoteHosts`, which owns every endpoint,
 * credential, and connection the remote arm uses.
 */
export class RemoteBashExecutor extends SandboxBashExecutor {
  static override inject = ['subprocess', 'sandbox', 'sandboxPolicy', 'remoteHosts']

  // No own Config: the local knobs are inherited (the config catalog walks the
  // inherited static), and the routing inputs are owned elsewhere — see the
  // Config alias above.

  // The catalog generator reads a plugin's config type off its constructor's
  // second parameter, so this row's `config:` block is documented only while
  // the constructor is declared.
  // oxlint-disable-next-line eslint/no-useless-constructor -- declares the config parameter the catalog reads
  constructor(ctx: Context, config: Config) {
    super(ctx, config)
  }

  override get remoteCapable(): boolean {
    return true
  }

  override async run(spec: ShellExecSpec): Promise<ShellRunResult> {
    if (spec.remote === undefined) return await super.run(spec)
    return await this.runRemote(spec, spec.remote)
  }

  override start(spec: ShellExecSpec): ShellProcess {
    if (spec.remote === undefined) return super.start(spec)
    return this.startRemote(spec, spec.remote)
  }

  /**
   * The environment one routed command runs with: the same model-friendly
   * terminal overrides local commands get, then the caller's own entries, then
   * the trusted managed snapshot — the local executor's merge order exactly,
   * so a command does not observe a different world for having been routed.
   */
  private remoteEnv(spec: ShellExecSpec): Record<string, string> {
    return { ...ENV_OVERRIDES, ...spec.env, ...spec.dshEnv }
  }

  /**
   * The directory a routed command starts in: the directory the tool layer
   * resolved on the TARGET machine when the calling session was bound to one,
   * otherwise the remote configuration's own — never `spec.workdir`. The
   * resolved `spec.workdir` names a path on THIS machine (the workspace
   * directory, or the session's cwd), and entering it on the remote host would
   * either fail or, worse, succeed against an unrelated directory that happens
   * to share the spelling.
   */
  private remoteWorkdir(host: RemoteHost, target: ShellRemoteTarget): string | undefined {
    return target.workdir ?? host.workdir
  }

  /** Run one command on the target machine with this executor's deadline and cause classification. */
  private async runRemote(spec: ShellExecSpec, target: ShellRemoteTarget): Promise<ShellRunResult> {
    const { host, connection } = await this.ctx.remoteHosts.connect(target)
    // One deadline combines the executor timeout and upstream cancellation, as
    // the local path does; disposal clears its timer.
    using d = deadline(spec.signal, spec.timeoutMs, 'BASH_TIMEOUT')
    let result: SshExecResult
    try {
      result = await sshExec(connection.client, spec.command, {
        maxBytes: spec.stdoutMaxBytes,
        env: this.remoteEnv(spec),
        signal: d.signal,
        ...this.remoteWorkdir(host, target) === undefined ? {} : { workdir: this.remoteWorkdir(host, target) },
        ...spec.stdin === undefined ? {} : { stdin: spec.stdin },
      })
    } catch (error) {
      // A channel that could not be opened is the connection failing, which is
      // an infrastructure failure by the seam's contract: it rejects rather
      // than resolving as a command that exited badly. The transport classifies
      // its own rejections, so the cause is read back through the same
      // classification rather than re-derived here.
      throw sandboxConnectionError(target.name, classifyConnectFailure(error).message)
    }
    const timedOut = timeoutOf(d.signal, 'BASH_TIMEOUT') !== undefined
    return {
      exitCode: result.exitCode,
      signal: nodeSignal(result.signal),
      timedOut,
      aborted: d.signal.aborted && !timedOut,
      timeoutMs: spec.timeoutMs,
      stdout: collected(result.stdout),
      stderr: collected(result.stderr),
    }
  }

  /**
   * Start one background command on the target machine. The handle is returned
   * synchronously like the local path's, so the job registry can own it before
   * the connection is established; a connection that then fails settles the
   * handle as killed and delivers its reason through the read path, which is
   * exactly how the local path reports a failed spawn.
   */
  private startRemote(spec: ShellExecSpec, target: ShellRemoteTarget): ShellProcess {
    const stdout = new RemoteStreamBuffer(this.config.maxOutputBytes)
    const stderr = new RemoteStreamBuffer(this.config.maxOutputBytes)
    let channel: ClientChannel | undefined
    let startFailure: string | undefined
    // Read instead of `proc.status` inside the pump: the handle's status is
    // settled from two places, and a property read there narrows to whatever
    // the last branch proved rather than to what kill() may have written since.
    let killed = false
    const proc: ShellProcess = {
      status: 'running',
      exitCode: null,
      signal: null,
      // Deferred by one microtask so the handle it settles is fully
      // constructed; the seam requires `done` to exist on the returned handle.
      done: Promise.resolve()
        .then(async () => {
          await this.pumpRemote(proc, spec, target, stdout, stderr, () => killed, (opened) => { channel = opened })
        })
        .catch((error: unknown) => {
          proc.status = 'killed'
          startFailure = `remote start failed: ${error instanceof Error ? error.message : String(error)}`
        }),
      readOutput: (): ShellProcessRead => {
        const out = stdout.drain()
        const err = stderr.drain()
        const note = startFailure ?? ''
        startFailure = undefined
        const errText = err.text.length > 0 ? err.text : note
        const separator = out.text.length > 0 && !out.text.endsWith('\n') ? '\n' : ''
        return {
          delta: out.text + (errText.length > 0 ? `${separator}[stderr]\n${errText}` : ''),
          lossy: out.lossy || err.lossy,
        }
      },
      kill: (): boolean => {
        if (proc.status !== 'running') return false
        killed = true
        proc.status = 'killed'
        channel?.signal('KILL')
        channel?.close()
        return true
      },
    }
    return proc
  }

  /** Open the remote channel, stream it into the buffers, and settle the handle at close. */
  private async pumpRemote(
    proc: ShellProcess,
    spec: ShellExecSpec,
    target: ShellRemoteTarget,
    stdout: RemoteStreamBuffer,
    stderr: RemoteStreamBuffer,
    isKilled: () => boolean,
    adopt: (channel: ClientChannel) => void,
  ): Promise<void> {
    const { host, connection } = await this.ctx.remoteHosts.connect(target)
    const channel = await sshOpen(connection.client, spec.command, {
      env: this.remoteEnv(spec),
      ...this.remoteWorkdir(host, target) === undefined ? {} : { workdir: this.remoteWorkdir(host, target) },
    })
    adopt(channel)
    const outcome = await new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
      let exitCode: number | null = null
      let exitSignal: string | null = null
      channel.on('data', (chunk: Buffer) => { stdout.push(chunk) })
      channel.stderr.on('data', (chunk: Buffer) => { stderr.push(chunk) })
      channel.on('exit', (code: number | null, signalName?: string) => {
        exitCode = code
        exitSignal = signalName ?? null
      })
      channel.on('close', () => { resolve({ exitCode, signal: exitSignal }) })
      if (spec.stdin !== undefined) channel.end(spec.stdin)
      else channel.end()
      // A kill that arrived while the channel was still opening left the
      // handle settled with nothing to kill; honor it now — after the close
      // listener exists, so the settlement it produces is not lost.
      if (isKilled()) {
        channel.signal('KILL')
        channel.close()
      }
    })
    // A kill that landed while the channel was open already settled the
    // status; otherwise a signalled or aborted exit is a kill and anything
    // else completed.
    if (!isKilled()) {
      proc.status = outcome.signal !== null || spec.signal?.aborted === true ? 'killed' : 'completed'
    }
    proc.exitCode = outcome.exitCode
    proc.signal = nodeSignal(outcome.signal)
  }
}

export default RemoteBashExecutor
