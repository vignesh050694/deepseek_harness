/**
 * ProjectStoryBoard component: full Kanban Story Board for an opened project
 * with autonomous background execution and stage progression.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectStoryBoard
 */

import { useEffect, useMemo } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutline16, IconChevronLeftOutline14, IconFolderOpen16,
  IconPlusOutline16, IconTrashOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateStoryRequest, DeleteStoryRequest, Project, ProjectStory, StoryStatus,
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

  // Autonomous execution pipeline for newly added stories
  useEffect(() => {
    const activeStories = stories.filter(s => s.status !== 'done')
    if (activeStories.length === 0) return

    const timers: ReturnType<typeof setTimeout>[] = []
    for (const story of activeStories) {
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
          // Trigger GitHub PR creation during deploying phase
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
    for (const story of stories) {
      const list = map[story.status] as ProjectStory[] | undefined
      if (list !== undefined) {
        list.push(story)
      } else {
        map.backlog.push(story)
      }
    }
    return map
  }, [stories])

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
                      return (
                        <div
                          key={story.id}
                          className={css.storyCard}
                          onClick={() => { onSelectStory(story.id) }}
                          style={{ cursor: 'pointer' }}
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
                                  background: COLUMNS.find(c => c.key === story.status)?.color || '#94a3b8',
                                }}
                              />
                              <span className={css.stageIndicatorText}>
                                {story.status === 'done' ? 'Completed' : `Executing: ${story.status}`}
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
