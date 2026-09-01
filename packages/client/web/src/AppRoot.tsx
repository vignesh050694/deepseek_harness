/**
 * Shell root: boot loading page → (boot settled) → login gate → real UI.
 * Pure kernel component with zero plugin dependencies — before settled it may
 * only rely on itself (the fail-loud presentation must not depend on the
 * system whose failure it reports; the status/signal stores are kernel-own,
 * shell self-sufficiency rule); the real UI is produced by the
 * app-shell entry once every entry is active. A failed boot keeps the
 * loading page, lists the per-entry fiber states and the sweep report (fail
 * loud, no partial UI). After a clean settle, a provided login gate holds the
 * shell on the login screen until the visitor signs in.
 */
import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { KernelSignal, LoaderStatus } from './loader-status.ts'
import type { LoginFlowState } from './login-flow.ts'
import { LoginScreen } from './LoginScreen.tsx'
import css from './AppRoot.module.css'

/** Login-gate inputs: the authenticated/not signal and the connect flow. */
export interface AppRootLogin {
  /** True once the visitor is signed in (seeded from persisted session state). */
  authed: KernelSignal<boolean>
  /** Live stage of the Connect to GitHub flow (idle/starting/code/error). */
  flow: KernelSignal<LoginFlowState>
  /** Start (or restart) the GitHub connect run. */
  onConnect: () => void
  /** Cancel an in-flight connect run. */
  onCancelFlow: () => void
}

/** AppRoot props: settled signal, fiber-state projection feed, boot failure report, deferred real-UI factory, optional login gate. */
export interface AppRootProps {
  /** True once the boot chain settled (loader quiesced + all entries ACTIVE); the boot closure flips it. */
  settled: KernelSignal<boolean>
  /** Per-entry fiber-state projection store (drives loading/failed rendering). */
  status: KernelSignal<LoaderStatus>
  /** Boot failure report (the settle rejection message); undefined while loading or after success. */
  error: KernelSignal<string | undefined>
  /** Builds the real UI; called only after settled. */
  renderApp: () => ReactNode
  /**
   * Session-login gate; omitted renders the real UI as soon as the boot
   * settles (test constructions and embedded reuse without a login step).
   */
  login?: AppRootLogin
}

/** uSES fallbacks for gate-less constructions: stable no-op subscription, constant-true snapshot. */
const neverSubscribe = (): (() => void) => () => {}
const alwaysAuthed = (): boolean => true

/** Boot gate: loading page until the boot settles; failures stay here; a signed-out session sees the login screen. */
export function AppRoot(props: AppRootProps) {
  const settled = useSyncExternalStore(props.settled.subscribe, props.settled.getSnapshot)
  const status = useSyncExternalStore(props.status.subscribe, props.status.getSnapshot)
  const error = useSyncExternalStore(props.error.subscribe, props.error.getSnapshot)
  const authed = useSyncExternalStore(
    props.login?.authed.subscribe ?? neverSubscribe,
    props.login?.authed.getSnapshot ?? alwaysAuthed,
  )
  const failed = Object.entries(status).filter(([, s]) => s === 'failed')

  if (settled) {
    if (!authed && props.login !== undefined) {
      return (
        <LoginScreen
          flow={props.login.flow}
          onConnect={props.login.onConnect}
          onCancelFlow={props.login.onCancelFlow}
        />
      )
    }
    return <>{props.renderApp()}</>
  }

  const loud = error !== undefined || failed.length > 0

  return (
    <div className={css.boot}>
      <div className={css.card}>
        <div className={css.wordmark}>HARNESS</div>
        {!loud
          ? (
            <>
              <div className={css.spinner} />
              <div className={css.hint}>Loading plugins…</div>
            </>
          )
          : (
            <div className={css.failed}>
              <div className={css.failedTitle}>Failed to load plugins</div>
              {failed.map(([id]) => <div key={id} className={css.failedItem}>{id}</div>)}
              {error !== undefined && <div className={css.failedItem}>{error}</div>}
            </div>
          )}
      </div>
    </div>
  )
}
