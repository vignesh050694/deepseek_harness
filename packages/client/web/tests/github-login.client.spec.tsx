// @vitest-environment jsdom
/**
 * The real GitHub login: the device-flow driver's cadence and settlements,
 * the LoginScreen stages a visitor walks through (form → code → waiting →
 * authorized), and cancellation. The remote is a fake speaking the same
 * envelope the github Remote produces; no host runs here.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { LoginScreen } from '../src/LoginScreen.tsx'
import { createLoginFlowStore } from '../src/login-flow.ts'
import {
  githubRemoteOf, readGithubConnection, runGithubDeviceFlow,
  type GithubCall, type GithubDevicePollResult, type GithubLoginRemote,
} from '../src/github-login.ts'

afterEach(() => {
  window.localStorage.clear()
  cleanup()
  vi.useRealTimers()
})

/** Build a fake github Remote from scripted verb answers. */
function fakeRemote(answers: {
  start?: GithubCall<{ userCode: string; verificationUri: string; expiresInSeconds: number; intervalSeconds: number }>
  polls?: GithubCall<GithubDevicePollResult>[]
} = {}): GithubLoginRemote & { pollSpy: () => number } {
  let pollCount = 0
  return {
    status: async () => ({ ok: true, value: { connected: false } }),
    startDeviceFlow: async () => answers.start ?? { ok: false as const, error: { message: 'no flow' } },
    pollDeviceFlow: async () => {
      const next = answers.polls?.[Math.min(pollCount, (answers.polls?.length ?? 1) - 1)]
      pollCount += 1
      return next ?? { ok: false as const, error: { message: 'exhausted' } }
    },
    pollSpy: () => pollCount,
  }
}

describe('runGithubDeviceFlow', () => {
  it('surfaces the code, adopts slow_down cadence, and settles authorized with the account', async () => {
    vi.useFakeTimers()
    const onCode = vi.fn()
    const onAuthorized = vi.fn()
    const onError = vi.fn()
    const controller = new AbortController()
    const remote = fakeRemote({
      start: { ok: true, value: { userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', expiresInSeconds: 900, intervalSeconds: 5 } },
      polls: [
        { ok: true, value: { phase: 'pending' } },
        { ok: true, value: { phase: 'pending', retryInSeconds: 10 } },
        { ok: true, value: { phase: 'authorized', account: { login: 'octocat', name: 'Octo Cat' } } },
      ],
    })
    const done = runGithubDeviceFlow(remote, controller.signal, { onCode, onAuthorized, onError })
    await vi.runAllTimersAsync()
    await done
    expect(onCode).toHaveBeenCalledWith({ userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', expiresInSeconds: 900, intervalSeconds: 5 })
    expect(remote.pollSpy()).toBe(3)
    expect(onAuthorized).toHaveBeenCalledWith({ login: 'octocat', name: 'Octo Cat' })
    expect(onError).not.toHaveBeenCalled()
  })

  it('reports expiry and refusals instead of an account', async () => {
    vi.useFakeTimers()
    const onError = vi.fn()
    const onAuthorized = vi.fn()
    const expired = runGithubDeviceFlow(fakeRemote({
      start: { ok: true, value: { userCode: 'X', verificationUri: 'u', expiresInSeconds: 1, intervalSeconds: 1 } },
      polls: [{ ok: true, value: { phase: 'expired' } }],
    }), new AbortController().signal, { onCode: () => {}, onAuthorized, onError })
    await vi.runAllTimersAsync()
    await expired
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('expired'))
    const refused = runGithubDeviceFlow(fakeRemote({
      start: { ok: true, value: { userCode: 'Y', verificationUri: 'u', expiresInSeconds: 1, intervalSeconds: 1 } },
      polls: [{ ok: true, value: { phase: 'error', error: 'app disabled' } }],
    }), new AbortController().signal, { onCode: () => {}, onAuthorized, onError })
    await vi.runAllTimersAsync()
    await refused
    expect(onError).toHaveBeenLastCalledWith('app disabled')
    const refusedStart = runGithubDeviceFlow(fakeRemote({
      start: { ok: false, error: { message: 'GITHUB_NOT_CONFIGURED' } },
    }), new AbortController().signal, { onCode: () => {}, onAuthorized, onError })
    await refusedStart
    expect(onError).toHaveBeenLastCalledWith('GITHUB_NOT_CONFIGURED')
    expect(onAuthorized).not.toHaveBeenCalled()
  })
})

describe('readGithubConnection', () => {
  it('distinguishes connected, disconnected, and unreadable deployments', async () => {
    const connected: GithubLoginRemote = {
      ...fakeRemote(),
      status: async () => ({ ok: true, value: { connected: true, account: { login: 'octocat' } } }),
    }
    await expect(readGithubConnection(connected)).resolves.toEqual({ kind: 'connected', account: { login: 'octocat' } })
    await expect(readGithubConnection(fakeRemote())).resolves.toEqual({ kind: 'disconnected' })
    const refused: GithubLoginRemote = {
      ...fakeRemote(),
      status: async () => ({ ok: false, error: { message: 'boom' } }),
    }
    await expect(readGithubConnection(refused)).resolves.toEqual({ kind: 'unknown' })
    const broken: GithubLoginRemote = {
      ...fakeRemote(),
      status: async () => { throw new Error('transport down') },
    }
    await expect(readGithubConnection(broken)).resolves.toEqual({ kind: 'unknown' })
  })
})

describe('githubRemoteOf', () => {
  it('soft-resolves the remote and tolerates its absence', () => {
    const github = fakeRemote()
    const ctx = { get: (name: string) => (name === 'remote' ? { github } : undefined) } as unknown as Context
    expect(githubRemoteOf(ctx)).toBe(github)
    const bare = { get: () => undefined } as unknown as Context
    expect(githubRemoteOf(bare)).toBeUndefined()
  })
})

describe('LoginScreen flow stages', () => {
  function mount(flow = createLoginFlowStore()) {
    const onConnect = vi.fn()
    const onCancelFlow = vi.fn()
    render(<LoginScreen flow={flow} onConnect={onConnect} onCancelFlow={onCancelFlow} />)
    return { flow, onConnect, onCancelFlow }
  }

  it('idle shows the disabled credentials and the enabled connect action', () => {
    mount()
    expect(screen.getByLabelText('Username')).toHaveProperty('disabled', true)
    expect(screen.getByLabelText('Password')).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Connect to GitHub' })).toBeTruthy()
  })

  it('code stage shows the one-time code, the activation link, and cancels back', () => {
    const view = mount()
    act(() => { view.flow.set({ stage: 'code', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' }) })
    expect(screen.getByText('ABCD-1234')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'github.com/login/device' })
    expect(link.getAttribute('href')).toBe('https://github.com/login/device')
    expect(link.getAttribute('target')).toBe('_blank')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(view.onCancelFlow).toHaveBeenCalledOnce()
  })

  it('starting disables the action; error renders the reason for another attempt', () => {
    const view = mount()
    act(() => { view.flow.set({ stage: 'starting' }) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Contacting GitHub…' }).disabled).toBe(true)
    act(() => { view.flow.set({ stage: 'error', message: 'That code expired before it was entered. Start again for a fresh one.' }) })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('expired')
    // The connect action is available again for a fresh attempt.
    expect(screen.getByRole('button', { name: 'Connect to GitHub' })).toBeTruthy()
    expect(view.onConnect).not.toHaveBeenCalled()
  })

  it('copies the code to the clipboard when allowed', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.assign(navigator, { clipboard: { writeText } })
    const view = mount()
    act(() => { view.flow.set({ stage: 'code', userCode: 'ZZZZ-9999', verificationUri: 'https://github.com/login/device' }) })
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith('ZZZZ-9999') })
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy() })
  })
})
