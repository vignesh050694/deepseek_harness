/**
 * The arithmetic behind the Token Consumption page. Tested apart from the view
 * because a cost figure that is quietly wrong is never questioned.
 */

import { describe, expect, it } from 'vitest'
import type { ModelRate, StoryRun } from '@deepseek-ai/dsh-story-run/client'
import {
  breakdown,
  entriesOf,
  formatRate,
  formatTokens,
  formatUsd,
  rateOf,
  todayOf,
  totalOf,
} from '../src/client/usage-model.ts'

const PRICING: Record<string, ModelRate> = {
  // The catalogue's own published rates for this route, cache included.
  'anthropic/claude-sonnet-4.5': {
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
    source: 'catalogue',
  },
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

  it('bills cached input at the cache rate, which is the whole point of the cache', () => {
    const total = totalOf(
      entriesOf([run({ usage: [usage({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })] })]),
      PRICING,
    )
    // 1M cache reads at $0.30, not at the $3 fresh-input rate: pricing them as
    // fresh input overstates a cache-heavy run's bill by an order of magnitude.
    expect(total.costUsd).toBeCloseTo(0.3, 6)
    expect(total.totalTokens).toBe(1_000_000)
    expect(total.cacheReadTokens).toBe(1_000_000)
  })

  it('falls back to the input rate for a provider that does not price its cache apart', () => {
    const flat: Record<string, ModelRate> = {
      'anthropic/claude-sonnet-4.5': { input: 3, output: 15, source: 'catalogue' },
    }
    const total = totalOf(
      entriesOf([run({ usage: [usage({
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 1_000_000,
      })] })]),
      flat,
    )
    expect(total.costUsd).toBeCloseTo(6, 6)
  })

  it('bills a cache write at its own rate where the provider states one', () => {
    const total = totalOf(
      entriesOf([run({ usage: [usage({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 })] })]),
      PRICING,
    )
    expect(total.costUsd).toBeCloseTo(3.75, 6)
  })

  it('counts tokens but no cost for a model with no known rate, and says so', () => {
    const total = totalOf(entriesOf([run({ usage: [usage({ model: 'unknown/model' })] })]), PRICING)
    expect(total.totalTokens).toBe(2_000_000)
    expect(total.costUsd).toBe(0)
    expect(total.costIncomplete).toBe(true)
  })

  it('carries the distinct models a total covers, so a row can name its rate', () => {
    const mixed = totalOf(
      entriesOf([run({ usage: [usage(), usage({ model: 'openai/gpt-5.1-codex' }), usage()] })]),
      PRICING,
    )
    expect(mixed.models).toEqual(['anthropic/claude-sonnet-4.5', 'openai/gpt-5.1-codex'])
    expect(rateOf(mixed.models, PRICING)).toBeUndefined()
    expect(rateOf(['anthropic/claude-sonnet-4.5'], PRICING)?.output).toBe(15)
    expect(rateOf(['unknown/model'], PRICING)).toBeUndefined()
  })
})

describe('rate formatting', () => {
  it('quotes a rate the way a price list does', () => {
    expect(formatRate(3)).toBe('$3')
    expect(formatRate(15)).toBe('$15')
    expect(formatRate(0.3)).toBe('$0.30')
    expect(formatRate(3.75)).toBe('$3.75')
    expect(formatRate(0)).toBe('$0')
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
    // The reviewers are named apart because they are routed apart: each can
    // run on its own model, so one label over both would total two models'
    // spend into a single row.
    const rows = breakdown(entriesOf(runs), 'agent', PRICING, names, titles)
    expect(rows.map(row => row.label).sort()).toStrictEqual(['Code review', 'Implementer', 'Planner'])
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
