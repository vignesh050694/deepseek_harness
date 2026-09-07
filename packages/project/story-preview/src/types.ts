/**
 * Pure payload vocabulary of the story-preview domain: one live view of what a
 * run's checkout actually does when it runs.
 *
 * A preview is not part of the pipeline. The pipeline ends at a pull request
 * and never deploys, which leaves an operator reading a diff to decide whether
 * a screen is right. A preview closes that gap without widening the pipeline's
 * authority: it starts the repository's OWN dev command inside the checkout
 * the run already owns, on the sandbox that already holds it, and forwards one
 * port back to the operator's browser.
 *
 * Two rules shape everything here.
 *
 * **The dev server is never exposed.** It is started bound to the sandbox's
 * loopback, so the only route to it is the SSH tunnel this domain opens, which
 * itself listens on the harness machine's loopback. Nothing in a preview is
 * reachable from either machine's network.
 *
 * **The command is the deployment's, not the model's.** A preview runs a
 * command a person configured or confirmed. Detection proposes; it never
 * starts something it inferred on its own.
 *
 * Free of this package's host-side imports (cordis, ssh2, node:net), so the
 * same declarations serve the host through `./types` and the browser through
 * `./client`.
 *
 * @module @deepseek-ai/dsh-story-preview/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one preview session across its life. */
export type StoryPreviewId = Branded<'StoryPreviewId'>

/**
 * Where a preview currently is.
 *
 * `starting` has launched the command and is waiting for the port to accept a
 * connection; `ready` has a tunnel an operator can open; `stopped` was ended
 * deliberately or with its run; `failed` never became reachable, and carries
 * the reason and the command's own output.
 */
export type StoryPreviewState = 'starting' | 'ready' | 'stopped' | 'failed'

/**
 * How a preview command was arrived at. An operator deciding whether to trust
 * a command needs to know whether a person wrote it or this package guessed
 * it from the checkout.
 */
export type StoryPreviewCommandSource =
  /** Stated in the deployment's configuration for this project or repository. */
  | 'configured'
  /** Supplied by the operator in the start request. */
  | 'operator'
  /** Proposed by {@link detectPreviewCommand} from what the checkout contains. */
  | 'detected'

/** One dev command proposal, with the evidence that produced it. */
export interface DetectedPreviewCommand {
  /**
   * The shell command, with `{{port}}` already substituted. Runs inside the
   * run's checkout directory.
   */
  readonly command: string
  /** The loopback port on the sandbox the command is expected to bind. */
  readonly remotePort: number
  /** What in the checkout produced this proposal, named so a person can check it. */
  readonly evidence: string
  /**
   * How sure the detector is. `high` matched a framework AND a script that
   * accepts an explicit port; `low` found something runnable but is guessing
   * at the port, so the operator should confirm before starting.
   */
  readonly confidence: 'high' | 'low'
}

/** What a checkout contains, as far as detection needs to know. */
export interface PreviewCheckoutFacts {
  /** Repository-root entry names, files and directories alike. */
  readonly entries: readonly string[]
  /** Parsed `package.json` scripts, empty when the file is absent or unreadable. */
  readonly scripts: Readonly<Record<string, string>>
  /** Dependency names declared in `package.json`, both runtime and dev. */
  readonly dependencies: readonly string[]
}

/** Full durable state of one preview session. */
export interface StoryPreview {
  /** Stable identity. */
  readonly id: StoryPreviewId
  /** The run whose checkout is being previewed. */
  readonly runId: string
  /** Where the preview currently is. */
  readonly state: StoryPreviewState
  /** The command that was run, verbatim, with every placeholder substituted. */
  readonly command: string
  /**
   * The command BEFORE substitution, absent on sessions recorded before this
   * was kept.
   *
   * Stored beside the rendered text because the two have different jobs. The
   * rendered command is the account of what ran and belongs in a log. The
   * template is what a surface must offer for editing: hand back the rendered
   * one and its `{{port}}` comes back as the number it resolved to last time,
   * which turns a command this service can move off a busy port into one it
   * cannot.
   */
  readonly template?: string
  /** Where that command came from. */
  readonly source: StoryPreviewCommandSource
  /** The loopback port the command was asked to bind on the sandbox. */
  readonly remotePort: number
  /**
   * The loopback port on the HARNESS machine the tunnel listens on, absent
   * until the tunnel is open. Allocated by the operating system per session,
   * never configured: two previews must never contend for one number.
   */
  readonly localPort?: number
  /**
   * The address to open, absent until the preview is `ready`. Always a
   * loopback URL on the harness machine.
   */
  readonly url?: string
  /**
   * Process id of the command on the sandbox, absent when the launch never
   * reported one. Kept so a session orphaned by a harness restart can still
   * be reaped.
   */
  readonly pid?: number
  /** Absolute path of the command's log file on the sandbox. */
  readonly logPath: string
  /**
   * Tail of that log, refreshed on read and bounded by configuration. This is
   * the only account of why a `failed` preview failed, so it is stored rather
   * than fetched on demand: the sandbox connection may be gone by the time
   * anyone looks.
   */
  readonly log: string
  /** Why the preview never became reachable, present only in the `failed` state. */
  readonly failure?: string
  /** Epoch milliseconds the command was launched. */
  readonly startedAt: number
  /** Epoch milliseconds the port first accepted a connection. */
  readonly readyAt?: number
  /** Epoch milliseconds the session ended. */
  readonly stoppedAt?: number
}

/** Request payload to start a preview for one run. */
export interface StartStoryPreviewRequest {
  /** The run whose checkout to preview. */
  readonly runId: string
  /**
   * The command to run, overriding both configuration and detection. A
   * `{{port}}` placeholder is substituted with {@link remotePort}.
   */
  readonly command?: string
  /**
   * The loopback port the command binds on the sandbox. Omitted uses the
   * configured default, or the detector's proposal.
   */
  readonly remotePort?: number
}

/** Response payload from starting a preview. */
export interface StartStoryPreviewResult {
  /** The session as it stands once the port answered, or once it failed. */
  readonly preview: StoryPreview
}

/** Request payload to read one run's preview. */
export interface GetStoryPreviewRequest {
  /** The run whose session to read. */
  readonly runId: string
}

/** Response payload of a single-preview read. */
export interface GetStoryPreviewResult {
  /** The session, absent when the run has none. */
  readonly preview?: StoryPreview
  /**
   * What this package would run if asked to start one now, absent when it
   * found nothing runnable. Served beside the session so a surface can offer
   * the command for confirmation before anything is launched.
   */
  readonly proposal?: DetectedPreviewCommand
}

/** Request payload to stop a preview. */
export interface StopStoryPreviewRequest {
  /** The run whose session to stop. */
  readonly runId: string
}

/** Response payload from stopping a preview. */
export interface StopStoryPreviewResult {
  /** The session in its terminal state. */
  readonly preview: StoryPreview
}

/** The whole root-scoped preview list, newest first. */
export interface StoryPreviewListValue {
  /** Every session recorded so far. */
  readonly previews: readonly StoryPreview[]
}
