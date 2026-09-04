/**
 * StoryRunAgentsSection: the Settings surface routing a story run's four agent
 * phases.
 *
 * One row per phase, each naming a provider, a model, and — the column that
 * earns this screen — what the phase actually resolves to. A phase left on
 * "Use default" still shows the model it will run on, dimmed and labelled as
 * inherited, because in a table of empty cells "inherits the default" and "is
 * not configured" look identical and only one of them means the phase runs.
 *
 * Absence is the rest state, not an error. A deployment that never opens this
 * screen pins nothing, every phase falls through to the routing it already had,
 * and the run behaves exactly as it did before this section existed.
 *
 * Every write goes straight to the settings document; there is no save button
 * and no local draft, so what the table shows is what the next phase will read.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import clsx from 'clsx'
import type { StoryRunAgentPhase } from '@deepseek-ai/dsh-story-run/client'
import { AGENT_PHASES, pinnedRouteOf } from './phases.ts'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ProviderOption } from './catalogue.ts'
import type { CatalogueSnapshot, StoryRunAgentsInjected } from './slots.ts'
import css from './StoryRunAgentsSection.module.css'

/** Composed props of the registered Story run agents settings section. */
export type StoryRunAgentsSectionProps =
  PropsRuntime<'settings.section'>
  & InjectFace<StoryRunAgentsInjected>
  & PropsLocale<'storyRunAgents'>

/** The copy key naming one phase, and the one describing it. */
const PHASE_LABEL = {
  plan: ['phase.plan', 'phase.plan.hint'],
  code: ['phase.code', 'phase.code.hint'],
  review: ['phase.review', 'phase.review.hint'],
  adversarial: ['phase.adversarial', 'phase.adversarial.hint'],
} as const satisfies Record<StoryRunAgentPhase, readonly [string, string]>

/**
 * The Story run agents settings section.
 * @param props - composed slot props (injected face + locale).
 * @returns the rendered section.
 */
export function StoryRunAgentsSection({ routes, onCatalogue, t }: StoryRunAgentsSectionProps) {
  const snapshot = useSyncExternalStore(routes.subscribe, routes.getSnapshot)
  const [catalogue, setCatalogue] = useState<CatalogueSnapshot | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  // The directory is read once per mount. Its own invalidations are pushed to
  // the plugin, which re-renders this component through the routes handle;
  // re-reading on every keystroke would spend a round trip per selection.
  useEffect(() => {
    let live = true
    void onCatalogue()
      .then((next) => { if (live) { setCatalogue(next); setLoadError(null) } })
      .catch((error: unknown) => {
        if (live) setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => { live = false }
  }, [onCatalogue])

  const write = useCallback(async (action: Promise<void>) => {
    try {
      await action
      setSaveError(null)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const providers = catalogue?.providers ?? []
  const fallback = catalogue?.fallback
  const disabled = snapshot.status !== 'ready' || !snapshot.writable

  return (
    <section className={css['section']} aria-label={t('section.title')}>
      <header className={css['header']}>
        <h2 className={css['title']}>{t('section.title')}</h2>
        <p className={css['intro']}>{t('section.intro')}</p>
      </header>

      {snapshot.status === 'loading' && <p className={css['notice']}>{t('status.loading')}</p>}
      {snapshot.status === 'unavailable' && <p className={css['notice']}>{t('status.unavailable')}</p>}
      {snapshot.status === 'ready' && !snapshot.writable
        && <p className={css['notice']}>{t('status.readonly')}</p>}
      {loadError !== null && (
        <p className={css['error']} role="alert">{t('error.load', { message: loadError })}</p>
      )}
      {saveError !== null && (
        <p className={css['error']} role="alert">{t('error.save', { message: saveError })}</p>
      )}

      <div className={css['table']} role="table">
        <div className={clsx(css['row'], css['head'])} role="row">
          <span role="columnheader">{t('column.phase')}</span>
          <span role="columnheader">{t('column.provider')}</span>
          <span role="columnheader">{t('column.model')}</span>
          <span role="columnheader">{t('column.resolved')}</span>
        </div>

        {AGENT_PHASES.map(phase => (
          <PhaseRow
            key={phase}
            phase={phase}
            // Through the domain's own decision, not the raw field: the schema
            // materialises an unpinned phase as an empty object, which would
            // otherwise render as a route pinned to nothing.
            pinned={pinnedRouteOf(snapshot.value, phase)}
            providers={providers}
            fallback={fallback}
            disabled={disabled}
            t={t}
            onPin={(provider, model) => { void write(routes.pin(phase, { provider, model })) }}
            onClear={() => { void write(routes.clear(phase)) }}
          />
        ))}
      </div>
    </section>
  )
}

/** One phase's row: what it is, what it is pinned to, and what it resolves to. */
function PhaseRow(props: {
  phase: StoryRunAgentPhase
  pinned: { provider: string; model: string } | undefined
  providers: readonly ProviderOption[]
  fallback: { provider: string; model: string } | undefined
  disabled: boolean
  t: StoryRunAgentsSectionProps['t']
  onPin: (provider: string, model: string) => void
  onClear: () => void
}) {
  const { phase, pinned, providers, fallback, disabled, t, onPin, onClear } = props
  const [nameKey, hintKey] = PHASE_LABEL[phase]
  const selected = providers.find(entry => entry.provider === pinned?.provider)
  const models = selected?.models ?? []
  const label = t(nameKey)

  // Choosing a provider pins the phase immediately, on that provider's first
  // model. Waiting for a second choice would leave the row in a state the
  // settings document cannot represent — a provider with no model routes
  // nothing — and the model select is right there to change it.
  const chooseProvider = (provider: string): void => {
    if (provider === '') { onClear(); return }
    const entry = providers.find(item => item.provider === provider)
    const first = entry?.models[0]
    if (first === undefined) { onClear(); return }
    onPin(provider, first.id)
  }

  const resolved = pinned ?? fallback
  const inherited = pinned === undefined

  return (
    <div className={css['row']} role="row">
      <span className={css['phase']} role="cell">
        <strong>{label}</strong>
        <span className={css['hint']}>{t(hintKey)}</span>
      </span>

      <span role="cell">
        <select
          className={css['select']}
          aria-label={`${label} ${t('column.provider')}`}
          disabled={disabled}
          value={pinned?.provider ?? ''}
          onChange={(event) => { chooseProvider(event.target.value) }}
        >
          <option value="">{t('provider.default')}</option>
          {providers.map(entry => (
            <option key={entry.provider} value={entry.provider}>{entry.displayName}</option>
          ))}
        </select>
      </span>

      <span role="cell">
        <select
          className={css['select']}
          aria-label={`${label} ${t('column.model')}`}
          disabled={disabled || pinned === undefined || models.length === 0}
          value={pinned?.model ?? ''}
          onChange={pinned === undefined
            ? undefined
            : (event) => { onPin(pinned.provider, event.target.value) }}
        >
          {pinned === undefined && <option value="">{t('model.none')}</option>}
          {pinned !== undefined && models.length === 0 && (
            <option value="">{t('model.empty')}</option>
          )}
          {models.map(model => (
            <option key={model.id} value={model.id}>{model.name}</option>
          ))}
        </select>
        {pinned !== undefined && models.length === 0 && (
          <span className={css['hint']}>{t('model.emptyHint')}</span>
        )}
      </span>

      <span className={css['resolved']} role="cell">
        {resolved === undefined
          ? <span className={css['unresolved']}>{t('resolved.unresolved')}</span>
          : (
            <>
              <span className={clsx(css['value'], inherited && css['inherited'])}>{resolved.model}</span>
              <span className={css['source']}>
                {t(inherited ? 'resolved.inherited' : 'resolved.pinned')}
              </span>
            </>
          )}
      </span>
    </div>
  )
}
