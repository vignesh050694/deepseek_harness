/**
 * What each tab needs to know about a run's phase: which one it is, whether
 * the host is working on it right now, and how long it has been.
 *
 * Shared so the six tabs agree. A phase that is running has to LOOK running in
 * every one of them — the alternative is what a reader saw before this module
 * existed: a Terminal that said nothing had run while an agent was minutes
 * into the checkout.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/phase-view
 */

import type { StoryRun, StoryRunPhase } from '@deepseek-ai/dsh-story-run/client'
import { isAwaitingAnswers } from './story-run-controller.ts'

/** The pipeline's phases in the order a run passes through them. */
export const PHASE_ORDER: readonly StoryRunPhase[] = [
  'provisioning',
  'clarifying',
  'planning',
  'coding',
  'reviewing',
  'publishing',
  'done',
]

/** What each phase is called on the timeline. */
export const PHASE_NAME: Readonly<Record<StoryRunPhase, string>> = {
  provisioning: 'Clone into sandbox',
  clarifying: 'Clarify the requirement',
  planning: 'Plan against the repository',
  coding: 'Write the code',
  reviewing: 'Review and adversarial review',
  publishing: 'Push and open a pull request',
  done: 'Done',
  failed: 'Stopped',
}

/** One line saying what each phase actually does, for the timeline. */
export const PHASE_DETAIL: Readonly<Record<StoryRunPhase, string>> = {
  provisioning: 'Clones the repository onto the sandbox and opens the run branch.',
  clarifying: 'Reads the checkout and asks only what it cannot settle from the code.',
  planning: 'Explores the repository and commits to an approach before writing anything.',
  coding: 'Implements the plan in the checkout and commits the result.',
  reviewing: 'A correctness review and an adversarial review read the diff.',
  publishing: 'Pushes the run branch to GitHub and opens a pull request for it.',
  done: 'The work is on the run branch and in its pull request. Nothing is deployed.',
  failed: 'The run stopped before finishing; the reason is on the timeline.',
}

/** How one timeline step stands relative to where the run is. */
export type PhaseStanding = 'done' | 'active' | 'pending'

/**
 * Whether the host is advancing this run right now, as opposed to waiting on
 * the operator or having finished.
 * @param run - the run to classify, absent before one is started.
 * @returns true while a phase is in flight.
 */
export function isWorking(run: StoryRun | undefined): boolean {
  if (run === undefined) return false
  if (run.phase === 'done' || run.phase === 'failed') return false
  return !isAwaitingAnswers(run)
}

/**
 * The phase a run has reached, as an index into {@link PHASE_ORDER}. A failed
 * run reports where it stopped rather than the terminal `failed`, which has no
 * place on the rail.
 * @param run - the run to place, absent before one is started.
 * @returns the index, or -1 when no run exists.
 */
export function reachedIndex(run: StoryRun | undefined): number {
  if (run === undefined) return -1
  if (run.phase !== 'failed') return PHASE_ORDER.indexOf(run.phase)
  const stoppedAt = run.failure?.phase ?? run.events.at(-1)?.phase
  return stoppedAt === undefined ? 0 : PHASE_ORDER.indexOf(stoppedAt)
}

/**
 * How one timeline step should render.
 * @param index - the step's position in {@link PHASE_ORDER}.
 * @param run - the run being rendered.
 * @returns the standing to draw the node and rail with.
 */
export function standingOf(index: number, run: StoryRun | undefined): PhaseStanding {
  const reached = reachedIndex(run)
  if (reached < 0) return 'pending'
  if (index < reached) return 'done'
  if (index > reached) return 'pending'
  return run?.phase === 'done' ? 'done' : 'active'
}

/**
 * A short human duration, for "working for 4m 12s".
 * @param ms - elapsed milliseconds.
 * @returns the duration as minutes and seconds, or seconds alone under a minute.
 */
export function humanElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes === 0 ? `${String(seconds)}s` : `${String(minutes)}m ${String(seconds)}s`
}

/**
 * When the current phase started, taken from the newest activity line that
 * belongs to it. Falls back to the run's own last write, which is the closest
 * fact available for a phase that has logged nothing yet.
 * @param run - the run to read.
 * @returns epoch milliseconds the phase appears to have started.
 */
export function phaseStartedAt(run: StoryRun): number {
  const entered = [...run.events].reverse().find(event => event.phase !== run.phase)
  const first = run.events.find(event => event.phase === run.phase && event.seq > (entered?.seq ?? 0))
  return first?.at ?? run.updatedAt
}
