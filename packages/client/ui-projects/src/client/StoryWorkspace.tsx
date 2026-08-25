/**
 * StoryWorkspace: Main multi-tab workspace for a development story in Cadence Factory.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryWorkspace
 */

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
import { StoryTerminalTab } from './StoryTerminalTab.tsx'
import { StoryDiffTab } from './StoryDiffTab.tsx'
import { extractStoryCode } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

export interface StoryWorkspaceProps {
  project: Project
  story: ProjectStory
  activeTab: StoryTab
  onSelectTab: (tab: StoryTab) => void
  onBack: () => void
  onUpdateStoryStatus: (request: UpdateStoryStatusRequest) => Promise<UpdateStoryResult>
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
  onGithubCreatePullRequest,
}: StoryWorkspaceProps) {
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
            story={story}
            onPromoteStage={(next) => { void handlePromoteStage(next) }}
          />
        )}
        {activeTab === 'chat' && (
          <StoryChatTab story={story} />
        )}
        {activeTab === 'plan' && (
          <StoryPlanTab
            story={story}
            onApprovePlan={(next) => { void handlePromoteStage(next) }}
          />
        )}
        {activeTab === 'terminal' && (
          <StoryTerminalTab
            story={story}
            {...onGithubCreatePullRequest !== undefined ? { onGithubCreatePullRequest } : {}}
          />
        )}
        {activeTab === 'diff' && (
          <StoryDiffTab project={project} story={story} />
        )}
      </main>
    </div>
  )
}
