/**
 * UsagePage: what the story pipeline has actually spent, in tokens and USD.
 *
 * Every number here comes from usage a run recorded from its adapter's own
 * reports — nothing is estimated from story counts. A model with no configured
 * rate contributes its tokens and no cost, and the page says so, because a
 * plausible invented figure is worse than an admitted gap.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/UsagePage
 */

import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunView } from './slots.ts'
import {
  breakdown,
  entriesOf,
  formatTokens,
  formatUsd,
  todayOf,
  totalOf,
} from './usage-model.ts'
import type { UsageDimension } from './usage-model.ts'
import css from './UsagePage.module.css'

/** Props of the usage surface. */
export interface UsagePageProps {
  /** Every project, for names and story titles. */
  projects: readonly Project[]
  /** The run listing, carrying recorded usage and the configured rates. */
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
 * The token consumption page.
 * @param props - the projects, the run listing, and the loader.
 * @returns the totals, the filters, and the breakdown.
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

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Token consumption</h1>
          <p className={css.subtitle}>
            Measured from what each run&rsquo;s model calls reported, priced at this
            deployment&rsquo;s configured rates.
          </p>
        </header>

        <div className={css.statsRow}>
          <div className={css.statCard}>
            <span className={css.statLabel}>Today</span>
            <span className={css.statValue}>{formatTokens(today.totalTokens)}</span>
            <span className={css.statHint}>
              {`${formatUsd(today.costUsd)}${today.costIncomplete ? ' + unpriced' : ''}`}
            </span>
          </div>
          <div className={css.statCard}>
            <span className={css.statLabel}>Total</span>
            <span className={css.statValue}>{formatTokens(total.totalTokens)}</span>
            <span className={css.statHint}>
              {`${formatUsd(total.costUsd)}${total.costIncomplete ? ' + unpriced' : ''}`}
            </span>
          </div>
          <div className={css.statCard}>
            <span className={css.statLabel}>Input / output</span>
            <span className={css.statValue}>
              {`${formatTokens(total.inputTokens)} / ${formatTokens(total.outputTokens)}`}
            </span>
            <span className={css.statHint}>
              {total.cacheReadTokens > 0
                ? `${formatTokens(total.cacheReadTokens)} served from cache`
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
                <thead>
                  <tr>
                    <th>{DIMENSIONS.find(entry => entry.id === dimension)?.label.replace('By ', '') ?? ''}</th>
                    <th className={css.num}>Calls</th>
                    <th className={css.num}>Input</th>
                    <th className={css.num}>Output</th>
                    <th className={css.num}>Total</th>
                    <th className={css.num}>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.key}>
                      <td className={css.rowLabel}>{row.label}</td>
                      <td className={css.num}>{row.calls}</td>
                      <td className={css.num}>{formatTokens(row.inputTokens)}</td>
                      <td className={css.num}>{formatTokens(row.outputTokens)}</td>
                      <td className={clsx(css.num, css.strong)}>{formatTokens(row.totalTokens)}</td>
                      <td className={clsx(css.num, css.strong)}>
                        {row.costIncomplete && row.costUsd === 0 ? '—' : formatUsd(row.costUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </section>

        {total.costIncomplete && (
          <p className={css.note}>
            Some calls used a model with no configured rate, so their tokens are counted but their
            cost is not. Add the model to <code>modelPricing</code> to include it.
          </p>
        )}
      </div>
    </div>
  )
}
