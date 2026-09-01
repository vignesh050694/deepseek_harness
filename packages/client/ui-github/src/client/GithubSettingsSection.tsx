/**
 * GithubSettingsSection: the Settings surface for the GitHub integration. It
 * reads the connection facts from the Remote on mount, offers the two connect
 * routes — the OAuth device flow (showing the user code and verification link
 * and polling to completion) and a personal access token the operator pastes —
 * and while connected shows the account and its accessible repositories with a
 * disconnect action. A deployment that configured no OAuth client id keeps the
 * token route and says the device flow is unavailable, rather than offering an
 * action every attempt would reject; a flow already in flight on the host is
 * adopted rather than restarted. All polling and transient state are
 * component-local; the Remote is the only authority for connection facts, so
 * every settled or lost poll re-reads it rather than deciding locally. A
 * device-flow rejection is reported in the card rather than beside the code, so
 * an expiry or a refusal stays readable after the flow it ended is gone.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type {
  GithubConnectionStatus,
  GithubDeviceFlowStart,
  GithubDevicePendingStatus,
  GithubDisconnectedStatus,
  GithubRepo,
} from '@deepseek-ai/dsh-github/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { useDeviceFlowPolling } from './device-flow.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { GithubSettingsInjected } from './slots.ts'
import type { GithubKey } from './locales.ts'
import css from './GithubSettingsSection.module.css'

/** Composed props of the registered GitHub settings section. */
export type GithubSettingsSectionProps =
  PropsRuntime<'settings.section'>
  & InjectFace<GithubSettingsInjected>
  & PropsLocale<'github'>

/** Compose a message with its interpolation values. */
type T = (key: GithubKey, values?: Record<string, string>) => string

/**
 * The device-flow facts of a disconnected status, or null when no flow is in
 * flight. The host owns the flow, so a surface that mounts mid-flow shows the
 * code already handed out instead of starting a second one.
 */
function deviceFlowOf(status: GithubDisconnectedStatus | GithubDevicePendingStatus): GithubDeviceFlowStart | null {
  if (!('deviceUserCode' in status)) return null
  return {
    userCode: status.deviceUserCode,
    verificationUri: status.deviceVerificationUri,
    expiresInSeconds: status.deviceExpiresInSeconds,
    intervalSeconds: status.deviceIntervalSeconds,
  }
}

/** Load the repos for the connected account. */
async function loadRepos(onListRepos: GithubSettingsInjected['onListRepos'], setRepos: (r: readonly GithubRepo[]) => void, setError: (e: string | null) => void): Promise<void> {
  const result = await onListRepos()
  if (result.ok) setRepos(result.value.repos)
  else setError(result.error.message)
}

/**
 * The registered `settings.section` entry for GitHub.
 * @param props - composed slot props (injected face + locale).
 * @returns the settings card element.
 */
export function GithubSettingsSection({
  onStatus, onStartDeviceFlow, onPollDeviceFlow, onConnectToken, onDisconnect, onListRepos, t,
}: GithubSettingsSectionProps) {
  const [connection, setConnection] = useState<GithubConnectionStatus | null>(null)
  const [flow, setFlow] = useState<GithubDeviceFlowStart | null>(null)
  const [repos, setRepos] = useState<readonly GithubRepo[]>([])
  const [pollError, setPollError] = useState<string | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const refresh = useCallback(async () => {
    const result = await onStatus()
    if (!mounted.current) return
    if (!result.ok) {
      setError(result.error.message)
      setConnection({ connected: false, configured: true })
      return
    }
    setConnection(result.value)
    if (result.value.connected) {
      setFlow(null)
      await loadRepos(onListRepos, setRepos, setError)
    } else {
      // A flow started before this surface mounted (or before a reload) is
      // still the host's; adopt its facts so the same code stays on screen.
      setFlow(deviceFlowOf(result.value))
    }
  }, [onStatus, onListRepos])

  // Seed the connection facts on mount.
  useEffect(() => { void refresh() }, [refresh])

  const handleConnect = useCallback(async () => {
    setBusy(true)
    setError(null)
    setPollError(null)
    const result = await onStartDeviceFlow()
    setBusy(false)
    if (!mounted.current) return
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setFlow(result.value)
  }, [onStartDeviceFlow])

  const handleConnectToken = useCallback(async () => {
    setBusy(true)
    setError(null)
    setPollError(null)
    const result = await onConnectToken({ token })
    setBusy(false)
    if (!mounted.current) return
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    // The token is stored host-side now; drop the draft so a connected card
    // never keeps a credential in a form field.
    setToken('')
    setConnection({ connected: true, account: result.value.account })
    void refresh()
  }, [onConnectToken, token, refresh])

  const handleDisconnect = useCallback(async () => {
    setBusy(true)
    const result = await onDisconnect()
    setBusy(false)
    if (!mounted.current) return
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setRepos([])
    setFlow(null)
    setConnection({ connected: false, configured: true })
  }, [onDisconnect])

  // The poll loop is shared with the repository chooser; what a settlement
  // means for this card is decided here.
  useDeviceFlowPolling({
    flow,
    poll: onPollDeviceFlow,
    onSettled: (outcome) => {
      if (outcome.kind === 'lost') {
        setPollError(outcome.message)
        // The host owns the flow, so a lost answer decides nothing: its status
        // says whether the account connected anyway or the flow is gone,
        // instead of leaving this card waiting on a flow that ended.
        void refresh()
        return
      }
      setFlow(null)
      if (outcome.kind === 'authorized') {
        setPollError(null)
        // Show the account this poll reported, then re-read: the token is
        // stored host-side, so only status can settle whether the connection
        // stands when the account read failed after it.
        if (outcome.account !== undefined) setConnection({ connected: true, account: outcome.account })
        void refresh()
        return
      }
      setPollError(t(outcome.kind === 'expired' ? 'connecting.expired' : 'connecting.error', {
        message: outcome.kind === 'error' ? outcome.message : '',
      }))
    },
  })

  return (
    <section className={css.section} aria-label={t('nav.label')}>
      <h2 className={css.heading}>{t('nav.label')}</h2>
      {connection === null ? (
        <p className={css.notice}>{t('loading')}</p>
      ) : connection.connected ? (
        <>
          <div className={css.account}>
            {connection.account.avatarUrl !== undefined && (
              <img className={css.avatar} src={connection.account.avatarUrl} alt="" />
            )}
            <span className={css.notice}>{t('connected.account')}: {connection.account.login}</span>
          </div>
          <div className={css.actions}>
            <button type="button" className={css.button} disabled={busy} onClick={() => { void handleDisconnect() }}>
              {t('disconnect.button')}
            </button>
          </div>

          <label className={css.tokenLabel} htmlFor="github-token-update">
            Update Personal Access Token (PAT):
          </label>
          <div className={css.actions}>
            <input
              id="github-token-update"
              className={css.tokenInput}
              type="password"
              autoComplete="off"
              placeholder="Paste classic token (ghp_...)"
              value={token}
              onChange={(e) => { setToken(e.target.value) }}
            />
            <button
              type="button"
              className={clsx(css.button, token.trim() !== '' && css.primary)}
              disabled={busy || token.trim() === ''}
              onClick={() => { void handleConnectToken() }}
            >
              Update Token
            </button>
          </div>
          <p className={css.hint}>
            Recommended: A classic token with &quot;repo&quot; scope ensures automated Pull Request
            creation never encounters permission restrictions.
          </p>

          <h3 className={css.heading}>{t('repos.title')}</h3>
          {repos.length === 0 ? (
            <p className={css.notice}>{t('repos.empty')}</p>
          ) : (
            <ul className={css.repoList}>
              {repos.map(repo => (
                <li key={repo.fullName} className={css.repo}>
                  <span>{repo.fullName}</span>
                  {repo.isPrivate && <span className={css.badge}>{t('repos.private')}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : flow !== null ? (
        <DeviceFlowView flow={flow} t={t} />
      ) : (
        <>
          <p className={css.hint}>{t('connect.hint')}</p>
          {/* The device flow is the deployment's opt-in; the token route needs
              no OAuth App, so it stays offered either way. */}
          {connection.configured ? (
            <div className={css.actions}>
              <button type="button" className={clsx(css.button, css.primary)} disabled={busy} onClick={() => { void handleConnect() }}>
                {t('connect.button')}
              </button>
            </div>
          ) : (
            <p className={css.notice}>{t('unconfigured')}</p>
          )}
          <label className={css.tokenLabel} htmlFor="github-token">{t('token.label')}</label>
          <div className={css.actions}>
            <input
              id="github-token"
              className={css.tokenInput}
              type="password"
              autoComplete="off"
              placeholder={t('token.placeholder')}
              value={token}
              onChange={(e) => { setToken(e.target.value) }}
            />
            <button
              type="button"
              className={clsx(css.button, token.trim() !== '' && css.primary)}
              disabled={busy || token.trim() === ''}
              onClick={() => { void handleConnectToken() }}
            >
              {t('token.connect')}
            </button>
          </div>
          <p className={css.hint}>{t('token.hint')}</p>
        </>
      )}
      {pollError !== null && <p className={css.error} role="alert">{pollError}</p>}
      {error !== null && <p className={css.error} role="alert">{t('error', { message: error })}</p>}
    </section>
  )
}

/** The device-verification step: show the code and verification link. */
function DeviceFlowView({ flow, t }: {
  flow: GithubDeviceFlowStart
  t: T
}) {
  return (
    <>
      <p className={css.hint}>{t('connecting.title')}</p>
      <div className={css.actions}>
        <span className={css.code}>{flow.userCode}</span>
      </div>
      <a
        className={css.link}
        href={flow.verificationUri}
        target="_blank"
        rel="noreferrer"
      >
        {t('connecting.open')}
      </a>
      <p className={css.notice}>{t('connecting.pending')}</p>
    </>
  )
}
