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
 *
 * Rolls over into hours because story runs reach them: a coding phase that
 * took two and a half hours reads as `2h 31m`, where `151m 12s` makes the
 * reader do the division. Seconds are dropped once hours are in play — at that
 * scale they are noise, and keeping them would push the column wider than the
 * step titles beside it.
 * @param ms - elapsed milliseconds.
 * @returns hours and minutes, minutes and seconds, or seconds alone.
 */
export function humanElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${String(hours)}h ${String(minutes)}m`
  return minutes === 0 ? `${String(seconds)}s` : `${String(minutes)}m ${String(seconds)}s`
}

/**
 * How long the run spent in each phase, in milliseconds.
 *
 * Attribution is between consecutive activity lines: the gap from one line to
 * the next was spent in the phase in force at the EARLIER of the two. That is
 * the only reading the record actually supports — a run stores no phase
 * boundaries, only a stream of lines that each name the phase they were written
 * under — and it has the property that matters here, which is that the parts
 * sum to the whole with nothing unaccounted for.
 *
 * A phase is SUMMED across every visit, because the pipeline loops: `coding`
 * and `reviewing` are entered once per fix pass, and the rail draws each phase
 * once. "How long did the code phase take" means all of it.
 *
 * `undefined` is a real answer, not zero. A run's log is capped and its oldest
 * lines are dropped, so a long run genuinely no longer knows how long its first
 * phases took — and a `0s` there would be a confident wrong answer where a dash
 * is the true one.
 *
 * @param run - the run to measure, absent before one is started.
 * @param now - the clock, so a phase in flight keeps counting.
 * @returns milliseconds per phase; `undefined` for a phase whose lines were
 * dropped, absent for a phase never entered.
 */
export function phaseDurations(
  run: StoryRun | undefined,
  now: number,
): ReadonlyMap<StoryRunPhase, number | undefined> {
  const spans = new Map<StoryRunPhase, number | undefined>()
  if (run === undefined || run.events.length === 0) return spans

  const events = [...run.events].sort((left, right) => left.seq - right.seq)
  const add = (phase: StoryRunPhase, ms: number): void => {
    // Math.max guards a clock that stepped backwards between two writes; a
    // negative gap would otherwise subtract from a phase's real total.
    spans.set(phase, (spans.get(phase) ?? 0) + Math.max(0, ms))
  }

  const first = events[0]
  if (first === undefined) return spans
  // Only when nothing was dropped can the run's own start be attributed: with
  // an evicted head, `startedAt` is separated from the oldest surviving line by
  // work this cannot see.
  if (first.seq === 1) add(first.phase, first.at - run.startedAt)

  for (let index = 0; index < events.length - 1; index++) {
    const current = events[index]
    const next = events[index + 1]
    if (current === undefined || next === undefined) continue
    add(current.phase, next.at - current.at)
  }

  const last = events.at(-1)
  if (last !== undefined) {
    // A run still working is measured against the clock so its current phase
    // ticks; a finished one against its last write, which is when it stopped.
    add(last.phase, (isWorking(run) ? now : run.updatedAt) - last.at)
  }

  // Everything up to and including the oldest surviving line's phase is
  // unknowable once the head was dropped: that phase is only partly on the
  // record, and the ones before it are not on it at all.
  if (first.seq !== 1) {
    const firstKnown = PHASE_ORDER.indexOf(first.phase)
    const upTo = firstKnown === -1 ? PHASE_ORDER.length : firstKnown
    for (let index = 0; index <= upTo && index < PHASE_ORDER.length; index++) {
      const phase = PHASE_ORDER[index]
      if (phase !== undefined && spans.has(phase)) spans.set(phase, undefined)
    }
  }
  return spans
}

/**
 * How long the whole run has taken, wall-clock.
 *
 * Read from the run's own timestamps rather than by summing
 * {@link phaseDurations}, so it stays right even when the log's head was
 * dropped and the per-phase parts no longer add up to it.
 * @param run - the run to measure, absent before one is started.
 * @param now - the clock, so a run in flight keeps counting.
 * @returns elapsed milliseconds, zero when there is no run.
 */
export function runElapsed(run: StoryRun | undefined, now: number): number {
  if (run === undefined) return 0
  return Math.max(0, (isWorking(run) ? now : run.updatedAt) - run.startedAt)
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
