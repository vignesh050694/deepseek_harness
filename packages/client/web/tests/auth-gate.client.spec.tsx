// @vitest-environment jsdom
/**
 * The session-login gate: a signed-out settled boot holds the login screen,
 * Connect to GitHub flips straight to the real UI, a persisted session skips
 * the gate on the next boot, and sign-out closes it again. Gate-less
 * constructions (existing AppRoot consumers) stay on the old one-switch
 * behavior; that contract remains pinned by app-root.client.spec.tsx.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { fireEvent, screen } from '@testing-library/react'
import { AppRoot } from '../src/AppRoot.tsx'
import { AUTH_STORAGE_KEY, createAuthStore } from '../src/auth-store.ts'
import { createLoaderStatusStore, createSignal } from '../src/loader-status.ts'
import { createLoginFlowStore } from '../src/login-flow.ts'

afterEach(() => {
  window.localStorage.clear()
  cleanup()
})

function mountGate() {
  const auth = createAuthStore()
  const settled = createSignal(false)
  const status = createLoaderStatusStore()
  let renders = 0
  const utils = render(
    <AppRoot
      settled={settled}
      status={status}
      error={createSignal(undefined)}
      login={{
        authed: auth,
        flow: createLoginFlowStore(),
        onConnect: () => { auth.signIn({ provider: 'github', login: 'octocat', name: 'Octo Cat' }) },
        onCancelFlow: () => {},
      }}
      renderApp={() => { renders += 1; return <div data-testid="real-ui" /> }}
    />,
  )
  return { auth, settled, counts: () => renders, ...utils }
}

describe('AppRoot login gate', () => {
  it('a settled signed-out boot holds the login screen and never renders the app', () => {
    const view = mountGate()
    act(() => { view.settled.set(true) })
    expect(screen.getByRole('button', { name: 'Connect to GitHub' })).toBeTruthy()
    expect(screen.getByLabelText('Username')).toBeTruthy()
    expect(screen.getByLabelText('Password')).toBeTruthy()
    expect(screen.getByLabelText('Username')).toHaveProperty('disabled', true)
    expect(screen.getByLabelText('Password')).toHaveProperty('disabled', true)
    expect(view.queryByTestId('real-ui')).toBeNull()
    expect(view.counts()).toBe(0)
  })

  it('Connect to GitHub signs in and reveals the real UI in one pass', () => {
    const view = mountGate()
    act(() => { view.settled.set(true) })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to GitHub' }))
    expect(screen.getByTestId('real-ui')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Connect to GitHub' })).toBeNull()
    expect(view.counts()).toBe(1)
    // The session persists for the next boot (and the account chip reads it).
    expect(JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY)!))
      .toEqual({ provider: 'github', login: 'octocat', name: 'Octo Cat' })
  })

  it('a persisted session opens straight onto the real UI after settle', () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ provider: 'github', login: 'octocat' }))
    const view = mountGate()
    act(() => { view.settled.set(true) })
    expect(view.queryByRole('button', { name: 'Connect to GitHub' })).toBeNull()
    expect(screen.getByTestId('real-ui')).toBeTruthy()
  })

  it('signOut re-closes the gate while the shell is live', () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ provider: 'github', login: 'octocat' }))
    const view = mountGate()
    act(() => { view.settled.set(true) })
    expect(screen.getByTestId('real-ui')).toBeTruthy()
    act(() => { view.auth.signOut() })
    expect(screen.getByRole('button', { name: 'Connect to GitHub' })).toBeTruthy()
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })
})
