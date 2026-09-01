/**
 * Turning recorded run usage into the numbers the Token Consumption page
 * shows: totals, today's share, and a breakdown by project, story, or agent.
 *
 * Pure and separate from the view so the arithmetic is testable — a cost page
 * that quietly miscounts is worse than one that shows nothing, because nobody
 * checks a number that looks plausible.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/usage-model
 */

import type { ModelRate, StoryRun, StoryRunUsageRole } from '@deepseek-ai/dsh-story-run/client'

/** Which dimension a breakdown groups by. */
export type UsageDimension = 'project' | 'story' | 'agent' | 'model'

/** One row of totals. */
export interface UsageTotals {
  /** Uncached input tokens. */
  readonly inputTokens: number
  /** Generated tokens. */
  readonly outputTokens: number
  /** Input served from the provider's cache. */
  readonly cacheReadTokens: number
  /** Every token billed, cache included. */
  readonly totalTokens: number
  /**
   * Cost in USD for the part that has a configured rate, and whether any
   * priced-out tokens were left out of it. A number beside "some models have
   * no rate" is a different claim from a complete one, so the flag travels
   * with it rather than being inferred from a zero.
   */
  readonly costUsd: number
  /** True when at least one entry's model had no configured rate. */
  readonly costIncomplete: boolean
}

/** One grouped row for the breakdown table. */
export interface UsageRow extends UsageTotals {
  /** Stable key of the group. */
  readonly key: string
  /** What the group is called. */
  readonly label: string
  /** How many model calls it covers. */
  readonly calls: number
}

/** What each agent role is called for a reader. */
export const ROLE_LABEL: Readonly<Record<StoryRunUsageRole, string>> = {
  clarify: 'Clarification',
  plan: 'Planner',
  code: 'Implementer',
  review: 'Reviewers',
}

/** The empty accumulator. */
function zero(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    costIncomplete: false,
  }
}

/**
 * Add one usage entry to a running total.
 * @param into - the total so far.
 * @param entry - the recorded spend.
 * @param rate - the model's configured rate, absent when it has none.
 * @returns the new total.
 */
function add(
  into: UsageTotals,
  entry: StoryRun['usage'][number],
  rate: ModelRate | undefined,
): UsageTotals {
  const cacheRead = entry.cacheReadTokens ?? 0
  const cacheWrite = entry.cacheWriteTokens ?? 0
  // Cached input is billed as input by every provider that reports it
  // separately, so it is priced at the input rate rather than dropped.
  const billedInput = entry.inputTokens + cacheRead + cacheWrite
  const cost = rate === undefined
    ? 0
    : (billedInput / 1_000_000) * rate.input + (entry.outputTokens / 1_000_000) * rate.output
  return {
    inputTokens: into.inputTokens + entry.inputTokens,
    outputTokens: into.outputTokens + entry.outputTokens,
    cacheReadTokens: into.cacheReadTokens + cacheRead,
    totalTokens: into.totalTokens + billedInput + entry.outputTokens,
    costUsd: into.costUsd + cost,
    costIncomplete: into.costIncomplete || rate === undefined,
  }
}

/** One usage entry with the run it belongs to. */
export interface UsageEntry {
  /** The run that spent it. */
  readonly run: StoryRun
  /** The recorded spend. */
  readonly usage: StoryRun['usage'][number]
}

/**
 * Flatten every run's usage into one list.
 * @param runs - the runs to read.
 * @returns one entry per recorded model call.
 */
export function entriesOf(runs: readonly StoryRun[]): readonly UsageEntry[] {
  return runs.flatMap(run => run.usage.map(usage => ({ run, usage })))
}

/**
 * Total a set of entries.
 * @param entries - the entries to total.
 * @param pricing - configured rates by model id.
 * @returns the totals.
 */
export function totalOf(
  entries: readonly UsageEntry[],
  pricing: Readonly<Record<string, ModelRate>>,
): UsageTotals {
  return entries.reduce((into, entry) => add(into, entry.usage, pricing[entry.usage.model]), zero())
}

/**
 * The entries recorded since local midnight.
 * @param entries - the entries to filter.
 * @param now - the instant "today" is measured from.
 * @returns the subset spent today.
 */
export function todayOf(entries: readonly UsageEntry[], now: Date): readonly UsageEntry[] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return entries.filter(entry => entry.usage.at >= midnight)
}

/** How one entry is keyed and labelled for each dimension. */
function groupOf(
  entry: UsageEntry,
  dimension: UsageDimension,
  projectName: (id: string) => string,
  storyTitle: (run: StoryRun) => string,
): { key: string; label: string } {
  switch (dimension) {
    case 'project':
      return { key: entry.run.projectId, label: projectName(entry.run.projectId) }
    case 'story':
      return { key: entry.run.storyId, label: storyTitle(entry.run) }
    case 'agent':
      return { key: entry.usage.role, label: ROLE_LABEL[entry.usage.role] }
    case 'model':
      return { key: entry.usage.model, label: entry.usage.model }
    default:
      return { key: 'unknown', label: 'Unknown' }
  }
}

/**
 * Group entries into breakdown rows, largest spend first.
 * @param entries - the entries to group.
 * @param dimension - what to group by.
 * @param pricing - configured rates by model id.
 * @param projectName - resolves a project id to its name.
 * @param storyTitle - resolves a run to its story's title.
 * @returns the rows, ordered by total tokens descending.
 */
export function breakdown(
  entries: readonly UsageEntry[],
  dimension: UsageDimension,
  pricing: Readonly<Record<string, ModelRate>>,
  projectName: (id: string) => string,
  storyTitle: (run: StoryRun) => string,
): readonly UsageRow[] {
  const groups = new Map<string, { label: string; entries: UsageEntry[] }>()
  for (const entry of entries) {
    const { key, label } = groupOf(entry, dimension, projectName, storyTitle)
    const existing = groups.get(key)
    if (existing === undefined) groups.set(key, { label, entries: [entry] })
    else existing.entries.push(entry)
  }
  return [...groups]
    .map(([key, group]) => ({
      key,
      label: group.label,
      calls: group.entries.length,
      ...totalOf(group.entries, pricing),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens)
}

/**
 * Format a token count compactly.
 * @param tokens - the count.
 * @returns the count with a thousands separator, or an abbreviated form past a million.
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`
  return tokens.toLocaleString()
}

/**
 * Format a cost in USD at a precision that does not round small runs to zero.
 * @param usd - the amount.
 * @returns the amount as dollars.
 */
export function formatUsd(usd: number): string {
  if (usd === 0) return '$0.00'
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`
}
