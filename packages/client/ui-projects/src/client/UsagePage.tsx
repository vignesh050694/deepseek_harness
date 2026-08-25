/**
 * UsagePage: Token consumption & project usage analytics in Cadence Factory.
 * Dynamically derived from active projects, repositories, and development stories.
 * @module @deepseek-ai/dsh-client-ui-projects/UsagePage
 */

import type { Project } from '@deepseek-ai/dsh-project-management/client'
import css from './UsagePage.module.css'

export interface UsagePageProps {
  projects: readonly Project[]
}

export function UsagePage({ projects }: UsagePageProps) {
  const totalProjects = projects.length
  const totalStories = projects.reduce((acc, p) => acc + (p.stories ?? []).length, 0)
  const totalRepos = projects.reduce((acc, p) => acc + p.repositories.length, 0)
  const activeStories = projects.reduce(
    (acc, p) => acc + (p.stories ?? []).filter(s => s.status === 'coding' || s.status === 'testing' || s.status === 'deploying').length,
    0,
  )

  // Approximate compute volume from story requirements
  const estTokens = totalStories * 18500 + totalProjects * 32000

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Token Consumption & Project Analytics</h1>
          <p className={css.subtitle}>
            Monitor active project compute consumption, connected repositories, and story workloads.
          </p>
        </header>

        <div className={css.statsRow}>
          <div className={css.statCard}>
            <span className={css.statLabel}>Active Projects</span>
            <span className={css.statValue}>{totalProjects}</span>
            <span className={css.statHint}>{totalRepos} attached repositories</span>
          </div>

          <div className={css.statCard}>
            <span className={css.statLabel}>Total Development Stories</span>
            <span className={css.statValue}>{totalStories}</span>
            <span className={css.statHint}>{activeStories} stories in progress</span>
          </div>

          <div className={css.statCard}>
            <span className={css.statLabel}>Estimated Tokens Used</span>
            <span className={css.statValue}>{estTokens.toLocaleString()}</span>
            <span className={css.statHint}>Across all workspace iterations</span>
          </div>

          <div className={css.statCard}>
            <span className={css.statLabel}>Primary Active Model</span>
            <span className={css.statValue} style={{ fontSize: '20px' }}>DeepSeek V3 / R1</span>
            <span className={css.statHint}>$0.14 / 1M token rate</span>
          </div>
        </div>

        <div className={css.tableSection}>
          <h2 className={css.tableTitle}>Project Compute & Story Distribution</h2>
          {projects.length === 0 ? (
            <p style={{ color: '#8c8d94', fontSize: '13px', padding: '16px 0' }}>
              No projects created yet. Add a project to view metrics.
            </p>
          ) : (
            <table className={css.usageTable}>
              <thead>
                <tr>
                  <th>Project Name</th>
                  <th>Repositories</th>
                  <th>Total Stories</th>
                  <th>In Progress</th>
                  <th>Backlog</th>
                  <th>Last Updated</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => {
                  const stories = p.stories ?? []
                  const inProgress = stories.filter(s => s.status === 'coding' || s.status === 'testing' || s.status === 'deploying').length
                  const backlog = stories.filter(s => s.status === 'backlog' || s.status === 'planning').length

                  return (
                    <tr key={p.id}>
                      <td className={css.modelCell}>{p.name}</td>
                      <td>
                        {p.repositories.length === 0
                          ? <span style={{ color: '#64748b' }}>No repos linked</span>
                          : p.repositories.map(r => r.fullName.split('/')[1] ?? r.fullName).join(', ')}
                      </td>
                      <td>{stories.length}</td>
                      <td>
                        <span style={{ color: inProgress > 0 ? '#38bdf8' : '#8c8d94', fontWeight: inProgress > 0 ? 600 : 400 }}>
                          {inProgress}
                        </span>
                      </td>
                      <td>{backlog}</td>
                      <td style={{ color: '#8c8d94', fontSize: '12px' }}>
                        {new Date(p.updatedAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
