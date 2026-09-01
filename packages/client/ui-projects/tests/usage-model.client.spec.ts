/**
 * The arithmetic behind the Token Consumption page. Tested apart from the view
 * because a cost figure that is quietly wrong is never questioned.
 */

import { describe, expect, it } from 'vitest'
import type { ModelRate, StoryRun } from '@deepseek-ai/dsh-story-run/client'
import {
  breakdown,
  entriesOf,
  formatTokens,
  formatUsd,
  todayOf,
  totalOf,
} from '../src/client/usage-model.ts'

const PRICING: Record<string, ModelRate> = {
  'anthropic/claude-sonnet-4.5': { input: 3, output: 15 },
}

function run(overrides: Partial<Omit<StoryRun, 'id'>> & { id?: string } = {}): StoryRun {
  return {
    id: 'run-1',
    projectId: 'proj-1',
    storyId: 'story-1',
    phase: 'done',
    clarifications: [],
    reviews: [],
    fixes: [],
    usage: [],
    events: [],
    sessions: {},
    startedAt: 0,
    updatedAt: 0,
    ...overrides,
  } as StoryRun
}

function usage(overrides: Partial<StoryRun['usage'][number]> = {}): StoryRun['usage'][number] {
  return {
    role: 'code',
    provider: 'openrouter',
    model: 'anthropic/claude-sonnet-4.5',
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    at: Date.now(),
    ...overrides,
  }
}

describe('usage totals', () => {
  it('prices input and output at their separate rates', () => {
    const total = totalOf(entriesOf([run({ usage: [usage()] })]), PRICING)
    // 1M input at $3 + 1M output at $15.
    expect(total.costUsd).toBeCloseTo(18, 6)
    expect(total.totalTokens).toBe(2_000_000)
    expect(total.costIncomplete).toBe(false)
  })

  it('bills cached input at the input rate rather than dropping it', () => {
    const total = totalOf(
      entriesOf([run({ usage: [usage({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })] })]),
      PRICING,
    )
    expect(total.costUsd).toBeCloseTo(3, 6)
    expect(total.totalTokens).toBe(1_000_000)
    expect(total.cacheReadTokens).toBe(1_000_000)
  })

  it('counts tokens but no cost for a model with no configured rate, and says so', () => {
    const total = totalOf(entriesOf([run({ usage: [usage({ model: 'unknown/model' })] })]), PRICING)
    expect(total.totalTokens).toBe(2_000_000)
    expect(total.costUsd).toBe(0)
    expect(total.costIncomplete).toBe(true)
  })
})

describe('today', () => {
  it('keeps what was spent since local midnight and drops what was not', () => {
    const now = new Date(2026, 8, 1, 14, 0, 0)
    const midnight = new Date(2026, 8, 1, 0, 0, 0).getTime()
    const entries = entriesOf([run({
      usage: [
        usage({ at: midnight + 60_000 }),
        usage({ at: midnight - 60_000 }),
      ],
    })])
    expect(todayOf(entries, now)).toHaveLength(1)
  })
})

describe('breakdown', () => {
  const runs = [
    run({ id: 'a', projectId: 'p1', storyId: 's1', usage: [usage({ role: 'plan' })] }),
    run({
      id: 'b',
      projectId: 'p2',
      storyId: 's2',
      usage: [usage({ role: 'code', outputTokens: 3_000_000 }), usage({ role: 'review' })],
    }),
  ]
  const names = (id: string): string => id === 'p1' ? 'First' : 'Second'
  const titles = (candidate: StoryRun): string => candidate.storyId === 's1' ? 'Story one' : 'Story two'

  it('groups by project, heaviest first', () => {
    const rows = breakdown(entriesOf(runs), 'project', PRICING, names, titles)
    expect(rows.map(row => row.label)).toStrictEqual(['Second', 'First'])
    expect(rows[0]?.calls).toBe(2)
  })

  it('groups by the agent that spent it, with reader-facing names', () => {
    const rows = breakdown(entriesOf(runs), 'agent', PRICING, names, titles)
    expect(rows.map(row => row.label).sort()).toStrictEqual(['Implementer', 'Planner', 'Reviewers'])
  })

  it('groups by story and by model', () => {
    expect(breakdown(entriesOf(runs), 'story', PRICING, names, titles).map(row => row.label))
      .toStrictEqual(['Story two', 'Story one'])
    expect(breakdown(entriesOf(runs), 'model', PRICING, names, titles)).toHaveLength(1)
  })
})

describe('formatting', () => {
  it('abbreviates millions and separates thousands', () => {
    expect(formatTokens(2_500_000)).toBe('2.50M')
    expect(formatTokens(12_345)).toBe((12_345).toLocaleString())
  })

  it('keeps a small cost from rounding away to nothing', () => {
    expect(formatUsd(0)).toBe('$0.00')
    expect(formatUsd(0.0031)).toBe('$0.0031')
    expect(formatUsd(4.2)).toBe('$4.20')
  })
})
