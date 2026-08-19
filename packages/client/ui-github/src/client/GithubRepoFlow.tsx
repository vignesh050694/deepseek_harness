/**
 * GithubRepoFlow: the occupant of ui-workspace's GitHub-flow holes. It owns
 * everything between "add a workspace from GitHub" and a working copy on the
 * host — connecting an account when none is, listing what that account can
 * see, filtering and ordering the list, and cloning the chosen repository —
 * then hands the owner the provisioned path and the origin to record with it.
 *
 * Failures stay inside this dialog and return the operator to the repository
 * list, because every one of them is a choice to revise: a repository the token
 * cannot read, a directory already occupied, a clone git refused. The owner's
 * `onError` arm is reserved for a failure with no list to go back to, so an
 * account that cannot even be read lands there.
 *
 * The same occupant serves the separate refresh request a Workspace row raises
 * (`pull`), which renders as its own small dialog: it has no selection to make
 * and reports only progress and outcome.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RepoFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  GithubConnectionStatus, GithubDeviceFlowStart, GithubRepo,
} from '@deepseek-ai/dsh-github/client'
import { useDeviceFlowPolling } from './device-flow.ts'
import type { GithubRepoFlowInjected } from './slots.ts'
import type { GithubKey } from './locales.ts'
import css from './GithubRepoFlow.module.css'

/** Composed props of the repository chooser: the hole's owner share plus this package's Remote face. */
export type GithubRepoFlowProps = RepoFlowOwnerProps & GithubRepoFlowInjected

/** Compose a message with its interpolation values. */
type T = (key: GithubKey, values?: Record<string, string>) => string

/** Repository list order the operator selected. */
type RepoOrder = 'updated' | 'name'

/** The device-flow facts of a disconnected status, or null when no flow is in flight. */
function deviceFlowOf(status: GithubConnectionStatus): GithubDeviceFlowStart | null {
  if (status.connected || !('deviceUserCode' in status)) return null
  return {
    userCode: status.deviceUserCode,
    verificationUri: status.deviceVerificationUri,
    expiresInSeconds: status.deviceExpiresInSeconds,
    intervalSeconds: status.deviceIntervalSeconds,
  }
}

/**
 * Filter by substring over the identity and description a person can see, then
 * order. `updated` is GitHub's own listing order (most recently updated first),
 * so it is the arrival order rather than a re-sort.
 */
function visibleRepos(repos: readonly GithubRepo[], query: string, order: RepoOrder): readonly GithubRepo[] {
  const needle = query.trim().toLowerCase()
  const matched = needle === ''
    ? repos
    : repos.filter(repo => repo.fullName.toLowerCase().includes(needle)
      || (repo.description ?? '').toLowerCase().includes(needle))
  return order === 'name'
    ? [...matched].sort((left, right) => left.fullName.localeCompare(right.fullName))
    : matched
}

/**
 * The repository chooser and the row-driven refresh, as one occupant.
 * @param props - the owner conversation plus the injected GitHub face.
 * @returns the dialog elements; nothing while neither arm is requested.
 */
export function GithubRepoFlow({
  open, busy, pull,
  onProvisioned, onPulled, onCancel, onError,
  onStatus, onStartDeviceFlow, onPollDeviceFlow, onConnectToken, onListRepos, onProvision, onPull,
  t,
}: GithubRepoFlowProps) {
  const [connection, setConnection] = useState<GithubConnectionStatus | null>(null)
  const [flow, setFlow] = useState<GithubDeviceFlowStart | null>(null)
  const [repos, setRepos] = useState<readonly GithubRepo[] | null>(null)
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<RepoOrder>('updated')
  const [selected, setSelected] = useState<string | null>(null)
  const [token, setToken] = useState('')
  const [working, setWorking] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [pullState, setPullState] = useState<{ phase: 'running' } | { phase: 'failed'; message: string } | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  /** Load the account's repositories; a failure keeps the dialog open to retry. */
  const loadRepos = useCallback(async () => {
    const result = await onListRepos()
    if (!mounted.current) return
    if (!result.ok) {
      setFailure(result.error.message)
      setRepos([])
      return
    }
    setRepos(result.value.repos)
  }, [onListRepos])

  /** Read the connection, adopting any flow the host already has in flight. */
  const refresh = useCallback(async () => {
    const result = await onStatus()
    if (!mounted.current) return
    if (!result.ok) {
      // Nothing here can be chosen or retried without the connection facts, so
      // this is the one failure the owner's error surface takes.
      onError(result.error.message)
      return
    }
    setConnection(result.value)
    setFlow(deviceFlowOf(result.value))
    if (result.value.connected) await loadRepos()
  }, [onStatus, onError, loadRepos])

  // Every open reads the connection again: an account may have been connected
  // or disconnected in Settings since this dialog last ran.
  useEffect(() => {
    if (!open) return
    setFailure(null)
    setSelected(null)
    void refresh()
  }, [open, refresh])

  useDeviceFlowPolling({
    flow: open ? flow : null,
    poll: onPollDeviceFlow,
    onSettled: (outcome) => {
      if (outcome.kind === 'lost') {
        setFailure(outcome.message)
        void refresh()
        return
      }
      setFlow(null)
      if (outcome.kind === 'authorized') {
        void refresh()
        return
      }
      setFailure(t(outcome.kind === 'expired' ? 'connecting.expired' : 'connecting.error', {
        message: outcome.kind === 'error' ? outcome.message : '',
      }))
    },
  })

  // The refresh arm runs on request and reports back once, so the owner can
  // drop the request and the row can raise another.
  useEffect(() => {
    if (pull === null) return
    setPullState({ phase: 'running' })
    void onPull({ fullName: pull.fullName, path: pull.path }).then((result) => {
      if (!mounted.current) return
      setPullState(result.ok ? null : { phase: 'failed', message: result.error.message })
      onPulled()
    })
  }, [pull, onPull, onPulled])

  const handleDeviceConnect = useCallback(async () => {
    setFailure(null)
    const result = await onStartDeviceFlow()
    if (!mounted.current) return
    if (!result.ok) {
      setFailure(result.error.message)
      return
    }
    setFlow(result.value)
  }, [onStartDeviceFlow])

  const handleTokenConnect = useCallback(async () => {
    setFailure(null)
    setWorking(t('repos.connecting'))
    const result = await onConnectToken({ token })
    if (!mounted.current) return
    setWorking(null)
    if (!result.ok) {
      setFailure(result.error.message)
      return
    }
    setToken('')
    await refresh()
  }, [onConnectToken, token, refresh, t])

  /**
   * Clone the selected repository, then hand the working copy to the owner.
   * A refused clone (no access, an occupied directory, a git failure) leaves
   * the list up with its reason, since choosing another repository is the
   * answer to all three.
   */
  const handleProvision = useCallback(async (fullName: string) => {
    setFailure(null)
    setWorking(t('repos.cloning', { name: fullName }))
    const result = await onProvision({ fullName })
    if (!mounted.current) return
    setWorking(null)
    if (!result.ok) {
      setFailure(result.error.message)
      return
    }
    onProvisioned({
      path: result.value.path,
      fullName: result.value.fullName,
      remoteUrl: result.value.remoteUrl,
      defaultBranch: result.value.defaultBranch,
    })
  }, [onProvision, onProvisioned, t])

  const listed = useMemo(() => visibleRepos(repos ?? [], query, order), [repos, query, order])

  return (
    <>
      {open && (
        <div className={css.backdrop} role="dialog" aria-modal="true" aria-label={t('repos.dialog')}>
          <div className={css.dialog}>
            <h2 className={css.title}>{t('repos.dialog')}</h2>
            {connection === null ? (
              <p className={css.notice}>{t('loading')}</p>
            ) : connection.connected ? (
              <RepoChooser
                repos={listed}
                total={repos?.length ?? 0}
                query={query}
                order={order}
                selected={selected}
                disabled={busy || working !== null}
                onQuery={setQuery}
                onOrder={setOrder}
                onSelect={setSelected}
                t={t}
              />
            ) : flow !== null ? (
              <DeviceCode flow={flow} t={t} />
            ) : (
              <ConnectRoutes
                configured={connection.configured}
                token={token}
                disabled={working !== null}
                onToken={setToken}
                onDeviceConnect={() => { void handleDeviceConnect() }}
                onTokenConnect={() => { void handleTokenConnect() }}
                t={t}
              />
            )}
            {working !== null && <p className={css.notice} role="status">{working}</p>}
            {failure !== null && <p className={css.error} role="alert">{failure}</p>}
            <div className={css.actions}>
              <button type="button" className={css.button} onClick={onCancel}>{t('repos.cancel')}</button>
              {connection?.connected === true && (
                <button
                  type="button"
                  className={css.primary}
                  disabled={selected === null || busy || working !== null}
                  onClick={() => {
                    /* v8 ignore next -- the action is disabled until a row is selected. */
                    if (selected !== null) void handleProvision(selected)
                  }}
                >
                  {t('repos.create')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {pullState !== null && (
        <div className={css.backdrop} role="dialog" aria-modal="true" aria-label={t('pull.title')}>
          <div className={css.dialog}>
            <h2 className={css.title}>{t('pull.title')}</h2>
            {pullState.phase === 'running'
              ? <p className={css.notice} role="status">{t('pull.running')}</p>
              : <p className={css.error} role="alert">{pullState.message}</p>}
            {pullState.phase === 'failed' && (
              <div className={css.actions}>
                <button type="button" className={css.button} onClick={() => { setPullState(null) }}>{t('pull.dismiss')}</button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}

/** The two connect routes: the deployment's device flow, and a token the operator pastes. */
function ConnectRoutes({ configured, token, disabled, onToken, onDeviceConnect, onTokenConnect, t }: {
  configured: boolean
  token: string
  disabled: boolean
  onToken: (value: string) => void
  onDeviceConnect: () => void
  onTokenConnect: () => void
  t: T
}) {
  return (
    <>
      <p className={css.notice}>{t('connect.hint')}</p>
      {configured ? (
        <div className={css.actions}>
          <button type="button" className={css.primary} disabled={disabled} onClick={onDeviceConnect}>
            {t('connect.button')}
          </button>
        </div>
      ) : (
        <p className={css.notice}>{t('unconfigured')}</p>
      )}
      <label className={css.label} htmlFor="github-flow-token">{t('token.label')}</label>
      <div className={css.actions}>
        <input
          id="github-flow-token"
          className={css.input}
          type="password"
          autoComplete="off"
          placeholder={t('token.placeholder')}
          value={token}
          onChange={(e) => { onToken(e.target.value) }}
        />
        <button type="button" className={css.button} disabled={disabled || token.trim() === ''} onClick={onTokenConnect}>
          {t('token.connect')}
        </button>
      </div>
    </>
  )
}

/** The device-verification step: the code to type and where to type it. */
function DeviceCode({ flow, t }: { flow: GithubDeviceFlowStart; t: T }) {
  return (
    <>
      <p className={css.notice}>{t('connecting.title')}</p>
      <span className={css.code}>{flow.userCode}</span>
      <a className={css.link} href={flow.verificationUri} target="_blank" rel="noreferrer">{t('connecting.open')}</a>
      <p className={css.notice} role="status">{t('connecting.pending')}</p>
    </>
  )
}

/** Search, order, and pick one repository the connected account can see. */
function RepoChooser({ repos, total, query, order, selected, disabled, onQuery, onOrder, onSelect, t }: {
  repos: readonly GithubRepo[]
  total: number
  query: string
  order: RepoOrder
  selected: string | null
  disabled: boolean
  onQuery: (value: string) => void
  onOrder: (value: RepoOrder) => void
  onSelect: (fullName: string) => void
  t: T
}) {
  return (
    <>
      <div className={css.actions}>
        <input
          className={css.input}
          type="search"
          aria-label={t('repos.filter')}
          placeholder={t('repos.filter')}
          value={query}
          onChange={(e) => { onQuery(e.target.value) }}
        />
        <select
          className={css.select}
          aria-label={t('repos.order')}
          value={order}
          onChange={(e) => { onOrder(e.target.value as RepoOrder) }}
        >
          <option value="updated">{t('repos.order.updated')}</option>
          <option value="name">{t('repos.order.name')}</option>
        </select>
      </div>
      {repos.length === 0 ? (
        <p className={css.notice}>{t(total === 0 ? 'repos.empty' : 'repos.noMatches')}</p>
      ) : (
        <ul className={css.list} aria-label={t('repos.list')}>
          {repos.map(repo => (
            <li key={repo.fullName}>
              <button
                type="button"
                className={css.row}
                aria-pressed={selected === repo.fullName}
                disabled={disabled}
                onClick={() => { onSelect(repo.fullName) }}
              >
                <span className={css.rowName}>{repo.fullName}</span>
                {repo.isPrivate && <span className={css.badge}>{t('repos.private')}</span>}
                {repo.description !== undefined && <span className={css.rowDescription}>{repo.description}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
