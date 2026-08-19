/**
 * The cadence vocabulary: what each frequency a person can choose means in
 * milliseconds.
 * @module @deepseek-ai/dsh-project-memory-refresh/frequency
 */

/** How often the sweep runs, as a person chooses it in Settings. */
export type Frequency = 'off' | '6h' | '12h' | '24h' | '48h'

const HOUR_MS = 3_600_000

/**
 * Sweep interval per frequency. `off` has none: it is the absence of a
 * schedule, not a very long one, so nothing is armed at all.
 */
export const FREQUENCY_INTERVALS: Readonly<Record<Frequency, number | undefined>> = Object.freeze({
  off: undefined,
  '6h': 6 * HOUR_MS,
  '12h': 12 * HOUR_MS,
  '24h': 24 * HOUR_MS,
  '48h': 48 * HOUR_MS,
})

/**
 * Resolve one frequency to its interval.
 * @param frequency - The chosen cadence.
 * @returns the interval in milliseconds, or `undefined` when no sweep runs.
 */
export function intervalOf(frequency: Frequency): number | undefined {
  return FREQUENCY_INTERVALS[frequency]
}
