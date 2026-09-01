/**
 * StoryPlanTab: the approach the planning agent committed to after reading the
 * checkout, its numbered steps with the files each touches, and the plan
 * document it wrote.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryPlanTab
 */

import { useState } from 'react'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the plan surface. */
export interface StoryPlanTabProps {
  /** The run whose plan is shown, absent before one is started. */
  run: StoryRun | undefined
}

/** What the tab says while there is no plan yet. */
function waitingText(run: StoryRun | undefined): string {
  if (run === undefined) return 'This story has no run yet.'
  switch (run.phase) {
    case 'provisioning':
      return 'The repository is being cloned into your sandbox.'
    case 'clarifying':
      return 'The agent is waiting on the clarification answers before it plans.'
    case 'failed':
      return 'The run stopped before it produced a plan.'
    default:
      return 'The planning agent is reading the repository.'
  }
}

/**
 * The plan tab.
 * @param props - the run to read the plan from.
 * @returns the approach, the steps, and the plan document.
 */
export function StoryPlanTab({ run }: StoryPlanTabProps) {
  const plan = run?.plan
  const [showDoc, setShowDoc] = useState(false)

  if (plan === undefined) {
    return (
      <div className={css.tabContent}>
        <WorkingStrip run={run} label="Planning against the repository" />
        <p className={css.sectionText}>{waitingText(run)}</p>
      </div>
    )
  }

  return (
    <div className={css.tabContent}>
      <WorkingStrip run={run} />

      <section className={css.plApproach}>
        <p className={css.plApproachLabel}>Approach</p>
        <p className={css.plApproachText}>{plan.summary}</p>
      </section>

      <div className={css.plStepsHead}>
        <h3 className={css.plStepsTitle}>Steps</h3>
        <span className={css.plStepsCount}>
          {`${String(plan.steps.length)} step${plan.steps.length === 1 ? '' : 's'}`}
        </span>
      </div>

      <ol className={css.plSteps}>
        {plan.steps.map((step, index) => (
          <li key={step.id} className={css.plStep}>
            <span className={css.plStepNum}>{index + 1}</span>
            <div className={css.plStepBody}>
              <p className={css.plStepTitle}>{step.title}</p>
              <p className={css.plStepDetail}>{step.detail}</p>
              {step.files.length > 0 && (
                <div className={css.plFiles}>
                  {step.files.map(file => (
                    <span key={file} className={css.plFile}>{file}</span>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>

      <button
        type="button"
        className={css.plDocToggle}
        onClick={() => { setShowDoc(previous => !previous) }}
      >
        {showDoc ? '▾ Plan document' : '▸ Plan document — what the agent wrote, verbatim'}
      </button>
      {showDoc && <pre className={css.plDoc}>{plan.markdown}</pre>}
    </div>
  )
}
