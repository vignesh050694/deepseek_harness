/**
 * Per-phase timing on the pipeline rail: how long each phase took, and what
 * the surface says when the run no longer knows.
 * @module @deepseek-ai/dsh-client-ui-projects/tests/phase-view
 */

import { describe, expect, it } from 'vitest'
import type { StoryRun, StoryRunEvent, StoryRunPhase } from '@deepseek-ai/dsh-story-run/client'
import { humanElapsed, phaseDurations, runElapsed } from '../src/client/phase-view.ts'

const T0 = 1_700_000_000_000

/** One activity line, as the run records them. */
function event(seq: number, phase: StoryRunPhase, atSeconds: number): StoryRunEvent {
  return { seq, at: T0 + atSeconds * 1000, phase, kind: 'phase', text: `${phase} ${String(seq)}` }
}

function run(events: readonly StoryRunEvent[], overrides: Partial<StoryRun> = {}): StoryRun {
  return {
    id: 'run-1',
    projectId: 'p1',
    storyId: 's1',
    phase: 'done',
    clarifications: [],
    reviews: [],
    fixes: [],
    checks: [],
    usage: [],
    pullRequests: [],
    events,
    sessions: {},
    startedAt: T0,
    updatedAt: events.at(-1)?.at ?? T0,
    ...overrides,
  } as unknown as StoryRun
}

describe('phaseDurations', () => {
  it('measures each phase from its own lines to the next phase\u2019s', () => {
    const spans = phaseDurations(run([
      event(1, 'provisioning', 0),
      event(2, 'planning', 30),
      event(3, 'coding', 90),
    ], { updatedAt: T0 + 150_000 }), T0 + 150_000)

    expect(spans.get('provisioning')).toBe(30_000)
    expect(spans.get('planning')).toBe(60_000)
    expect(spans.get('coding')).toBe(60_000)
  })

  it('sums a phase across every visit, because the fix loop re-enters it', () => {
    // code -> review -> code -> review is one run through two passes; the rail
    // draws each phase once, so "how long did coding take" means all of it.
    const spans = phaseDurations(run([
      event(1, 'coding', 0),
      event(2, 'reviewing', 10),
      event(3, 'coding', 25),
      event(4, 'reviewing', 45),
    ], { updatedAt: T0 + 60_000 }), T0 + 60_000)

    // coding: 0->10 and 25->45. reviewing: 10->25 and 45->60 (the run's end).
    expect(spans.get('coding')).toBe(30_000)
    expect(spans.get('reviewing')).toBe(30_000)
  })

  it('counts the wait before the first line as part of the first phase', () => {
    const spans = phaseDurations(run([
      event(1, 'provisioning', 12),
    ], { updatedAt: T0 + 12_000 }), T0 + 12_000)
    expect(spans.get('provisioning')).toBe(12_000)
  })

  it('keeps counting the phase in flight against the clock', () => {
    const working = run([event(1, 'coding', 0)], { phase: 'coding', updatedAt: T0 })
    expect(phaseDurations(working, T0 + 45_000).get('coding')).toBe(45_000)
  })

  it('answers undefined, not zero, for phases whose lines were dropped', () => {
    // The log is capped and drops its oldest lines, so seq starting above 1 is
    // how a run says it has forgotten its own beginning.
    const spans = phaseDurations(run([
      event(240, 'coding', 0),
      event(241, 'reviewing', 60),
    ], { updatedAt: T0 + 90_000 }), T0 + 90_000)

    // 'coding' is only partly on the record, so its total is unknowable.
    expect(spans.get('coding')).toBeUndefined()
    // Everything after the cut is fully recorded and still measurable.
    expect(spans.get('reviewing')).toBe(30_000)
    // A phase with no surviving line is absent, not zero.
    expect(spans.has('provisioning')).toBe(false)
  })

  it('never returns a negative span when a clock steps backwards', () => {
    // The second line is stamped EARLIER than the first. Started at the first
    // line's own time so the only gap in play is the backwards one.
    const spans = phaseDurations(run([
      event(1, 'planning', 30),
      event(2, 'coding', 10),
    ], { startedAt: T0 + 30_000, updatedAt: T0 + 10_000 }), T0 + 10_000)
    expect(spans.get('planning')).toBe(0)
    expect(spans.get('coding')).toBe(0)
  })

  it('has nothing to say about a run that has not started', () => {
    expect(phaseDurations(undefined, T0).size).toBe(0)
  })
})

describe('runElapsed', () => {
  it('reads the whole run from its own timestamps, not by summing the parts', () => {
    // The parts do not add up once the log's head is dropped; this still does.
    const dropped = run([event(240, 'coding', 600)], { updatedAt: T0 + 900_000 })
    expect(runElapsed(dropped, T0 + 900_000)).toBe(900_000)
  })

  it('keeps counting while the run is working', () => {
    const working = run([event(1, 'coding', 0)], { phase: 'coding', updatedAt: T0 })
    expect(runElapsed(working, T0 + 120_000)).toBe(120_000)
  })
})

describe('humanElapsed', () => {
  it('rolls over into hours, which story runs reach', () => {
    expect(humanElapsed(45_000)).toBe('45s')
    expect(humanElapsed(150_000)).toBe('2m 30s')
    expect(humanElapsed(9_060_000)).toBe('2h 31m')
  })
})
