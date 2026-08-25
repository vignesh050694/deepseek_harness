/**
 * SandboxSettingsSection: the Settings surface for remote sandbox machines. It
 * lists the stored configurations, adds one through a form, and deletes one.
 *
 * The form's rule is that **Save is earned, not offered**: the button stays
 * disabled until a connection test with the values currently in the fields has
 * passed, and editing any field that the test covered withdraws that result. A
 * person therefore cannot store a configuration whose credentials were never
 * accepted by the machine they name. The host enforces the same rule on
 * `create`, so this is the affordance for it rather than the enforcement of it.
 *
 * A refusal is rendered where it was produced — beside the fields that caused
 * it — with the reason the host reported. Nothing here ever holds a credential
 * after the form closes: the draft state is dropped with the form.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { RemoteHost, RemoteHostSecret } from '@deepseek-ai/dsh-remote-host/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { RemoteHostSettingsInjected } from './slots.ts'
import css from './SandboxSettingsSection.module.css'

/** Composed props of the registered Sandbox Environments settings section. */
export type SandboxSettingsSectionProps =
  PropsRuntime<'settings.section'>
  & InjectFace<RemoteHostSettingsInjected>
  & PropsLocale<'remoteHost'>

/** The default SSH port, offered as the port field's initial value. */
const DEFAULT_PORT = '22'

/** Every field of the add form, as typed. */
interface Draft {
  name: string
  host: string
  port: string
  username: string
  authKind: RemoteHostSecret['kind']
  password: string
  privateKey: string
  passphrase: string
  workdir: string
}

const EMPTY_DRAFT: Draft = {
  name: '',
  host: '',
  port: DEFAULT_PORT,
  username: '',
  authKind: 'password',
  password: '',
  privateKey: '',
  passphrase: '',
  workdir: '',
}

/**
 * The subset of a draft a connection test covers. Editing any of it withdraws
 * a passing result; the display name and nothing else may change afterwards,
 * because nothing about it can make the machine unreachable.
 */
function connectionFingerprint(draft: Draft): string {
  return JSON.stringify([
    draft.host, draft.port, draft.username, draft.authKind,
    draft.password, draft.privateKey, draft.passphrase, draft.workdir,
  ])
}

/** Whether every field a connection needs carries a value. */
function draftIsComplete(draft: Draft): boolean {
  if (draft.host.trim() === '' || draft.username.trim() === '' || draft.port.trim() === '') return false
  return draft.authKind === 'password' ? draft.password !== '' : draft.privateKey.trim() !== ''
}

/** Project the typed fields onto the domain's credential vocabulary. */
function secretOf(draft: Draft): RemoteHostSecret {
  if (draft.authKind === 'password') return { kind: 'password', password: draft.password }
  return {
    kind: 'privateKey',
    privateKey: draft.privateKey,
    ...draft.passphrase === '' ? {} : { passphrase: draft.passphrase },
  }
}

/** The endpoint fields shared by the test request and the create request. */
function endpointOf(draft: Draft): { host: string; port: number; username: string; workdir?: string } {
  return {
    host: draft.host.trim(),
    port: Number(draft.port),
    username: draft.username.trim(),
    ...draft.workdir.trim() === '' ? {} : { workdir: draft.workdir.trim() },
  }
}

/**
 * The registered `settings.section` entry for sandbox environments.
 * @param props - composed slot props (injected face + locale).
 * @returns the settings card element.
 */
export function SandboxSettingsSection({ onList, onCreate, onDelete, onTest, t }: SandboxSettingsSectionProps) {
  const [hosts, setHosts] = useState<readonly RemoteHost[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null)
  const [testBanner, setTestBanner] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'test' | 'save' | 'remove' | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const refresh = useCallback(async () => {
    const result = await onList()
    if (!mounted.current) return
    if (!result.ok) {
      setError(result.error.message)
      setHosts([])
      return
    }
    setError(null)
    setHosts(result.value.hosts)
  }, [onList])

  useEffect(() => { void refresh() }, [refresh])

  /**
   * Edit one field of the open form, withdrawing a passing test whenever the
   * connection changes. The form supplies the draft it is rendering rather
   * than reading it back, so there is no state in which this is called with
   * no form open.
   */
  const edit = (current: Draft, patch: Partial<Draft>): void => {
    const next = { ...current, ...patch }
    if (connectionFingerprint(next) !== connectionFingerprint(current)) {
      setTestedFingerprint(null)
      setTestBanner(null)
      setFormError(null)
    }
    setDraft(next)
  }

  const closeForm = (): void => {
    setDraft(null)
    setTestedFingerprint(null)
    setTestBanner(null)
    setFormError(null)
  }

  const handleTest = useCallback(async (current: Draft) => {
    setBusy('test')
    setFormError(null)
    setTestBanner(null)
    const result = await onTest({ kind: 'draft', draft: { ...endpointOf(current), secret: secretOf(current) } })
    if (!mounted.current) return
    setBusy(null)
    if (!result.ok) {
      setFormError(t('test.failure', { message: result.error.message }))
      return
    }
    if (!result.value.ok) {
      setFormError(t('test.failure', { message: result.value.error ?? '' }))
      return
    }
    setTestedFingerprint(connectionFingerprint(current))
    const banner = result.value.banner ?? ''
    setTestBanner(banner === '' ? t('test.success') : t('test.successDetail', { banner }))
  }, [onTest, t])

  const handleSave = useCallback(async (current: Draft) => {
    setBusy('save')
    setFormError(null)
    const result = await onCreate({ name: current.name, ...endpointOf(current), secret: secretOf(current) })
    if (!mounted.current) return
    setBusy(null)
    if (!result.ok) {
      setFormError(t('test.failure', { message: result.error.message }))
      return
    }
    closeForm()
    await refresh()
  }, [onCreate, refresh, t])

  const handleRemove = useCallback(async (id: RemoteHost['id']) => {
    setBusy('remove')
    const result = await onDelete({ id })
    if (!mounted.current) return
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    await refresh()
  }, [onDelete, refresh])

  const saveReady = draft !== null && draft.name.trim() !== ''
    && testedFingerprint === connectionFingerprint(draft)

  return (
    <section className={css.section} aria-label={t('nav.label')}>
      <h2 className={css.heading}>{t('nav.label')}</h2>
      {hosts === null ? (
        <p className={css.notice}>{t('loading')}</p>
      ) : hosts.length === 0 ? (
        <p className={css.notice}>{t('list.empty')}</p>
      ) : (
        <ul className={css.list} aria-label={t('list.title')}>
          {hosts.map(host => (
            <li key={host.id} className={css.row}>
              <span className={css.rowText}>
                <span className={css.rowName}>{host.name}</span>
                <span className={css.rowEndpoint}>
                  {t('list.endpoint', { username: host.username, host: host.host, port: String(host.port) })}
                </span>
                <span className={css.rowState}>
                  {host.verifiedAt === undefined ? t('list.unverified') : t('list.verified')}
                </span>
              </span>
              <button
                type="button"
                className={css.removeButton}
                disabled={busy !== null}
                onClick={() => { void handleRemove(host.id) }}
              >
                {busy === 'remove' ? t('remove.running') : t('remove.button')}
              </button>
            </li>
          ))}
        </ul>
      )}

      {draft === null ? (
        <div className={css.actions}>
          <button
            type="button"
            className={clsx(css.button, css.primary)}
            onClick={() => { setDraft(EMPTY_DRAFT) }}
          >
            {t('add.button')}
          </button>
        </div>
      ) : (
        <div className={css.form}>
          <h3 className={css.heading}>{t('form.title')}</h3>
          <Field id="sandbox-name" label={t('field.name')}>
            <input
              id="sandbox-name"
              className={css.input}
              value={draft.name}
              placeholder={t('field.name.placeholder')}
              onChange={(e) => { edit(draft, { name: e.target.value }) }}
            />
          </Field>
          <Field id="sandbox-host" label={t('field.host')}>
            <input
              id="sandbox-host"
              className={css.input}
              value={draft.host}
              onChange={(e) => { edit(draft, { host: e.target.value }) }}
            />
          </Field>
          <Field id="sandbox-port" label={t('field.port')}>
            <input
              id="sandbox-port"
              className={css.input}
              inputMode="numeric"
              value={draft.port}
              onChange={(e) => { edit(draft, { port: e.target.value }) }}
            />
          </Field>
          <Field id="sandbox-username" label={t('field.username')}>
            <input
              id="sandbox-username"
              className={css.input}
              autoComplete="off"
              value={draft.username}
              onChange={(e) => { edit(draft, { username: e.target.value }) }}
            />
          </Field>
          <fieldset className={css.fieldset}>
            <legend className={css.legend}>{t('field.auth')}</legend>
            <label className={css.choice}>
              <input
                type="radio"
                name="sandbox-auth"
                checked={draft.authKind === 'password'}
                onChange={() => { edit(draft, { authKind: 'password' }) }}
              />
              <span>{t('auth.password')}</span>
            </label>
            <label className={css.choice}>
              <input
                type="radio"
                name="sandbox-auth"
                checked={draft.authKind === 'privateKey'}
                onChange={() => { edit(draft, { authKind: 'privateKey' }) }}
              />
              <span>{t('auth.privateKey')}</span>
            </label>
          </fieldset>
          {draft.authKind === 'password' ? (
            <Field id="sandbox-password" label={t('field.password')}>
              <input
                id="sandbox-password"
                className={css.input}
                type="password"
                autoComplete="off"
                value={draft.password}
                onChange={(e) => { edit(draft, { password: e.target.value }) }}
              />
            </Field>
          ) : (
            <>
              <Field id="sandbox-key" label={t('field.privateKey')}>
                <textarea
                  id="sandbox-key"
                  className={css.textarea}
                  rows={4}
                  placeholder={t('field.privateKey.placeholder')}
                  value={draft.privateKey}
                  onChange={(e) => { edit(draft, { privateKey: e.target.value }) }}
                />
              </Field>
              <Field id="sandbox-passphrase" label={t('field.passphrase')}>
                <input
                  id="sandbox-passphrase"
                  className={css.input}
                  type="password"
                  autoComplete="off"
                  value={draft.passphrase}
                  onChange={(e) => { edit(draft, { passphrase: e.target.value }) }}
                />
              </Field>
            </>
          )}
          <Field id="sandbox-workdir" label={t('field.workdir')}>
            <input
              id="sandbox-workdir"
              className={css.input}
              value={draft.workdir}
              onChange={(e) => { edit(draft, { workdir: e.target.value }) }}
            />
          </Field>
          <p className={css.hint}>{t('field.workdir.hint')}</p>
          <div className={css.actions}>
            <button
              type="button"
              className={css.button}
              disabled={busy !== null || !draftIsComplete(draft)}
              onClick={() => { void handleTest(draft) }}
            >
              {busy === 'test' ? t('test.running') : t('test.button')}
            </button>
            <button
              type="button"
              className={clsx(css.button, css.primary)}
              disabled={busy !== null || !saveReady}
              onClick={() => { void handleSave(draft) }}
            >
              {busy === 'save' ? t('save.running') : t('save.button')}
            </button>
            <button type="button" className={css.button} disabled={busy !== null} onClick={closeForm}>
              {t('cancel.button')}
            </button>
          </div>
          {testBanner !== null && <p className={css.success} role="status">{testBanner}</p>}
          {testBanner === null && formError === null && <p className={css.hint}>{t('test.required')}</p>}
          {formError !== null && <p className={css.error} role="alert">{formError}</p>}
        </div>
      )}
      {error !== null && <p className={css.error} role="alert">{t('error', { message: error })}</p>}
    </section>
  )
}

/**
 * One labelled form row.
 * @param props - the control's id, its label text, and the control itself.
 * @returns the labelled row element.
 */
function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className={css.field}>
      <label className={css.label} htmlFor={id}>{label}</label>
      {children}
    </div>
  )
}
