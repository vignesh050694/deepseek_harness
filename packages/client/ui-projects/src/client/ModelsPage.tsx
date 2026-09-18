/**
 * ModelsPage: which model each phase of a story run is sent to.
 *
 * This replaced a hardcoded catalogue of four models. That page listed prices
 * and context windows for a fixed set of ids nobody could act on: it read
 * nothing, wrote nothing, and named models this deployment may not even have a
 * route for. What an operator actually needs from a Models screen in Cadence
 * Factory is the decision the routing settings already model — plan, code,
 * review and adversarial each want a different kind of model, and until this
 * page existed the only way to say so was to hand-edit the settings document.
 *
 * The editor itself belongs to the story-run agents plugin and arrives through
 * the `settings.section` slot rather than an import: the client bundle admits
 * no cross-plugin value import, so this page declares the slot as a child and
 * renders the one entry it wants. That keeps the routing UI in one place —
 * the same component the Settings panel shows — instead of a second copy here
 * that would drift from the phases the pipeline actually reads.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/ModelsPage
 */

import type { ReactNode } from 'react'
import css from './ModelsPage.module.css'

export interface ModelsPageProps {
  /**
   * Renders one `settings.section` entry by id. Supplied by the page that owns
   * the slot declaration; absent in a composition that mounts no routing
   * plugin, which this page states rather than rendering an empty frame.
   */
  renderRoutingSection?: () => ReactNode
}

/**
 * The model routing view.
 * @param props - the slot renderer for the routing section.
 * @returns the page element tree.
 */
export function ModelsPage({ renderRoutingSection }: ModelsPageProps) {
  const section = renderRoutingSection?.()

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Story Run Models</h1>
          <p className={css.subtitle}>
            Choose the provider and model each phase of a story run is sent to. A phase left
            unpinned uses the deployment&apos;s default selection, so pinning none of them changes
            nothing.
          </p>
        </header>

        {/* Said here rather than in the section: the phases are this page's
            subject, and an operator deciding where to spend a strong model
            needs to know what each one is for before opening a dropdown. */}
        <div className={css.phaseNotes}>
          <div className={css.phaseNote}>
            <span className={css.phaseName}>Plan</span>
            <span className={css.phaseDetail}>
              Reads the story and the repositories, and writes the plan the coding phase builds
              from. Wants breadth over speed; it runs once per run.
            </span>
          </div>
          <div className={css.phaseNote}>
            <span className={css.phaseName}>Code</span>
            <span className={css.phaseDetail}>
              Implements the plan, then fixes what the reviews send back. The longest phase and the
              one that runs most often — instruction-following and a long output budget matter more
              here than reasoning depth.
            </span>
          </div>
          <div className={css.phaseNote}>
            <span className={css.phaseName}>Review</span>
            <span className={css.phaseDetail}>
              Reads the diff for real defects. Runs at the same time as the adversarial review, so
              the slower of the two sets the round&apos;s wall-clock.
            </span>
          </div>
          <div className={css.phaseNote}>
            <span className={css.phaseName}>Adversarial</span>
            <span className={css.phaseDetail}>
              Hunts for the inputs and sequences under which the change fails. The phase that most
              rewards a reasoning model.
            </span>
          </div>
        </div>

        {section === undefined || section === null
          ? (
            <p className={css.subtitle}>
              This deployment composes no story-run routing plugin, so every phase uses the default
              model selection.
            </p>
          )
          : <div className={css.sectionHost}>{section}</div>}
      </div>
    </div>
  )
}
