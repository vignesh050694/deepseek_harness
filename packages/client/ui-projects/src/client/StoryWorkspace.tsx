/**
 * StoryWorkspace: the multi-tab view of one story's run.
 *
 * It renders the run and nothing else. The pipeline that advances a run lives
 * on the host, so this surface has no lifecycle of its own — no timers, no
 * synthesized phases — and the two verbs it offers are the two decisions a
 * person owns: start a run, and stop one.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryWorkspace
 */

import { useState } from 'react'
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
import type { Project, ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import type { StoryAnswer, StoryRun, StoryRunPhase } from '@deepseek-ai/dsh-story-run/client'
import { isAwaitingAnswers } from './story-run-controller.ts'
import type { StoryRunActionResult } from './slots.ts'
import type { StoryTab } from './page-store.ts'
import { StoryTimelineTab } from './StoryTimelineTab.tsx'
import { StoryClarifyTab } from './StoryClarifyTab.tsx'
import { StoryPlanTab } from './StoryPlanTab.tsx'
import { StoryReviewsTab } from './StoryReviewsTab.tsx'
import { StoryTerminalTab } from './StoryTerminalTab.tsx'
import { StoryDiffTab } from './StoryDiffTab.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the story workspace. */
export interface StoryWorkspaceProps {
  /** The project the story belongs to. */
  project: Project
  /** The story being worked. */
  story: ProjectStory
  /** The newest run of this story, absent when none was ever started. */
  run: StoryRun | undefined
  /** The open tab. */
  activeTab: StoryTab
  /** Selects a tab. */
  onSelectTab: (tab: StoryTab) => void
  /** Returns to the board. */
  onBack: () => void
  /** Starts a run for this story. */
  onStartRun: () => Promise<StoryRunActionResult>
  /** Stops the running run. */
  onCancelRun: (runId: string) => Promise<StoryRunActionResult>
  /** Submits the answers to the open clarification round. */
  onAnswer: (round: number, answers: readonly StoryAnswer[]) => Promise<StoryRunActionResult>
}

/** What each phase is called in the header pill. */
const PHASE_LABELS: Readonly<Record<StoryRunPhase, string>> = {
  provisioning: 'cloning',
  // `clarifying` covers both deciding what to ask and waiting for the answer;
  // `pillFor` splits them, because only one of the two is the operator's move.
  clarifying: 'clarifying',
  planning: 'planning',
  coding: 'coding',
  reviewing: 'reviewing',
  publishing: 'opening PR',
  done: 'done',
  failed: 'stopped',
}

/** The header pill, which names the operator's move when there is one. */
function pillFor(run: StoryRun): string {
  return isAwaitingAnswers(run) ? 'awaiting answers' : PHASE_LABELS[run.phase]
}

/** The opening of a requirement, for the collapsed header line. */
function peekOf(description: string): string {
  const [first = ''] = description.split('\n')
  return first.length > 120 ? `${first.slice(0, 120)}…` : first
}

/**
 * What the requester actually asked for, verbatim.
 *
 * Kept in the header rather than on one tab because it is the thing every
 * other tab is judged against: a plan, a diff, and a review each only mean
 * something beside the requirement they came from. It is the one text on this
 * page a person wrote themselves, and until now it was the one text the page
 * never showed back.
 *
 * Collapsible and height-bounded, so a specification pasted in full scrolls
 * inside its own panel instead of pushing the run off the screen.
 * @param props.story - the story whose description is shown.
 * @returns the panel, which states an absent description rather than hiding.
 */
function StoryRequirement({ story }: { story: ProjectStory }) {
  const [open, setOpen] = useState(true)
  const description = story.description?.trim() ?? ''

  return (
    <section className={css.reqPanel}>
      <button
        type="button"
        className={css.reqHead}
        aria-expanded={open}
        onClick={() => { setOpen(current => !current) }}
      >
        <span className={css.reqChevron}>{open ? '▾' : '▸'}</span>
        <span className={css.reqLabel}>Requirement</span>
        {!open && (
          <span className={css.reqPeek}>
            {description.length === 0 ? 'none given' : peekOf(description)}
          </span>
        )}
      </button>
      {open && (description.length === 0
        ? (
          <p className={css.reqEmpty}>
            This story carries no description, so every phase worked from its title alone.
          </p>
        )
        : <p className={css.reqText}>{description}</p>)}
    </section>
  )
}

/**
 * The story workspace.
 * @param props - the story, its run, and the verbs a person owns.
 * @returns the header, the tab bar, and the active tab.
 */
export function StoryWorkspace({
  project,
  story,
  run,
  activeTab,
  onSelectTab,
  onBack,
  onStartRun,
  onCancelRun,
  onAnswer,
}: StoryWorkspaceProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const act = async (operation: () => Promise<StoryRunActionResult>): Promise<void> => {
    setBusy(true)
    setError(undefined)
    const result = await operation()
    setBusy(false)
    if (!result.ok) setError(result.error.message)
  }

  const tabs: { key: StoryTab; label: string; icon: typeof IconBranchOutline16 }[] = [
    { key: 'timeline', label: 'Timeline', icon: IconBrowseOutline16 },
    { key: 'clarify', label: 'Clarify', icon: IconNewChatOutline16 },
    { key: 'plan', label: 'Plan', icon: IconAgentPresetOutline16 },
    { key: 'reviews', label: 'Reviews', icon: IconAgentPresetOutline16 },
    { key: 'terminal', label: 'Terminal', icon: IconSearchOutline16 },
    { key: 'diff', label: 'Diff', icon: IconBranchOutline16 },
  ]

  const running = run !== undefined && run.phase !== 'done' && run.phase !== 'failed'
  const openRound = run?.clarifications.find(round => round.answers === undefined)

  return (
    <div className={css.workspace}>
      <header className={css.header}>
        <div className={css.topRow}>
          <div className={css.topLeft}>
            <button type="button" className={css.backBtn} onClick={onBack}>
              <IconChevronLeftOutline14 size={14} />
              <span>Back to Board</span>
            </button>
            <h1 className={css.storyTitle}>{story.title}</h1>
          </div>

          <div className={css.topRight}>
            <div className={css.runActions}>
              {run === undefined || !running
                ? (
                  <button
                    type="button"
                    className={css.approvedBtn}
                    disabled={busy}
                    onClick={() => { void act(onStartRun) }}
                  >
                    {busy ? 'Starting…' : run === undefined ? 'Start run' : 'Run again'}
                  </button>
                )
                : (
                  <button
                    type="button"
                    className={css.actionBtn}
                    disabled={busy}
                    onClick={() => { void act(async () => await onCancelRun(run.id)) }}
                  >
                    {busy ? 'Stopping…' : 'Stop run'}
                  </button>
                )}
            </div>
            <span className={css.stagePill}>
              {run === undefined ? 'not started' : pillFor(run)}
            </span>
          </div>
        </div>

        <div className={css.metaRow}>
          <span className={css.metaBadge}>
            <IconFolderOpen16 size={12} />
            <span>{project.name}</span>
          </span>
          {story.repository !== undefined && (
            <span className={css.metaBadge}>
              <IconBranchOutline16 size={12} />
              <span>{story.repository}</span>
            </span>
          )}
          {run?.sandbox !== undefined && run.sandbox.workBranch.length > 0 && (
            <span className={css.metaBadge}>
              <span>{`${run.sandbox.baseBranch} → ${run.sandbox.workBranch}`}</span>
            </span>
          )}
          {openRound !== undefined && (
            <span className={css.metaBadge}>
              <span>{`${String(openRound.questions.length)} question(s) waiting`}</span>
            </span>
          )}
        </div>

        <StoryRequirement story={story} />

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
        {error !== undefined && <p className={clsx(css.runNotice, css.runFailure)}>{error}</p>}

        {activeTab === 'timeline' && <StoryTimelineTab run={run} />}
        {activeTab === 'clarify' && <StoryClarifyTab run={run} onAnswer={onAnswer} />}
        {activeTab === 'plan' && <StoryPlanTab run={run} />}
        {activeTab === 'reviews' && <StoryReviewsTab run={run} />}
        {activeTab === 'terminal' && <StoryTerminalTab run={run} />}
        {activeTab === 'diff' && <StoryDiffTab run={run} />}
      </main>
    </div>
  )
}
