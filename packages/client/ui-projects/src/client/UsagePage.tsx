/**
 * UsagePage: what the story pipeline has actually spent, in tokens and USD.
 *
 * Every number here comes from usage a run recorded from its adapter's own
 * reports — nothing is estimated from story counts. The rates come from the
 * provider's own catalogue, so the cost is the real one for the model that
 * ran; a deployment's `modelPricing` entry overrides it where a negotiated
 * price differs. A model neither the catalogue nor the operator prices
 * contributes its tokens and no cost, and says so in its own row, because a
 * plausible invented figure is worse than an admitted gap.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/UsagePage
 */

import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import type { ModelRate, StoryRun } from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunView } from './slots.ts'
import {
  breakdown,
  entriesOf,
  formatRate,
  formatTokens,
  formatUsd,
  rateOf,
  todayOf,
  totalOf,
} from './usage-model.ts'
import type { UsageDimension } from './usage-model.ts'
import css from './UsagePage.module.css'

/** Props of the usage surface. */
export interface UsagePageProps {
  /** Every project, for names and story titles. */
  projects: readonly Project[]
  /** The run listing, carrying recorded usage and the rates it is priced at. */
  runView: StoryRunView
  /** Points the run controller at every project when the page opens. */
  onLoadRuns: () => void
}

/** The dimensions a reader can group by. */
const DIMENSIONS: readonly { id: UsageDimension; label: string }[] = [
  { id: 'project', label: 'By project' },
  { id: 'story', label: 'By story' },
  { id: 'agent', label: 'By agent' },
  { id: 'model', label: 'By model' },
]

/**
 * One row's rate cell: the price the row was actually billed at.
 * @param props.rate - the rate, absent when the row mixes models or has none.
 * @param props.models - the distinct models the row covers.
 * @returns input and output prices per million, or why one cannot be quoted.
 */
function RateCell({ rate, models }: { rate: ModelRate | undefined; models: readonly string[] }) {
  if (rate === undefined) {
    return models.length > 1
      ? <span className={css.rateMixed}>{`${String(models.length)} models`}</span>
      : <span className={css.rateMissing}>unpriced</span>
  }
  return (
    <span className={css.rate}>
      <span className={css.rateIn}>{formatRate(rate.input)}</span>
      <span className={css.rateArrow}>→</span>
      <span className={css.rateOut}>{formatRate(rate.output)}</span>
      {rate.source === 'configured' && <span className={css.rateTag}>set</span>}
    </span>
  )
}

/**
 * The token consumption page.
 * @param props - the projects, the run listing, and the loader.
 * @returns the totals, the filters, and the priced breakdown.
 */
export function UsagePage({ projects, runView, onLoadRuns }: UsagePageProps) {
  const [dimension, setDimension] = useState<UsageDimension>('project')
  const [projectFilter, setProjectFilter] = useState<string>('all')

  useEffect(() => { onLoadRuns() }, [onLoadRuns])

  const projectName = useMemo(() => {
    const names = new Map(projects.map(project => [project.id, project.name]))
    return (id: string): string => names.get(id) ?? 'Deleted project'
  }, [projects])

  const storyTitle = useMemo(() => {
    const titles = new Map(
      projects.flatMap(project => (project.stories ?? []).map(story => [story.id, story.title] as const)),
    )
    return (run: StoryRun): string => titles.get(run.storyId) ?? 'Deleted story'
  }, [projects])

  const all = useMemo(() => entriesOf(runView.all), [runView.all])
  const scoped = useMemo(
    () => projectFilter === 'all' ? all : all.filter(entry => entry.run.projectId === projectFilter),
    [all, projectFilter],
  )

  const total = useMemo(() => totalOf(scoped, runView.pricing), [scoped, runView.pricing])
  const today = useMemo(
    () => totalOf(todayOf(scoped, new Date()), runView.pricing),
    [scoped, runView.pricing],
  )
  const rows = useMemo(
    () => breakdown(scoped, dimension, runView.pricing, projectName, storyTitle),
    [scoped, dimension, runView.pricing, projectName, storyTitle],
  )
  // What the cached share saved, against what the same tokens would have cost
  // at the fresh-input rate. The reason a run's bill is a fraction of its token
  // count, and invisible unless it is stated.
  const cacheSaving = useMemo(() => {
    let saved = 0
    for (const entry of scoped) {
      const rate = runView.pricing[entry.usage.model]
      if (rate?.cacheRead === undefined) continue
      saved += ((entry.usage.cacheReadTokens ?? 0) / 1_000_000) * (rate.input - rate.cacheRead)
    }
    return saved
  }, [scoped, runView.pricing])

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Token consumption</h1>
          <p className={css.subtitle}>
            Measured from what each run&rsquo;s model calls reported, priced at the rates the
            provider publishes for the model that ran.
          </p>
        </header>

        {/* Stated, never implied. Without this the page shows every model as
            unpriced whether nobody prices them or the rates simply could not be
            read — and only one of those means the runs were free. */}
        {runView.pricingError !== undefined && (
          <p className={css.rateNotice}>
            {`Rates could not be read, so no cost is shown: ${runView.pricingError}`}
          </p>
        )}

        <div className={css.statsRow}>
          <div className={css.statCard}>
            <span className={css.statLabel}>Spent today</span>
            <span className={css.statValue}>{formatUsd(today.costUsd)}</span>
            <span className={css.statHint}>
              {`${formatTokens(today.totalTokens)} tokens${today.costIncomplete ? ' · some unpriced' : ''}`}
            </span>
          </div>
          <div className={css.statCard}>
            <span className={css.statLabel}>Spent in total</span>
            <span className={css.statValue}>{formatUsd(total.costUsd)}</span>
            <span className={css.statHint}>
              {`${formatTokens(total.totalTokens)} tokens${total.costIncomplete ? ' · some unpriced' : ''}`}
            </span>
          </div>
          <div className={css.statCard}>
            <span className={css.statLabel}>Input / output</span>
            <span className={css.statValue}>
              {`${formatTokens(total.inputTokens)} / ${formatTokens(total.outputTokens)}`}
            </span>
            <span className={css.statHint}>
              {total.cacheReadTokens > 0
                ? `${formatTokens(total.cacheReadTokens)} from cache`
                + (cacheSaving > 0 ? `, saving ${formatUsd(cacheSaving)}` : '')
                : 'no cached input reported'}
            </span>
          </div>
          <div className={css.statCard}>
            <span className={css.statLabel}>Runs measured</span>
            <span className={css.statValue}>{runView.all.filter(run => run.usage.length > 0).length}</span>
            <span className={css.statHint}>{`${String(scoped.length)} model calls`}</span>
          </div>
        </div>

        <div className={css.filters}>
          <div className={css.filterGroup}>
            {DIMENSIONS.map(entry => (
              <button
                key={entry.id}
                type="button"
                className={clsx(css.filterChip, dimension === entry.id && css.filterChipOn)}
                onClick={() => { setDimension(entry.id) }}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <select
            className={css.filterSelect}
            value={projectFilter}
            onChange={(event) => { setProjectFilter(event.target.value) }}
          >
            <option value="all">All projects</option>
            {projects.map(project => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </div>

        <section className={css.tableSection}>
          {rows.length === 0
            ? (
              <p className={css.empty}>
                No usage recorded yet. A run records what each of its phases spent as that phase
                finishes, so figures appear once a story has run.
              </p>
            )
            : (
              <table className={css.usageTable}>
                <colgroup>
                  <col className={css.colLabel} />
                  <col className={css.colRate} />
                  <col className={css.colNum} />
                  <col className={css.colNum} />
                  <col className={css.colNum} />
                  <col className={css.colNum} />
                  <col className={css.colNum} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">
                      {DIMENSIONS.find(entry => entry.id === dimension)?.label.replace('By ', '') ?? ''}
                    </th>
                    <th scope="col" className={css.rateHead}>
                      Rate <span className={css.headUnit}>in → out / M</span>
                    </th>
                    <th scope="col" className={css.num}>Calls</th>
                    <th scope="col" className={css.num}>Input</th>
                    <th scope="col" className={css.num}>Output</th>
                    <th scope="col" className={css.num}>Tokens</th>
                    <th scope="col" className={css.num}>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.key}>
                      <td className={css.rowLabel}>{row.label}</td>
                      <td className={css.rateCell}>
                        <RateCell rate={rateOf(row.models, runView.pricing)} models={row.models} />
                      </td>
                      <td className={css.num}>{row.calls}</td>
                      <td className={css.num}>{formatTokens(row.inputTokens)}</td>
                      <td className={css.num}>{formatTokens(row.outputTokens)}</td>
                      <td className={css.num}>{formatTokens(row.totalTokens)}</td>
                      <td className={clsx(css.num, css.strong)}>
                        {row.costIncomplete && row.costUsd === 0 ? '—' : formatUsd(row.costUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className={css.rowLabel}>All {rows.length === 1 ? 'row' : `${String(rows.length)} rows`}</td>
                    <td />
                    <td className={css.num}>{scoped.length}</td>
                    <td className={css.num}>{formatTokens(total.inputTokens)}</td>
                    <td className={css.num}>{formatTokens(total.outputTokens)}</td>
                    <td className={css.num}>{formatTokens(total.totalTokens)}</td>
                    <td className={clsx(css.num, css.strong)}>{formatUsd(total.costUsd)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
        </section>
      </div>
    </div>
  )
}
