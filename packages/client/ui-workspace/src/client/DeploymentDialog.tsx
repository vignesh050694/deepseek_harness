/**
 * The Deployment dialog: the ordered commands that build and start one
 * workspace, and the environment variables those commands need.
 *
 * Every verb answers with the configuration now in force, so the dialog never
 * reconstructs state from what it submitted — one read on open, and each
 * mutation replaces the whole configuration with the host's answer.
 *
 * No value is ever rendered. A stored variable shows that it is stored and
 * which layer supplies it; the value itself exists in the credential store and
 * in the environment of a command, and nowhere this dialog can reach.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconChevronDownOutline14, IconChevronUpOutline14, IconEditOutline16, IconTrashOutline16,
  IconWarningOutline16, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { CopyButton } from './CopyButton.tsx'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type {
  DeploymentActions, DeploymentConfigView, DeploymentStepView, DeploymentVariableView, WorkspaceBrowserProps,
} from './contract/slots.ts'
import type { WorkspaceKey } from './locales.ts'
import css from './DeploymentDialog.module.css'

/** The browser root's locale seat, which reaches this namespace and the shared vocabulary alike. */
type Translate = WorkspaceBrowserProps['t']

/** Which workspace the dialog is open for; `null` is closed. */
export interface DeploymentTarget {
  workspaceId: WorkspaceId
  title: string
}

/** Dictionary key for each step kind. */
const KIND_LABELS = {
  install: 'deploy.kind.install',
  build: 'deploy.kind.build',
  migrate: 'deploy.kind.migrate',
  start: 'deploy.kind.start',
  custom: 'deploy.kind.custom',
} as const satisfies Record<DeploymentStepView['kind'], WorkspaceKey>

/** The step a person gets when they add one. */
const BLANK_STEP: DeploymentStepView = { kind: 'custom', description: '', command: '', workingDirectory: '.' }

/** Message text of a rejected verb; wire strings pass through untranslated by policy. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Render a stored instant as the dialog's short local stamp. */
function stampOf(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

/** Move one entry of a list to a new position, returning a new list. */
function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items]
  const [entry] = next.splice(from, 1)
  next.splice(to, 0, entry as T)
  return next
}

/**
 * One step, either as text or as the three fields that edit it.
 * @param props.step - the step this row shows.
 * @param props.editing - whether the row is in its editing state.
 * @param props.busy - whether a verb is running, which disables every control.
 * @param props.first - whether the step is first in the list (no move up).
 * @param props.last - whether the step is last in the list (no move down).
 * @param props.onChange - report an edited field.
 * @param props.onEdit - enter the editing state.
 * @param props.onDelete - remove the step.
 * @param props.onMove - move the step by one position.
 * @param props.t - the browser root's locale seat.
 * @returns the step row.
 */
function StepRow({ step, editing, busy, first, last, onChange, onEdit, onDelete, onMove, t }: {
  step: DeploymentStepView
  editing: boolean
  busy: boolean
  first: boolean
  last: boolean
  onChange: (next: DeploymentStepView) => void
  onEdit: () => void
  onDelete: () => void
  onMove: (offset: -1 | 1) => void
  t: Translate
}) {
  return (
    <li className={css.step}>
      <div className={css.stepHead}>
        <span className={css.kindBadge}>{t(KIND_LABELS[step.kind])}</span>
        <span className={css.stepDirectory}>{step.workingDirectory}</span>
        <span className={css.stepActions}>
          <button
            type="button"
            className={css.stepAction}
            disabled={busy || first}
            aria-label={t('deploy.moveUp')}
            onClick={() => { onMove(-1) }}
          >
            <IconChevronUpOutline14 />
          </button>
          <button
            type="button"
            className={css.stepAction}
            disabled={busy || last}
            aria-label={t('deploy.moveDown')}
            onClick={() => { onMove(1) }}
          >
            <IconChevronDownOutline14 />
          </button>
          <button
            type="button"
            className={css.stepAction}
            disabled={busy}
            aria-label={t('deploy.edit')}
            onClick={onEdit}
          >
            <IconEditOutline16 />
          </button>
          <button
            type="button"
            className={css.stepAction}
            disabled={busy}
            aria-label={t('deploy.delete')}
            onClick={onDelete}
          >
            <IconTrashOutline16 />
          </button>
        </span>
      </div>
      {editing
        ? (
          <div className={css.stepFields}>
            <label className={css.field}>
              <span className={css.fieldLabel}>{t('deploy.field.description')}</span>
              <input
                className={css.input}
                value={step.description}
                disabled={busy}
                onChange={(event) => { onChange({ ...step, description: event.target.value }) }}
              />
            </label>
            <label className={css.field}>
              <span className={css.fieldLabel}>{t('deploy.field.command')}</span>
              <input
                className={css.input}
                value={step.command}
                disabled={busy}
                onChange={(event) => { onChange({ ...step, command: event.target.value }) }}
              />
            </label>
            <label className={css.field}>
              <span className={css.fieldLabel}>{t('deploy.field.directory')}</span>
              <input
                className={css.input}
                value={step.workingDirectory}
                disabled={busy}
                onChange={(event) => { onChange({ ...step, workingDirectory: event.target.value }) }}
              />
            </label>
          </div>
        )
        : (
          <>
            <div className={css.stepDescription}>{step.description}</div>
            <pre className={css.command}>{step.command}</pre>
            {step.evidence !== undefined && (
              <div className={css.evidence}>{t('deploy.evidence', { file: step.evidence })}</div>
            )}
          </>
        )}
    </li>
  )
}

/**
 * One stored variable: its name, whether a value is stored behind it, and the
 * control that removes it.
 * @param props.variable - the variable this row shows.
 * @param props.busy - whether a verb is running, which disables every control.
 * @param props.onDelete - remove the variable and its value.
 * @param props.t - the browser root's locale seat.
 * @returns the variable row.
 */
function VariableRow({ variable, busy, confirming, onAsk, onCancel, onDelete, t }: {
  variable: DeploymentVariableView
  busy: boolean
  confirming: boolean
  onAsk: () => void
  onCancel: () => void
  onDelete: () => void
  t: Translate
}) {
  return (
    <tr className={css.variableRow}>
      <td className={css.variableKey}>{variable.key}</td>
      <td className={css.variableValue}>
        {confirming
          ? <span className={css.confirmText}>{t('deploy.variable.deleteConfirm', { name: variable.key })}</span>
          : (
            <>
              <span className={css.masked}>{variable.configured ? '••••••••' : t('deploy.value.missing')}</span>
              {variable.source !== undefined && (
                <span className={css.variableSource}>{t('deploy.value.from', { source: variable.source })}</span>
              )}
              {!variable.writable && <span className={css.variableSource}>{t('deploy.value.readOnly')}</span>}
            </>
          )}
      </td>
      <td className={css.variableActions}>
        {confirming
          ? (
            <span className={css.rowConfirm}>
              <Button variant="primary" disabled={busy} onClick={onDelete}>{t('deploy.variable.deleteAccept')}</Button>
              <Button variant="outline" disabled={busy} onClick={onCancel}>{t('cancel')}</Button>
            </span>
          )
          : (
            <button
              type="button"
              className={css.stepAction}
              disabled={busy}
              aria-label={t('deploy.variable.delete')}
              onClick={onAsk}
            >
              <IconTrashOutline16 />
            </button>
          )}
      </td>
    </tr>
  )
}

/**
 * The Deployment dialog for one workspace.
 * @param props.target - the workspace the dialog is open for, or `null` while closed.
 * @param props.actions - the deployment verbs the slot owner injected.
 * @param props.onClose - close the dialog.
 * @param props.t - the browser root's locale seat.
 * @returns the dialog element (the Modal renders nothing while closed).
 */
export function DeploymentDialog({ target, actions, onClose, t }: {
  target: DeploymentTarget | null
  actions: DeploymentActions
  onClose: () => void
  t: Translate
}) {
  const [config, setConfig] = useState<DeploymentConfigView | null>(null)
  const [steps, setSteps] = useState<readonly DeploymentStepView[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  // Which destructive action is awaiting its confirmation. Both are stated in
  // the dialog rather than in a browser prompt, on the same rule the Delete
  // workspace flow follows: a confirmation is part of the surface asking it.
  const [pendingReset, setPendingReset] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [newKey, setNewKey] = useState('')
  const [newValue, setNewValue] = useState('')
  const [overwrite, setOverwrite] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)
  // Supersedes a read still in flight when the dialog reopens on another
  // workspace, so a slow first read cannot overwrite the second one's answer.
  const readRef = useRef(0)
  // The slot rebuilds its inject face on every render, so `actions` is a new
  // object each time; reading it through a ref keeps it out of the effect's
  // dependencies, which would otherwise restart the read on every render.
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  const workspaceId = target?.workspaceId

  /** Adopt one answered configuration as the whole dialog state. */
  const adopt = useCallback((value: DeploymentConfigView) => {
    setConfig(value)
    setSteps(value.steps)
    setEditing(null)
  }, [])

  useEffect(() => {
    if (workspaceId === undefined) return
    const token = readRef.current + 1
    readRef.current = token
    setLoading(true)
    setConfig(null)
    setSteps([])
    setEditing(null)
    setError(null)
    setNotice(null)
    setPreview(false)
    setPendingReset(false)
    setPendingDelete(null)
    setNewKey('')
    setNewValue('')
    actionsRef.current.read(workspaceId)
      .then((value) => {
        if (readRef.current !== token) return
        adopt(value)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (readRef.current !== token) return
        setError(messageOf(cause))
        setLoading(false)
      })
  }, [workspaceId, adopt])

  /**
   * Run one verb: exactly one runs at a time, its answer replaces the whole
   * configuration, and its refusal stays on screen with the current state
   * untouched.
   */
  const run = useCallback((verb: () => Promise<DeploymentConfigView>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    verb()
      .then((value) => {
        adopt(value)
        setBusy(false)
      })
      .catch((cause: unknown) => {
        setError(messageOf(cause))
        setBusy(false)
      })
  }, [adopt])

  // Every verb takes the workspace from the configuration it is acting on
  // rather than from the open target: the controls that call them render only
  // inside a read that answered, so the id is known there and nowhere else has
  // to guard for its absence.
  const onSaveSteps = useCallback((id: WorkspaceId) => {
    run(() => actionsRef.current.saveSteps(id, steps))
  }, [run, steps])

  const onReset = useCallback((id: WorkspaceId) => {
    setPendingReset(false)
    run(() => actionsRef.current.resetSteps(id))
  }, [run])

  const onAddVariable = useCallback((id: WorkspaceId) => {
    const key = newKey.trim()
    setNewKey('')
    setNewValue('')
    run(() => actionsRef.current.setVariable(id, key, newValue))
  }, [newKey, newValue, run])

  const onDeleteVariable = useCallback((id: WorkspaceId, key: string) => {
    setPendingDelete(null)
    run(() => actionsRef.current.deleteVariable(id, key))
  }, [run])

  const onUpload = useCallback((id: WorkspaceId, file: File) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    file.text()
      .then(document => actionsRef.current.importDotenv(id, document, overwrite))
      .then((result) => {
        adopt(result.config)
        const done = t('deploy.import.done', { imported: result.imported.join(', ') })
        setNotice(result.skipped.length === 0
          ? done
          : `${done} ${t('deploy.import.skipped', { skipped: result.skipped.join(', ') })}`)
        setBusy(false)
      })
      .catch((cause: unknown) => {
        setError(messageOf(cause))
        setBusy(false)
      })
  }, [adopt, overwrite, t])

  const dirty = config !== null && JSON.stringify(steps) !== JSON.stringify(config.steps)

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      closeLabel={t('close')}
      className={clsx(css.dialog)}
      title={t('deploy.title', { name: target?.title ?? '' })}
      description={t('deploy.description')}
      footer={<Button variant="outline" onClick={onClose}>{t('close')}</Button>}
    >
      {loading && <div className={css.stamp}>{t('deploy.loading')}</div>}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
      {notice !== null && <div className={css.notice}>{notice}</div>}
      {config !== null && (
        <div className={css.body}>
          <div className={css.stamp}>{t('deploy.stamp', { when: stampOf(config.generatedAt) })}</div>

          <section className={css.section}>
            <div className={css.sectionHead}>
              <h3 className={css.sectionTitle}>{t('deploy.steps')}</h3>
              <span className={css.sourceLine}>
                {config.stepsSource === 'derived' ? t('deploy.source.derived') : t('deploy.source.user')}
              </span>
            </div>
            {config.stale && (
              <div className={css.stale}>
                <IconWarningOutline16 />
                <span>{t('deploy.stale')}</span>
              </div>
            )}
            {steps.length === 0
              ? <div className={css.empty}>{t('deploy.noSteps')}</div>
              : (
                <ol className={css.stepList}>
                  {steps.map((step, index) => (
                    <StepRow
                      key={`${step.kind}:${step.workingDirectory}:${index}`}
                      step={step}
                      editing={editing === index}
                      busy={busy}
                      first={index === 0}
                      last={index === steps.length - 1}
                      onChange={(next) => { setSteps(current => current.map((entry, at) => at === index ? next : entry)) }}
                      onEdit={() => { setEditing(current => current === index ? null : index) }}
                      onDelete={() => {
                        setSteps(current => current.filter((_, at) => at !== index))
                        setEditing(null)
                      }}
                      onMove={(offset) => {
                        setSteps(current => moved(current, index, index + offset))
                        setEditing(null)
                      }}
                      t={t}
                    />
                  ))}
                </ol>
              )}
            <div className={css.rowActions}>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setSteps(current => [...current, BLANK_STEP])
                  setEditing(steps.length)
                }}
              >
                {t('deploy.addStep')}
              </Button>
              <Button
                variant="primary"
                disabled={busy || !dirty}
                onClick={() => { onSaveSteps(config.workspaceId) }}
              >
                {busy ? t('deploy.saving') : t('deploy.save')}
              </Button>
              <Button
                variant="outline"
                disabled={busy || config.stepsSource === 'derived'}
                onClick={() => { setPendingReset(true) }}
              >
                {t('deploy.reset')}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => { setPreview(current => !current) }}>
                {t('deploy.preview')}
              </Button>
            </div>
            {pendingReset && (
              <div className={css.confirm} role="alert">
                <span>{t('deploy.reset.confirm')}</span>
                <Button variant="primary" disabled={busy} onClick={() => { onReset(config.workspaceId) }}>
                  {t('deploy.reset.accept')}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => { setPendingReset(false) }}>
                  {t('cancel')}
                </Button>
              </div>
            )}
            {preview && (
              <div className={css.preview}>
                <h4 className={css.categoryTitle}>{t('deploy.preview.title')}</h4>
                <div className={css.previewWarning}>{t('deploy.preview.warning')}</div>
                <pre className={css.command}>{config.preview}</pre>
                <CopyButton
                  text={config.preview}
                  label={t('deploy.copy')}
                  copiedLabel={t('deploy.copied')}
                  className={css.copyButton}
                />
              </div>
            )}
          </section>

          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('deploy.variables')}</h3>
            {config.variables.length === 0
              ? <div className={css.empty}>{t('deploy.noVariables')}</div>
              : (
                <table className={css.variables}>
                  <thead>
                    <tr>
                      <th>{t('deploy.column.key')}</th>
                      <th>{t('deploy.column.value')}</th>
                      <th>{t('deploy.column.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {config.variables.map(variable => (
                      <VariableRow
                        key={variable.key}
                        variable={variable}
                        busy={busy}
                        confirming={pendingDelete === variable.key}
                        onAsk={() => { setPendingDelete(variable.key) }}
                        onCancel={() => { setPendingDelete(null) }}
                        onDelete={() => { onDeleteVariable(config.workspaceId, variable.key) }}
                        t={t}
                      />
                    ))}
                  </tbody>
                </table>
              )}
            <div className={css.variableForm}>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('deploy.field.key')}</span>
                <input
                  className={css.input}
                  value={newKey}
                  disabled={busy}
                  onChange={(event) => { setNewKey(event.target.value) }}
                />
              </label>
              <label className={css.field}>
                <span className={css.fieldLabel}>{t('deploy.field.value')}</span>
                <input
                  className={css.input}
                  type="password"
                  value={newValue}
                  disabled={busy}
                  onChange={(event) => { setNewValue(event.target.value) }}
                />
              </label>
              <Button
                variant="outline"
                disabled={busy || newKey.trim() === ''}
                onClick={() => { onAddVariable(config.workspaceId) }}
              >
                {t('deploy.addVariable')}
              </Button>
            </div>
            <div className={css.rowActions}>
              <label className={css.overwrite}>
                <input
                  type="checkbox"
                  checked={overwrite}
                  disabled={busy}
                  onChange={(event) => { setOverwrite(event.target.checked) }}
                />
                <span>{t('deploy.import.overwrite')}</span>
              </label>
              <Button variant="outline" disabled={busy} onClick={() => { fileInput.current?.click() }}>
                {t('deploy.uploadEnv')}
              </Button>
              <input
                ref={fileInput}
                className={css.fileInput}
                type="file"
                aria-label={t('deploy.uploadEnv')}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  // The same file picked twice must raise a second change, so
                  // the input is cleared as soon as its file has been read.
                  event.target.value = ''
                  if (file !== undefined) onUpload(config.workspaceId, file)
                }}
              />
            </div>
          </section>
        </div>
      )}
    </Modal>
  )
}
