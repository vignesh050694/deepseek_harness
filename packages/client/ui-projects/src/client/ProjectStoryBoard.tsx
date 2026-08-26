/**
 * ProjectStoryBoard component: full Kanban Story Board with Module filtering,
 * advanced 4-way dependency precedence engine (FS, SS Hand-in-Hand, FF, SF),
 * and autonomous execution pipeline.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectStoryBoard
 */

import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutline16, IconChevronLeftOutline14, IconFolderOpen16,
  IconPlusOutline16, IconTrashOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateStoryRequest, DeleteStoryRequest, DependencyType, Project, ProjectStory, StoryStatus,
  UpdateStoryStatusRequest,
} from '@deepseek-ai/dsh-project-management/client'
import type { AddStoryResult, RemoveStoryResult, UpdateStoryResult } from './slots.ts'
import type { ProjectsKey } from './locales.ts'
import { CreateStoryModal } from './CreateStoryModal.tsx'
import {
  buildDynamicDiff,
  buildDynamicPlan,
  extractStoryCode,
} from './story-execution-engine.ts'
import css from './ProjectStoryBoard.module.css'

export interface ProjectStoryBoardProps {
  project: Project
  onBack: () => void
  onSelectStory: (storyId: string) => void
  modalOpen: boolean
  onOpenModal: () => void
  onCloseModal: () => void
  onCreateStory: (request: CreateStoryRequest) => Promise<AddStoryResult>
  onUpdateStoryStatus: (request: UpdateStoryStatusRequest) => Promise<UpdateStoryResult>
  onDeleteStory: (request: DeleteStoryRequest) => Promise<RemoveStoryResult>
  onGithubBranches: (fullName: string) => Promise<RemoteResult<{ branches: readonly string[] }>>
  onGithubCreatePullRequest?: (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => Promise<RemoteResult<{ ok: boolean; prUrl?: string; prNumber?: number; message?: string }>>
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

interface ColumnDef {
  key: StoryStatus
  labelKey: ProjectsKey
  color: string
}

const COLUMNS: ColumnDef[] = [
  { key: 'backlog', labelKey: 'board.col.backlog', color: '#94a3b8' },
  { key: 'planning', labelKey: 'board.col.planning', color: '#60a5fa' },
  { key: 'coding', labelKey: 'board.col.coding', color: '#a78bfa' },
  { key: 'testing', labelKey: 'board.col.testing', color: '#fbbf24' },
  { key: 'deploying', labelKey: 'board.col.deploying', color: '#22d3ee' },
  { key: 'done', labelKey: 'board.col.done', color: '#34d399' },
]

interface DependencyCheckResult {
  blocked: boolean
  label?: string
  badgeText?: string
  badgeColor?: string
  badgeBorder?: string
  prereqTitle?: string
  type: DependencyType
}

export function ProjectStoryBoard({
  project,
  onBack,
  onSelectStory,
  modalOpen,
  onOpenModal,
  onCloseModal,
  onCreateStory,
  onUpdateStoryStatus,
  onDeleteStory,
  onGithubBranches,
  onGithubCreatePullRequest,
  t,
}: ProjectStoryBoardProps) {
  const stories = project.stories ?? []
  const [selectedModuleFilter, setSelectedModuleFilter] = useState<string>('all')

  // Extract list of modules across all stories
  const moduleList = useMemo(() => {
    const set = new Set<string>()
    for (const s of stories) {
      if (s.moduleName) set.add(s.moduleName)
    }
    return Array.from(set)
  }, [stories])

  // Filter stories by selected module
  const filteredStories = useMemo(() => {
    if (selectedModuleFilter === 'all') return stories
    if (selectedModuleFilter === '__none__') return stories.filter(s => !s.moduleName)
    return stories.filter(s => s.moduleName === selectedModuleFilter)
  }, [stories, selectedModuleFilter])

  // Comprehensive 4-way dependency precedence evaluation (FS, SS Hand-in-Hand, FF, SF)
  const checkStoryDependency = (story: ProjectStory): DependencyCheckResult => {
    const type: DependencyType = story.dependencyType ?? 'finish_to_start'
    if (!story.dependsOn || story.dependsOn.length === 0) {
      return { blocked: false, type }
    }

    for (const prereqId of story.dependsOn) {
      const prereq = stories.find(s => s.id === prereqId || s.title.includes(prereqId))
      if (!prereq) continue

      if (type === 'finish_to_start') {
        // Sequential: Cannot start (must stay in backlog) until prereq is completely 'done'
        if (prereq.status !== 'done') {
          return {
            blocked: true,
            type,
            prereqTitle: prereq.title,
            badgeText: '⏳ Sequential (Blocked)',
            badgeColor: 'rgba(234, 179, 8, 0.15)',
            badgeBorder: 'rgba(234, 179, 8, 0.4)',
            label: `Sequential: Waiting for '${prereq.title}' to finish & merge.`,
          }
        }
        return {
          blocked: false,
          type,
          prereqTitle: prereq.title,
          badgeText: '✓ Sequential: Ready',
          badgeColor: 'rgba(52, 211, 153, 0.15)',
          badgeBorder: 'rgba(52, 211, 153, 0.4)',
        }
      }

      if (type === 'start_to_start') {
        // Parallel Start: Cannot start while prereq is in 'backlog'; as soon as prereq starts, both run in parallel!
        if (prereq.status === 'backlog') {
          return {
            blocked: true,
            type,
            prereqTitle: prereq.title,
            badgeText: '⚡ Parallel Start: Waiting',
            badgeColor: 'rgba(96, 165, 250, 0.15)',
            badgeBorder: 'rgba(96, 165, 250, 0.4)',
            label: `Parallel Start: Waiting for '${prereq.title}' to start.`,
          }
        }
        return {
          blocked: false,
          type,
          prereqTitle: prereq.title,
          badgeText: '⚡ Parallel Start (Active)',
          badgeColor: 'rgba(96, 165, 250, 0.2)',
          badgeBorder: 'rgba(96, 165, 250, 0.5)',
        }
      }

      if (type === 'finish_to_finish') {
        // Co-Dependent Merge: Can code and test, but cannot deploy/close to 'done' until prereq is 'done'
        if ((story.status === 'testing' || story.status === 'deploying') && prereq.status !== 'done') {
          return {
            blocked: true,
            type,
            prereqTitle: prereq.title,
            badgeText: '🏁 Co-Dependent Merge: Waiting',
            badgeColor: 'rgba(192, 132, 252, 0.15)',
            badgeBorder: 'rgba(192, 132, 252, 0.4)',
            label: `Co-Dependent Merge: Waiting for '${prereq.title}' to merge before finishing.`,
          }
        }
        return {
          blocked: false,
          type,
          prereqTitle: prereq.title,
          badgeText: '🏁 Co-Dependent Merge (Active)',
          badgeColor: 'rgba(192, 132, 252, 0.15)',
          badgeBorder: 'rgba(192, 132, 252, 0.4)',
        }
      }

      if (type === 'start_to_finish') {
        // Trigger Handoff: Cannot finish until prereq starts
        if ((story.status === 'testing' || story.status === 'deploying') && prereq.status === 'backlog') {
          return {
            blocked: true,
            type,
            prereqTitle: prereq.title,
            badgeText: '🔄 Trigger Handoff: Waiting',
            badgeColor: 'rgba(251, 146, 60, 0.15)',
            badgeBorder: 'rgba(251, 146, 60, 0.4)',
            label: `Trigger Handoff: Waiting for '${prereq.title}' to start before handoff.`,
          }
        }
        return {
          blocked: false,
          type,
          prereqTitle: prereq.title,
          badgeText: '🔄 Trigger Handoff (Active)',
          badgeColor: 'rgba(251, 146, 60, 0.15)',
          badgeBorder: 'rgba(251, 146, 60, 0.4)',
        }
      }
    }

    return { blocked: false, type }
  }

  // Autonomous execution pipeline with 4-way dependency checking
  useEffect(() => {
    const activeStories = stories.filter(s => s.status !== 'done')
    if (activeStories.length === 0) return

    const timers: ReturnType<typeof setTimeout>[] = []
    for (const story of activeStories) {
      const depCheck = checkStoryDependency(story)
      if (depCheck.blocked) {
        // Story waits until its precedence condition is satisfied
        continue
      }

      if (story.status === 'backlog') {
        timers.push(setTimeout(() => {
          void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'planning' })
        }, 1200))
      } else if (story.status === 'planning') {
        timers.push(setTimeout(() => {
          void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'coding' })
        }, 1800))
      } else if (story.status === 'coding') {
        timers.push(setTimeout(() => {
          void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'testing' })
        }, 2200))
      } else if (story.status === 'testing') {
        timers.push(setTimeout(() => {
          if (onGithubCreatePullRequest && story.repository && story.branch) {
            const plan = buildDynamicPlan(story)
            const diffs = buildDynamicDiff(story, plan)
            const mainFile = diffs[0]
            const fileContent = mainFile ? mainFile.diffLines.map(l => l.content).join('\n') : ''
            const files = mainFile ? [{ path: mainFile.path, content: fileContent }] : []
            void onGithubCreatePullRequest({
              fullName: story.repository,
              title: story.title,
              branch: story.branch,
              baseBranch: story.baseBranch || 'main',
              files,
            })
          }
          void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'deploying' })
        }, 2200))
      } else if (story.status === 'deploying') {
        timers.push(setTimeout(() => {
          void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'done' })
        }, 1800))
      }
    }

    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [stories, project.id, onUpdateStoryStatus, onGithubCreatePullRequest])

  const byColumn = useMemo(() => {
    const map: Record<StoryStatus, ProjectStory[]> = {
      backlog: [],
      planning: [],
      coding: [],
      testing: [],
      deploying: [],
      done: [],
    }
    for (const story of filteredStories) {
      const list = map[story.status] as ProjectStory[] | undefined
      if (list !== undefined) {
        list.push(story)
      } else {
        map.backlog.push(story)
      }
    }
    return map
  }, [filteredStories])

  const handleDelete = async (storyId: string) => {
    await onDeleteStory({
      projectId: project.id,
      storyId,
    })
  }

  return (
    <div className={css.board}>
      {/* Header */}
      <header className={css.header}>
        <div className={css.headerLeft}>
          <button type="button" className={css.backBtn} onClick={onBack}>
            <IconChevronLeftOutline14 size={14} />
            <span>{t('board.back')}</span>
          </button>
          <div className={css.titleRow}>
            <IconFolderOpen16 size={20} className={css.projectIcon} />
            <h1 className={css.title}>{project.name}</h1>
          </div>
          <div className={css.metaRow}>
            <span>{stories.length} {stories.length === 1 ? 'Story' : 'Stories'}</span>
            {project.repositories.map(repo => (
              <span key={repo.fullName} className={css.repoBadge} title={repo.fullName}>
                <IconBranchOutline16 size={11} />
                <span>{repo.fullName}</span>
                {repo.defaultBranch && (
                  <span style={{ opacity: 0.6 }}>({repo.defaultBranch})</span>
                )}
              </span>
            ))}
          </div>
        </div>

        <div className={css.headerRight}>
          <button type="button" className={css.addStoryBtn} onClick={onOpenModal}>
            <IconPlusOutline16 size={14} />
            <span>{t('board.addStory')}</span>
          </button>
        </div>
      </header>

      {/* Module Filter Switcher */}
      {moduleList.length > 0 && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 24px',
          background: 'rgba(255, 255, 255, 0.02)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          overflowX: 'auto',
        }}>
          <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}>
            Modules:
          </span>
          <button
            type="button"
            onClick={() => setSelectedModuleFilter('all')}
            style={{
              background: selectedModuleFilter === 'all' ? '#2563eb' : '#1e222e',
              color: selectedModuleFilter === 'all' ? '#ffffff' : '#cbd5e1',
              border: '1px solid ' + (selectedModuleFilter === 'all' ? '#3b82f6' : 'rgba(255, 255, 255, 0.1)'),
              padding: '4px 12px',
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            All Stories ({stories.length})
          </button>
          {moduleList.map((modName) => {
            const count = stories.filter(s => s.moduleName === modName).length
            const isSelected = selectedModuleFilter === modName
            return (
              <button
                key={modName}
                type="button"
                onClick={() => setSelectedModuleFilter(modName)}
                style={{
                  background: isSelected ? '#2563eb' : '#1e222e',
                  color: isSelected ? '#ffffff' : '#cbd5e1',
                  border: '1px solid ' + (isSelected ? '#3b82f6' : 'rgba(255, 255, 255, 0.1)'),
                  padding: '4px 12px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span>📦 {modName}</span>
                <span style={{ opacity: 0.7, fontSize: 11 }}>({count})</span>
              </button>
            )
          })}
        </div>
      )}

      {/* Summary stats bar */}
      <div className={css.statsBar}>
        {COLUMNS.map((col) => {
          const count = byColumn[col.key].length
          return (
            <div key={col.key} className={css.statPill}>
              <span className={css.statDot} style={{ background: col.color }} />
              <span>{t(col.labelKey)}:</span>
              <span className={css.statCount}>{count}</span>
            </div>
          )
        })}
      </div>

      {/* Kanban Board Columns */}
      <div className={css.columnsScroll}>
        <div className={css.columnsGrid}>
          {COLUMNS.map((col) => {
            const colStories = byColumn[col.key]
            return (
              <div key={col.key} className={css.column}>
                <div className={css.colHeader}>
                  <div className={css.colTitleArea}>
                    <span className={css.colDot} style={{ background: col.color }} />
                    <h3 className={css.colTitle}>{t(col.labelKey)}</h3>
                  </div>
                  <span className={css.colBadge}>{colStories.length}</span>
                </div>

                <div className={css.colBody}>
                  {colStories.length === 0 ? (
                    <div className={css.emptyColumn}>{t('board.noStories')}</div>
                  ) : (
                    colStories.map((story) => {
                      const storyCode = extractStoryCode(story.title, story.id)
                      const displayTitle = story.title.replace(/^\[ST-\d+\]\s*/i, '')
                      const depCheck = checkStoryDependency(story)

                      return (
                        <div
                          key={story.id}
                          className={css.storyCard}
                          onClick={() => { onSelectStory(story.id) }}
                          style={{
                            cursor: 'pointer',
                            borderColor: depCheck.blocked ? (depCheck.badgeBorder || 'rgba(234, 179, 8, 0.4)') : undefined,
                          }}
                        >
                          <div className={css.storyTop}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                              <span className={css.storyIdBadge}>{storyCode}</span>
                              <h4 className={css.storyTitle}>{displayTitle}</h4>
                            </div>
                            <span
                              className={clsx(
                                css.priorityPill,
                                story.priority === 'high' && css.priorityHigh,
                                story.priority === 'medium' && css.priorityMedium,
                                story.priority === 'low' && css.priorityLow,
                              )}
                            >
                              {story.priority}
                            </span>
                          </div>

                          {/* Module and Dependency Precedence Badges */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
                            {story.moduleName && (
                              <span style={{
                                background: 'rgba(59, 130, 246, 0.15)',
                                color: '#93c5fd',
                                border: '1px solid rgba(59, 130, 246, 0.3)',
                                borderRadius: 4,
                                padding: '1px 6px',
                                fontSize: 10,
                                fontWeight: 600,
                              }}>
                                📦 {story.moduleName}
                              </span>
                            )}
                            {depCheck.badgeText && (
                              <span style={{
                                background: depCheck.badgeColor || 'rgba(234, 179, 8, 0.15)',
                                color: depCheck.blocked ? '#fde047' : '#86efac',
                                border: `1px solid ${depCheck.badgeBorder || 'rgba(234, 179, 8, 0.3)'}`,
                                borderRadius: 4,
                                padding: '1px 6px',
                                fontSize: 10,
                                fontWeight: 600,
                              }} title={depCheck.label || `Linked with: ${depCheck.prereqTitle ?? ''}`}>
                                {depCheck.badgeText}
                              </span>
                            )}
                          </div>

                          {story.description && (
                            <p className={css.storyDesc}>{story.description}</p>
                          )}

                          {(story.branch || story.repository) && (
                            <div className={css.storyBranchRow}>
                              <IconBranchOutline16 size={11} />
                              <span className={css.storyBranchText}>
                                {story.repository ? `${story.repository} @ ` : ''}
                                {story.branch ? story.branch : 'main'}
                              </span>
                            </div>
                          )}

                          <div className={css.storyFooter} onClick={(e) => { e.stopPropagation() }}>
                            <div className={css.stageIndicator}>
                              <span
                                className={css.stageIndicatorDot}
                                style={{
                                  background: depCheck.blocked
                                    ? (depCheck.type === 'start_to_start' ? '#60a5fa' : '#eab308')
                                    : (COLUMNS.find(c => c.key === story.status)?.color || '#94a3b8'),
                                }}
                              />
                              <span className={css.stageIndicatorText}>
                                {depCheck.blocked
                                  ? (depCheck.type === 'start_to_start' ? 'Hand-in-Hand (Waiting for Start)' : 'Paused (Waiting for Prerequisite)')
                                  : (story.status === 'done' ? 'Completed' : `Executing: ${story.status}`)}
                              </span>
                            </div>

                            <button
                              type="button"
                              className={css.deleteBtn}
                              onClick={() => { void handleDelete(story.id) }}
                              title="Delete Story"
                            >
                              <IconTrashOutline16 size={14} />
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Add Story Modal */}
      <CreateStoryModal
        open={modalOpen}
        project={project}
        onClose={onCloseModal}
        onCreateStory={onCreateStory}
        onGithubBranches={onGithubBranches}
        t={t}
      />
    </div>
  )
}
