/**
 * StoryWorkspace: Main multi-tab workspace for a development story in Cadence Factory.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryWorkspace
 */

import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  IconAgentPresetOutline16,
  IconBranchOutline16,
  IconBrowseOutline16,
  IconChevronLeftOutline14,
  IconFolderOpen16,
  IconNewChatOutline16,
  IconSearchOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  Project,
  ProjectStory,
  StoryStatus,
  UpdateStoryStatusRequest,
} from '@deepseek-ai/dsh-project-management/client'
import type { UpdateStoryResult } from './slots.ts'
import type { StoryTab } from './page-store.ts'
import { StoryTimelineTab } from './StoryTimelineTab.tsx'
import { StoryChatTab } from './StoryChatTab.tsx'
import { StoryPlanTab } from './StoryPlanTab.tsx'
import { StorySubtasksTab } from './StorySubtasksTab.tsx'
import { StoryTerminalTab } from './StoryTerminalTab.tsx'
import { StoryDiffTab } from './StoryDiffTab.tsx'
import { buildDynamicDiff, buildDynamicPlan, extractStoryCode } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

export interface StoryWorkspaceProps {
  project: Project
  story: ProjectStory
  activeTab: StoryTab
  onSelectTab: (tab: StoryTab) => void
  onBack: () => void
  onUpdateStoryStatus: (request: UpdateStoryStatusRequest) => Promise<UpdateStoryResult>
  onGithubConnectToken?: (token: string) => Promise<RemoteResult<unknown>>
  onGithubCreatePullRequest?: (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => Promise<RemoteResult<{ ok: boolean; prUrl?: string; prNumber?: number; message?: string }>>
}

export function StoryWorkspace({
  project,
  story,
  activeTab,
  onSelectTab,
  onBack,
  onUpdateStoryStatus,
  onGithubConnectToken,
  onGithubCreatePullRequest,
}: StoryWorkspaceProps) {
  const [userRefinements, setUserRefinements] = useState<string>('')

  const effectiveStory = useMemo<ProjectStory>(() => {
    if (!userRefinements) return story
    return {
      ...story,
      description: story.description ? `${story.description} ${userRefinements}` : userRefinements,
    }
  }, [story, userRefinements])

  // Auto-advance lifecycle inside workspace
  useEffect(() => {
    if (story.status === 'done') return

    let timer: ReturnType<typeof setTimeout> | null = null
    if (story.status === 'backlog') {
      timer = setTimeout(() => {
        void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'planning' })
      }, 1200)
    } else if (story.status === 'planning') {
      timer = setTimeout(() => {
        void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'coding' })
      }, 1800)
    } else if (story.status === 'coding') {
      timer = setTimeout(() => {
        void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'testing' })
      }, 2200)
    } else if (story.status === 'testing') {
      timer = setTimeout(() => {
        if (onGithubCreatePullRequest && effectiveStory.repository && effectiveStory.branch) {
          const plan = buildDynamicPlan(effectiveStory)
          const diffs = buildDynamicDiff(effectiveStory, plan)
          const mainFile = diffs[0]
          const fileContent = mainFile ? mainFile.diffLines.map(l => l.content).join('\n') : ''
          const files = mainFile ? [{ path: mainFile.path, content: fileContent }] : []
          void onGithubCreatePullRequest({
            fullName: effectiveStory.repository,
            title: effectiveStory.title,
            branch: effectiveStory.branch,
            baseBranch: effectiveStory.baseBranch || 'main',
            files,
          })
        }
        void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'deploying' })
      }, 2200)
    } else {
      timer = setTimeout(() => {
        void onUpdateStoryStatus({ projectId: project.id, storyId: story.id, status: 'done' })
      }, 1800)
    }

    return () => {
      clearTimeout(timer)
    }
  }, [story, effectiveStory, project.id, onUpdateStoryStatus, onGithubCreatePullRequest])

  const handlePromoteStage = async (nextStatus: StoryStatus) => {
    await onUpdateStoryStatus({
      projectId: project.id,
      storyId: story.id,
      status: nextStatus,
    })
  }

  const tabs: Array<{ key: StoryTab; label: string; icon: typeof IconBranchOutline16 }> = [
    { key: 'timeline', label: 'Timeline', icon: IconBrowseOutline16 },
    { key: 'chat', label: 'Chat', icon: IconNewChatOutline16 },
    { key: 'plan', label: 'Plan', icon: IconAgentPresetOutline16 },
    { key: 'subtasks', label: 'Subtasks', icon: IconAgentPresetOutline16 },
    { key: 'terminal', label: 'Terminal', icon: IconSearchOutline16 },
    { key: 'diff', label: 'Diff', icon: IconBranchOutline16 },
  ]

  const storyCode = extractStoryCode(story.title, story.id)
  const displayTitle = story.title.replace(/^\[ST-\d+\]\s*/i, '')
  const repoName = story.repository ?? project.repositories[0]?.fullName
  const prUrl = repoName ? `https://github.com/${repoName}/pulls` : undefined

  return (
    <div className={css.workspace}>
      <header className={css.header}>
        <div className={css.topRow}>
          <div className={css.topLeft}>
            <button type="button" className={css.backBtn} onClick={onBack}>
              <IconChevronLeftOutline14 size={14} />
              <span>Back to Board</span>
            </button>
            <span className={css.storyIdBadge}>{storyCode}</span>
            <h1 className={css.storyTitle}>{displayTitle}</h1>
          </div>

          <div className={css.topRight}>
            {prUrl && (
              <a
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={css.prLinkBtn}
              >
                <span>GitHub PRs ↗</span>
              </a>
            )}
            <span className={css.stagePill}>{story.status}</span>
          </div>
        </div>

        <div className={css.metaRow}>
          <span className={css.metaBadge}>
            <IconFolderOpen16 size={12} />
            <span>{project.name}</span>
          </span>
          {story.repository && (
            <span className={css.metaBadge}>
              <IconBranchOutline16 size={12} />
              <span>{story.repository}</span>
            </span>
          )}
          {story.branch && (
            <span className={css.metaBadge}>
              <span>{story.baseBranch ? `${story.baseBranch} ➔ ` : ''}{story.branch} ➔ main</span>
            </span>
          )}
        </div>

        <nav className={css.tabBar}>
          {tabs.map((tab) => {
            const Icon = tab.icon
            return (
              <button
                key={tab.key}
                type="button"
                className={clsx(css.tabBtn, activeTab === tab.key && css.tabBtnActive)}
                onClick={() => { onSelectTab(tab.key) }}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </nav>
      </header>

      <main className={css.mainArea}>
        {activeTab === 'timeline' && (
          <StoryTimelineTab
            story={effectiveStory}
            onPromoteStage={(next) => { void handlePromoteStage(next) }}
          />
        )}
        {activeTab === 'chat' && (
          <StoryChatTab
            story={story}
            onSendMessage={msg => setUserRefinements(prev => prev ? `${prev} ${msg}` : msg)}
          />
        )}
        {activeTab === 'plan' && (
          <StoryPlanTab
            story={effectiveStory}
            onApprovePlan={(next) => { void handlePromoteStage(next) }}
          />
        )}
        {activeTab === 'subtasks' && (
          <StorySubtasksTab story={effectiveStory} />
        )}
        {activeTab === 'terminal' && (
          <StoryTerminalTab
            story={effectiveStory}
            {...onGithubConnectToken !== undefined ? { onGithubConnectToken } : {}}
            {...onGithubCreatePullRequest !== undefined ? { onGithubCreatePullRequest } : {}}
          />
        )}
        {activeTab === 'diff' && (
          <StoryDiffTab project={project} story={effectiveStory} />
        )}
      </main>
    </div>
  )
}
