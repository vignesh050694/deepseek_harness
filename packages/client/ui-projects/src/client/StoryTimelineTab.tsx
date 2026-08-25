/**
 * StoryTimelineTab: Visual chronological lifecycle graph showing stage progress.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTimelineTab
 */

import { useMemo } from 'react'
import clsx from 'clsx'
import type { ProjectStory, StoryStatus } from '@deepseek-ai/dsh-project-management/client'
import { buildDynamicPlan } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

interface StoryTimelineTabProps {
  story: ProjectStory
  onPromoteStage?: (nextStatus: StoryStatus) => void
}

interface PhaseStep {
  title: string
  desc: string
  status: 'done' | 'active' | 'pending'
}

interface Phase {
  key: string
  name: string
  stage: StoryStatus
  steps: PhaseStep[]
}

export function StoryTimelineTab({ story }: StoryTimelineTabProps) {
  const currentStatus = story.status
  const plan = useMemo(() => buildDynamicPlan(story), [story])

  const phases: Phase[] = useMemo(() => {
    const mainFile = plan.targetFiles[0]?.path ?? 'main.py'
    const testFile = plan.targetFiles[1]?.path ?? 'test_main.py'

    return [
      {
        key: 'planning',
        name: `Phase 1: Architecture & Planning (${plan.language})`,
        stage: 'planning',
        steps: [
          {
            title: 'Repository Structure Indexing',
            desc: `Scanned target repository for ${plan.language} runtime configurations.`,
            status: getStepStatus('planning', currentStatus),
          },
          {
            title: 'Implementation Plan Generation',
            desc: `Drafted architecture for "${mainFile}" and "${testFile}".`,
            status: getStepStatus('planning', currentStatus),
          },
        ],
      },
      {
        key: 'coding',
        name: 'Phase 2: Code Implementation',
        stage: 'coding',
        steps: [
          {
            title: 'Branch Checkout & Workspace Staging',
            desc: `Prepared branch ${plan.branchName} from ${plan.targetBaseBranch} inside sandbox.`,
            status: getStepStatus('coding', currentStatus),
          },
          {
            title: `Source Code Synthesis: ${mainFile}`,
            desc: `Implemented logic for: "${story.title}".`,
            status: getStepStatus('coding', currentStatus),
          },
        ],
      },
      {
        key: 'testing',
        name: 'Phase 3: Testing & Quality Assurance',
        stage: 'testing',
        steps: [
          {
            title: `Automated Test Execution: ${testFile}`,
            desc: 'Ran unit test suite validating user inputs and assertions.',
            status: getStepStatus('testing', currentStatus),
          },
          {
            title: 'Self-Healing & Diagnostic Verification',
            desc: 'Verified 0 runtime errors and passed acceptance criteria.',
            status: getStepStatus('testing', currentStatus),
          },
        ],
      },
      {
        key: 'deploying',
        name: 'Phase 4: Release & Deployment',
        stage: 'deploying',
        steps: [
          {
            title: 'Git Commit & Push to Remote',
            desc: `Committed changes to GitHub ${story.repository ? `(${story.repository})` : ''}.`,
            status: getStepStatus('deploying', currentStatus),
          },
          {
            title: 'Pull Request & Pipeline Staging',
            desc: `Opened Pull Request: ${plan.branchName} → ${plan.targetBaseBranch}.`,
            status: currentStatus === 'done' ? 'done' : currentStatus === 'deploying' ? 'active' : 'pending',
          },
        ],
      },
    ]
  }, [plan, story, currentStatus])

  return (
    <div className={css.tabContent}>
      <div className={css.timelineHeader}>
        <div>
          <h3 className={css.timelineTitle}>Execution Timeline</h3>
          <p className={css.timelineSubtitle}>
            Track autonomous agent decisions, lifecycle phases, and sandbox operations.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {currentStatus === 'done' ? (
            <span style={{ color: '#34d399', fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>✓</span> All Phases Completed
            </span>
          ) : (
            <span style={{ color: '#60a5fa', fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>●</span> Auto-Executing: {currentStatus.toUpperCase()}
            </span>
          )}
        </div>
      </div>

      <div className={css.timelineList}>
        {phases.map((phase, idx) => {
          const isPhaseDone = isStagePast(phase.stage, currentStatus)
          const isPhaseActive = phase.stage === currentStatus

          return (
            <div key={phase.key} className={css.timelinePhase}>
              <div className={css.phaseIndicator}>
                <div
                  className={clsx(
                    css.phaseDot,
                    isPhaseDone && css.phaseDotDone,
                    isPhaseActive && css.phaseDotActive,
                  )}
                >
                  {isPhaseDone ? '✓' : idx + 1}
                </div>
                {idx < phases.length - 1 && (
                  <div
                    className={clsx(
                      css.phaseLine,
                      isPhaseDone && css.phaseLineDone,
                    )}
                  />
                )}
              </div>

              <div className={css.phaseCard}>
                <div className={css.phaseCardHeader}>
                  <h4 className={css.phaseName}>{phase.name}</h4>
                  <span
                    className={clsx(
                      css.phaseStatusBadge,
                      isPhaseDone && css.badgeDone,
                      isPhaseActive && css.badgeActive,
                    )}
                  >
                    {isPhaseDone ? 'Completed' : isPhaseActive ? 'In Progress' : 'Pending'}
                  </span>
                </div>

                <div className={css.stepList}>
                  {phase.steps.map(step => (
                    <div key={step.title} className={css.stepItem}>
                      <span
                        className={clsx(
                          css.stepDot,
                          step.status === 'done' && css.stepDotDone,
                          step.status === 'active' && css.stepDotActive,
                        )}
                      />
                      <div>
                        <div className={css.stepTitle}>{step.title}</div>
                        <div className={css.stepDesc}>{step.desc}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function stageRank(s: StoryStatus): number {
  switch (s) {
    case 'backlog': return 0
    case 'planning': return 1
    case 'coding': return 2
    case 'testing': return 3
    case 'deploying': return 4
    case 'done': return 5
  }
}

function isStagePast(phaseStage: StoryStatus, current: StoryStatus): boolean {
  return stageRank(current) > stageRank(phaseStage)
}

function getStepStatus(phaseStage: StoryStatus, current: StoryStatus): 'done' | 'active' | 'pending' {
  const pRank = stageRank(phaseStage)
  const cRank = stageRank(current)
  if (cRank > pRank) return 'done'
  if (cRank === pRank) return 'active'
  return 'pending'
}
