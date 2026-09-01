/**
 * StoryPlanTab: the plan the planning agent derived from the checked-out
 * repository, and the steps it committed to.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryPlanTab
 */

import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import css from './StoryWorkspace.module.css'

/** Props of the plan surface. */
export interface StoryPlanTabProps {
  /** The run whose plan is shown, absent before one is started. */
  run: StoryRun | undefined
}

/**
 * The plan tab.
 * @param props - the run to read the plan from.
 * @returns the summary, the steps, and the plan document.
 */
export function StoryPlanTab({ run }: StoryPlanTabProps) {
  const plan = run?.plan

  if (plan === undefined) {
    return (
      <div className={css.tabContent}>
        <p className={css.sectionText}>
          {run === undefined
            ? 'This story has no run yet.'
            : run.phase === 'clarifying'
              ? 'The agent is waiting on the clarification answers before it plans.'
              : run.phase === 'failed'
                ? 'The run stopped before it produced a plan.'
                : 'The planning agent is reading the repository.'}
        </p>
      </div>
    )
  }

  return (
    <div className={css.tabContent}>
      <section className={css.planSection}>
        <div className={css.planHeader}>
          <h3 className={css.planTitle}>Approach</h3>
          <p className={css.planSubtitle}>{plan.summary}</p>
        </div>
      </section>

      <section className={css.planSection}>
        <div className={css.planHeader}>
          <h3 className={css.planTitle}>{`Steps (${String(plan.steps.length)})`}</h3>
        </div>
        <ol className={css.stepList}>
          {plan.steps.map(step => (
            <li key={step.id} className={css.stepItem}>
              <span className={css.stepDot} />
              <div>
                <p className={css.stepTitle}>{step.title}</p>
                <p className={css.stepDesc}>{step.detail}</p>
                {step.files.length > 0 && (
                  <div className={css.metaPillGroup}>
                    {step.files.map(file => (
                      <span key={file} className={css.metaPill}>{file}</span>
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className={css.planSection}>
        <div className={css.planHeader}>
          <h3 className={css.planTitle}>Plan document</h3>
          <p className={css.planSubtitle}>Written by the planning agent, kept verbatim.</p>
        </div>
        <pre className={css.planDocument}>{plan.markdown}</pre>
      </section>
    </div>
  )
}
