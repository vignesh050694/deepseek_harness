/**
 * RunsPage: Execution Runs & Task history in Cadence Factory.
 * Derived dynamically from all project development stories.
 * @module @deepseek-ai/dsh-client-ui-projects/RunsPage
 */

import clsx from 'clsx'
import type { Project, StoryStatus } from '@deepseek-ai/dsh-project-management/client'
import css from './RunsPage.module.css'

export interface RunsPageProps {
  projects: readonly Project[]
  onOpenProject?: (projectId: string) => void
}

function formatStatusLabel(status: StoryStatus): string {
  switch (status) {
    case 'deploying': return 'Deploying'
    case 'testing': return 'Testing'
    case 'coding': return 'Coding'
    case 'planning': return 'Planning'
    case 'backlog': default: return 'Backlog / Queued'
  }
}

function statusBadgeClass(status: StoryStatus): string {
  switch (status) {
    case 'deploying': return css.statusSuccess ?? ''
    case 'testing':
    case 'coding': return css.statusRunning ?? ''
    case 'planning':
    case 'backlog': default: return css.statusQueued ?? ''
  }
}

export function RunsPage({ projects, onOpenProject }: RunsPageProps) {
  // Flatten all stories across projects dynamically
  const runs = projects.flatMap(p =>
    (p.stories ?? []).map(s => ({
      id: `run-${s.id.slice(0, 8)}`,
      projectId: p.id,
      projectName: p.name,
      storyTitle: s.title,
      branch: s.branch ?? 'main',
      repository: (s.sources ?? []).map(source => source.repository).join(', ')
        || p.repositories.map(repo => repo.fullName).join(', ')
        || 'Default Workspace',
      status: s.status,
      priority: s.priority,
      createdAt: s.createdAt,
    })),
  ).sort((a, b) => b.createdAt - a.createdAt)

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Runs & Execution History</h1>
          <p className={css.subtitle}>
            Track autonomous agent runs, target branches, execution durations, and build checkpoints.
          </p>
        </header>

        {runs.length === 0 ? (
          <div className={css.tableContainer}>
            <div className={css.emptyState}>
              <p>No active runs found across your projects.</p>
              <p style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                Create stories inside your Projects to trigger development runs.
              </p>
            </div>
          </div>
        ) : (
          <div className={css.tableContainer}>
            <table className={css.runsTable}>
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Project</th>
                  <th>Story / Task</th>
                  <th>Target Branch</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id}>
                    <td className={css.runId}>{run.id}</td>
                    <td style={{ fontWeight: 500 }}>
                      <button
                        type="button"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#3964fe',
                          cursor: 'pointer',
                          padding: 0,
                          textAlign: 'left',
                          font: 'inherit',
                        }}
                        onClick={() => { onOpenProject?.(run.projectId) }}
                      >
                        {run.projectName}
                      </button>
                    </td>
                    <td className={css.storyName}>{run.storyTitle}</td>
                    <td><span className={css.branchTag}>{run.branch}</span></td>
                    <td>
                      <span className={clsx(css.statusBadge, statusBadgeClass(run.status))}>
                        {formatStatusLabel(run.status)}
                      </span>
                    </td>
                    <td style={{ textTransform: 'capitalize', fontSize: '12px' }}>{run.priority}</td>
                    <td style={{ fontSize: '12px', color: '#8c8d94' }}>
                      {new Date(run.createdAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
