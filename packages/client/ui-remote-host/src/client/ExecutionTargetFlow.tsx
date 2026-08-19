/**
 * ExecutionTargetFlow: the occupant of ui-workspace's execution-target holes.
 * It answers, for the workspace being added, whether its agent commands run on
 * the machine hosting the harness or inside a configured remote sandbox.
 *
 * The step renders only where there is a choice to make. With no sandbox
 * configured it answers `local` and shows nothing at all — a dialog whose only
 * option is the default costs a click and offers nothing to choose between —
 * which is what keeps adding a workspace a one-step flow for every deployment
 * that never configures a sandbox. The same is true while the list is still
 * loading: nothing is drawn until there is something to draw.
 *
 * Configuring a sandbox is NOT here. This step picks among the configurations
 * the Settings page owns, so a person who has none is pointed at that page
 * instead of being handed a second form that creates one.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteHost } from '@deepseek-ai/dsh-remote-host/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ExecutionTargetInjected } from './slots.ts'
import css from './ExecutionTargetFlow.module.css'

/** Composed props of the execution-target occupant. */
export type ExecutionTargetFlowProps =
  PropsRuntime<'sidebar.workspaces.executionTarget'>
  & InjectFace<ExecutionTargetInjected>

/** What the step has learned about the configured sandboxes for one open. */
type Listing =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; hosts: readonly RemoteHost[] }

/**
 * The execution-target step.
 * @param props - the owner conversation plus the injected list verb and locale seat.
 * @returns the choice dialog, or null while there is nothing to choose.
 */
export function ExecutionTargetFlow({ open, busy, onChosen, onCancel, onList, t }: ExecutionTargetFlowProps) {
  const [listing, setListing] = useState<Listing>({ phase: 'idle' })
  const [selected, setSelected] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  // `onChosen` settles the owner's flow, so it must never fire from a render
  // pass; the auto-answer below runs as an effect for that reason.
  const chosenRef = useRef(onChosen)
  chosenRef.current = onChosen

  const load = useCallback(async () => {
    setListing({ phase: 'loading' })
    const result = await onList()
    if (!mounted.current) return
    // A list that cannot be read is treated as no sandboxes: the operator gets
    // the local default rather than a blocked add, and the Settings page is
    // where a broken remote-host domain is diagnosed.
    setListing({ phase: 'ready', hosts: result.ok ? result.value.hosts : [] })
  }, [onList])

  useEffect(() => {
    if (!open) {
      setListing({ phase: 'idle' })
      setSelected(null)
      return
    }
    void load()
  }, [open, load])

  useEffect(() => {
    if (!open || listing.phase !== 'ready' || listing.hosts.length > 0) return
    chosenRef.current({ kind: 'local' })
  }, [open, listing])

  // The first configured machine is what "Remote Sandbox" selects by default,
  // and its absence is exactly the "nothing to choose between" case the
  // auto-answer above settled — so one read decides both.
  const hosts = listing.phase === 'ready' ? listing.hosts : []
  const [first] = hosts
  if (!open || first === undefined) return null

  const sandbox = hosts.find(host => host.id === selected)
  const confirm = (): void => {
    chosenRef.current(sandbox === undefined
      ? { kind: 'local' }
      : { kind: 'sandbox', sandboxId: sandbox.id, sandboxName: sandbox.name })
  }

  return (
    <Modal
      open
      onClose={onCancel}
      closeLabel={t('close.button')}
      title={t('executionTarget.title')}
      footer={(
        <>
          <Button variant="outline" className={css.action} onClick={onCancel}>{t('cancel.button')}</Button>
          <Button variant="primary" className={css.action} disabled={busy} onClick={confirm}>
            {t('executionTarget.confirm')}
          </Button>
        </>
      )}
    >
      <fieldset className={css.choices}>
        <legend className={css.legend}>{t('executionTarget.title')}</legend>
        <label className={css.choice}>
          <input
            type="radio"
            name="execution-target"
            checked={selected === null}
            onChange={() => { setSelected(null) }}
          />
          <span className={css.choiceText}>
            <span className={css.choiceName}>{t('executionTarget.local')}</span>
            <span className={css.choiceHint}>{t('executionTarget.local.hint')}</span>
          </span>
        </label>
        <label className={css.choice}>
          <input
            type="radio"
            name="execution-target"
            checked={selected !== null}
            onChange={() => { setSelected(first.id) }}
          />
          <span className={css.choiceText}>
            <span className={css.choiceName}>{t('executionTarget.sandbox')}</span>
            <span className={css.choiceHint}>{t('executionTarget.sandbox.hint')}</span>
          </span>
        </label>
      </fieldset>
      {selected !== null && (
        <div className={css.field}>
          <label className={css.label} htmlFor="execution-target-sandbox">{t('executionTarget.select')}</label>
          <select
            id="execution-target-sandbox"
            className={css.select}
            value={selected}
            onChange={(e) => { setSelected(e.target.value) }}
          >
            {hosts.map(host => (
              <option key={host.id} value={host.id}>{host.name}</option>
            ))}
          </select>
        </div>
      )}
    </Modal>
  )
}
