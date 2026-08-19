// @vitest-environment jsdom
/**
 * The GitHub settings section drives one device flow end to end: it seeds the
 * connection facts on mount, shows the user code and verification link while a
 * flow is in flight, polls on GitHub's interval until a terminal phase, lists
 * the connected account's repos, and disconnects back to the connect action.
 * Every Remote rejection surfaces where it happened — connection errors in the
 * card's alert, poll failures beside the device code.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  GithubAccount,
  GithubConnectionStatus,
  GithubDeviceFlowStart,
  GithubDevicePollResult,
  GithubDisconnectResult,
  GithubListReposResult,
  GithubRepo,
} from '@deepseek-ai/dsh-github/client'
import { GithubSettingsSection } from '../src/client/GithubSettingsSection.tsx'
import type { GithubSettingsSectionProps } from '../src/client/GithubSettingsSection.tsx'
import type { GithubSettingsInjected } from '../src/client/slots.ts'
import { en, type GithubKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The bound translator the slot system passes in, with `{key}` interpolation. */
const t = ((key: GithubKey, values?: Record<string, string>): string =>
  Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])
) as GithubSettingsSectionProps['t']

const ACCOUNT: GithubAccount = { login: 'octocat', htmlUrl: 'https://github.com/octocat' }
const FLOW: GithubDeviceFlowStart = {
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device',
  expiresInSeconds: 900,
  intervalSeconds: 5,
}
const PUBLIC_REPO: GithubRepo = {
  fullName: 'octocat/hello',
  name: 'hello',
  owner: 'octocat',
  cloneUrl: 'https://github.com/octocat/hello.git',
  defaultBranch: 'main',
  isPrivate: false,
}
const PRIVATE_REPO: GithubRepo = { ...PUBLIC_REPO, fullName: 'octocat/secret', name: 'secret', isPrivate: true }

/** A resolved Remote success, in the envelope the client face returns. */
const ok = <T,>(value: T) => ({ ok: true as const, value })
/** A rejected Remote call, in the envelope the client face returns. */
const failed = (message: string) => ({ ok: false as const, error: { code: 'REMOTE_ERROR', message, details: {} } })

/** The host reporting one device flow still in flight. */
const pendingStatus = (intervalSeconds = FLOW.intervalSeconds) => ok<GithubConnectionStatus>({
  connected: false,
  configured: true,
  deviceUserCode: FLOW.userCode,
  deviceVerificationUri: FLOW.verificationUri,
  deviceExpiresInSeconds: 300,
  deviceIntervalSeconds: intervalSeconds,
})

interface Script {
  status?: () => Promise<Awaited<ReturnType<GithubSettingsInjected['onStatus']>>>
  start?: () => Promise<Awaited<ReturnType<GithubSettingsInjected['onStartDeviceFlow']>>>
  poll?: () => Promise<Awaited<ReturnType<GithubSettingsInjected['onPollDeviceFlow']>>>
  disconnect?: () => Promise<Awaited<ReturnType<GithubSettingsInjected['onDisconnect']>>>
  repos?: () => Promise<Awaited<ReturnType<GithubSettingsInjected['onListRepos']>>>
  connectToken?: (request: { token: string }) => Promise<Awaited<ReturnType<GithubSettingsInjected['onConnectToken']>>>
}

/** The injected face, defaulting to a disconnected account with no repos. */
function face(script: Script = {}) {
  const onStatus = vi.fn(script.status ?? (async () => ok<GithubConnectionStatus>({ connected: false, configured: true })))
  const onStartDeviceFlow = vi.fn(script.start ?? (async () => ok(FLOW)))
  const onPollDeviceFlow = vi.fn(script.poll ?? (async () => ok<GithubDevicePollResult>({ phase: 'pending' })))
  const onDisconnect = vi.fn(script.disconnect ?? (async () => ok<GithubDisconnectResult>({ ok: true })))
  const onListRepos = vi.fn(script.repos ?? (async () => ok<GithubListReposResult>({ repos: [] })))
  const onConnectToken = vi.fn(script.connectToken ?? (async () => ok({ account: ACCOUNT })))
  return { onStatus, onStartDeviceFlow, onPollDeviceFlow, onDisconnect, onListRepos, onConnectToken }
}

/** Render the section with an injected face and settle its mount read. */
async function mount(script: Script = {}) {
  const injected = face(script)
  const view = await act(async () => render(<GithubSettingsSection {...{ ...injected, t } as unknown as GithubSettingsSectionProps} />))
  return { ...injected, view }
}

/** Start one device flow from the connect action. */
async function connect(): Promise<Awaited<ReturnType<typeof mount>>> {
  const b = await mount()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
  return b
}

describe('GithubSettingsSection', () => {
  it('offers the connect action while disconnected', async () => {
    const b = await mount()
    expect(b.onStatus).toHaveBeenCalledOnce()
    expect(b.onListRepos).not.toHaveBeenCalled()
    expect(screen.getByText(en['connect.hint'])).toBeTruthy()
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
  })

  it('shows the connected account, its avatar, and its repos read on mount', async () => {
    const b = await mount({
      status: async () => ok<GithubConnectionStatus>({
        connected: true,
        account: { ...ACCOUNT, name: 'The Octocat', avatarUrl: 'https://avatars.test/octocat.png' },
        scope: 'repo',
      }),
      repos: async () => ok<GithubListReposResult>({ repos: [PUBLIC_REPO, PRIVATE_REPO] }),
    })

    expect(b.onListRepos).toHaveBeenCalledOnce()
    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
    expect(b.view.container.querySelector('img')?.getAttribute('src')).toBe('https://avatars.test/octocat.png')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('octocat/hello')).toBeTruthy()
    // Only the private repo carries the badge.
    expect(screen.getAllByText(en['repos.private'])).toHaveLength(1)
  })

  it('renders the empty-repos notice and no avatar for a bare account', async () => {
    const b = await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }),
    })

    expect(screen.getByText(en['repos.empty'])).toBeTruthy()
    expect(b.view.container.querySelector('img')).toBeNull()
  })

  it('reports a failed status read in the card alert', async () => {
    await mount({ status: async () => failed('gateway down') })

    expect(screen.getByRole('alert').textContent).toBe(t('error', { message: 'gateway down' }))
    // A failed read is not a configuration answer, so the action stays offered.
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
  })

  it('states that no client id is configured and keeps only the token route', async () => {
    const b = await mount({ status: async () => ok<GithubConnectionStatus>({ connected: false, configured: false }) })

    expect(screen.getByText(en.unconfigured)).toBeTruthy()
    // The device flow needs the OAuth App this deployment lacks; connecting a
    // token does not, so exactly that one action remains.
    expect(screen.queryByRole('button', { name: en['connect.button'] })).toBeNull()
    expect(screen.getByRole('button', { name: en['token.connect'] })).toBeTruthy()
    expect(b.onStartDeviceFlow).not.toHaveBeenCalled()
  })

  it('connects a pasted token and settles the card from the host status', async () => {
    let reads = 0
    const b = await mount({
      status: async () => {
        reads += 1
        return reads === 1
          ? ok<GithubConnectionStatus>({ connected: false, configured: false })
          : ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT })
      },
    })
    const field = screen.getByLabelText(en['token.label'])
    // A blank field offers nothing to send.
    expect(screen.getByRole('button', { name: en['token.connect'] }).hasAttribute('disabled')).toBe(true)

    fireEvent.change(field, { target: { value: '  ghp_live  ' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['token.connect'] })) })

    // The host trims the token; the draft travels verbatim.
    expect(b.onConnectToken).toHaveBeenCalledWith({ token: '  ghp_live  ' })
    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
    // The host owns the connection, so the card re-reads it rather than
    // standing on the account the connect call returned.
    expect(b.onStatus).toHaveBeenCalledTimes(2)
    // A connected card has no token field left to hold a credential.
    expect(screen.queryByLabelText(en['token.label'])).toBeNull()
  })

  it('reports a refused token in the card alert and keeps the draft', async () => {
    const b = await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: false, configured: false }),
      connectToken: async () => failed('GitHub rejected this token'),
    })
    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_typo' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['token.connect'] })) })

    expect(screen.getByRole('alert').textContent).toBe(t('error', { message: 'GitHub rejected this token' }))
    expect(screen.getByLabelText<HTMLInputElement>(en['token.label']).value).toBe('ghp_typo')
    expect(b.onStatus).toHaveBeenCalledOnce()
  })

  it('shows the loading notice until the first status read settles', async () => {
    const status = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onStatus']>>>()
    const injected = face({ status: async () => await status.promise })
    render(<GithubSettingsSection {...{ ...injected, t } as unknown as GithubSettingsSectionProps} />)

    expect(screen.getByText(en.loading)).toBeTruthy()

    await act(async () => { status.resolve(ok<GithubConnectionStatus>({ connected: false, configured: true })) })
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
  })

  it('adopts a device flow the host already has in flight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await mount({
      status: async () => ok<GithubConnectionStatus>({
        connected: false,
        configured: true,
        deviceUserCode: FLOW.userCode,
        deviceVerificationUri: FLOW.verificationUri,
        deviceExpiresInSeconds: 300,
        deviceIntervalSeconds: 7,
      }),
    })

    expect(b.onStartDeviceFlow).not.toHaveBeenCalled()
    expect(screen.getByText(FLOW.userCode)).toBeTruthy()
    // The adopted flow polls on the host's reported interval, not a default.
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(b.onPollDeviceFlow).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('reports a failed repo read while staying connected', async () => {
    await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }),
      repos: async () => failed('rate limited'),
    })

    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(t('error', { message: 'rate limited' }))
  })

  it('shows the device code and verification link once a flow starts', async () => {
    const b = await connect()

    expect(b.onStartDeviceFlow).toHaveBeenCalledOnce()
    expect(screen.getByText(FLOW.userCode)).toBeTruthy()
    expect(screen.getByRole('link', { name: en['connecting.open'] }).getAttribute('href')).toBe(FLOW.verificationUri)
    expect(screen.getByText(en['connecting.pending'])).toBeTruthy()
  })

  it('reports a rejected device-flow start in the card alert', async () => {
    const b = await mount({ start: async () => failed('client id rejected') })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })

    expect(b.onStartDeviceFlow).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert').textContent).toBe(t('error', { message: 'client id rejected' }))
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
  })

  it('keeps polling on the reported interval while the flow is pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledTimes(2)
    expect(screen.getByText(en['connecting.pending'])).toBeTruthy()
  })

  it('polls at least once a second when GitHub reports no usable interval', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const injected = face({ start: async () => ok({ ...FLOW, intervalSeconds: 0 }) })
    await act(async () => render(<GithubSettingsSection {...{ ...injected, t } as unknown as GithubSettingsSectionProps} />))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })

    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })

    expect(injected.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('settles an authorized poll into the connected account and its repos', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'authorized', account: ACCOUNT }))
    b.onStatus.mockResolvedValue(ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }))
    b.onListRepos.mockResolvedValueOnce(ok<GithubListReposResult>({ repos: [PUBLIC_REPO] }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
    expect(screen.getByText('octocat/hello')).toBeTruthy()
    // The settlement is confirmed against the host, not taken from the poll.
    expect(b.onStatus).toHaveBeenCalledTimes(2)
    // The timer is torn down with the settled flow.
    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 3000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('settles an authorized poll that carries no account from the host status', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'authorized' }))
    b.onStatus.mockResolvedValue(ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
  })

  it('leaves no flow waiting when an authorized poll connected nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'authorized' }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    // The host reports no connection, so the card offers the action again
    // instead of waiting on a flow that is already spent.
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 3000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('backs off to the interval a pending poll demands', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'pending', retryInSeconds: 15 }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()

    // The old 5s cadence is abandoned: polling it keeps GitHub refusing.
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledTimes(2)
    expect(screen.getByText(en['connecting.pending'])).toBeTruthy()
  })

  it('returns to the connect action with an expiry notice when the flow expires', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'expired' }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByRole('alert').textContent).toBe(en['connecting.expired'])
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
  })

  it("reports a rejected device authorization with GitHub's reason", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'error', error: 'access_denied' }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByRole('alert').textContent).toBe(t('connecting.error', { message: 'access_denied' }))
  })

  it('reports an error phase that carries no reason', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(ok<GithubDevicePollResult>({ phase: 'error' }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByRole('alert').textContent).toBe(t('connecting.error', { message: '' }))
  })

  it('reports a failed poll and keeps the code the host still has in flight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    b.onPollDeviceFlow.mockResolvedValueOnce(failed('poll unavailable'))
    b.onStatus.mockResolvedValue(pendingStatus())

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByRole('alert').textContent).toBe('poll unavailable')
    expect(screen.getByText(FLOW.userCode)).toBeTruthy()
  })

  it('adopts the connection a failed poll lost the answer to', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    // The token reached the host; only the answer to this poll was lost.
    b.onPollDeviceFlow.mockResolvedValueOnce(failed('socket closed'))
    b.onStatus.mockResolvedValue(ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByText(`${en['connected.account']}: octocat`)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('socket closed')
  })

  it('returns to the connect action when the host no longer has the flow', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const b = await connect()
    // A host restart drops the in-flight flow: waiting for it can never settle.
    b.onPollDeviceFlow.mockResolvedValue(failed('no active device flow'))

    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })

    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('no active device flow')
    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 3000) })
    expect(b.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('disconnects back to the connect action', async () => {
    const b = await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }),
      repos: async () => ok<GithubListReposResult>({ repos: [PUBLIC_REPO] }),
    })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['disconnect.button'] })) })

    expect(b.onDisconnect).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
    expect(screen.queryByText('octocat/hello')).toBeNull()
  })

  it('keeps the connected view when a disconnect is rejected', async () => {
    await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }),
      disconnect: async () => failed('token locked'),
    })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['disconnect.button'] })) })

    expect(screen.getByRole('alert').textContent).toBe(t('error', { message: 'token locked' }))
    expect(screen.getByRole('button', { name: en['disconnect.button'] })).toBeTruthy()
  })

  it('drops every in-flight answer that arrives after unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const status = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onStatus']>>>()
    const start = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onStartDeviceFlow']>>>()
    const poll = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onPollDeviceFlow']>>>()
    const disconnect = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onDisconnect']>>>()

    // A status read still in flight at unmount.
    const reading = face({ status: async () => await status.promise })
    render(<GithubSettingsSection {...{ ...reading, t } as unknown as GithubSettingsSectionProps} />).unmount()
    await act(async () => { status.resolve(failed('late status')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A device-flow start still in flight at unmount.
    const starting = await mount({ start: async () => await start.promise })
    fireEvent.click(screen.getByRole('button', { name: en['connect.button'] }))
    starting.view.unmount()
    await act(async () => { start.resolve(failed('late start')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A poll still in flight at unmount, from a flow that did start.
    const polling = await mount({ poll: async () => await poll.promise })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(FLOW.intervalSeconds * 1000) })
    polling.view.unmount()
    await act(async () => { poll.resolve(failed('late poll')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A token check still in flight at unmount.
    const token = Promise.withResolvers<Awaited<ReturnType<GithubSettingsInjected['onConnectToken']>>>()
    const checking = await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: false, configured: false }),
      connectToken: async () => await token.promise,
    })
    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_live' } })
    fireEvent.click(screen.getByRole('button', { name: en['token.connect'] }))
    checking.view.unmount()
    await act(async () => { token.resolve(failed('late token')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A disconnect still in flight at unmount.
    const connected = await mount({
      status: async () => ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT }),
      disconnect: async () => await disconnect.promise,
    })
    fireEvent.click(screen.getByRole('button', { name: en['disconnect.button'] }))
    connected.view.unmount()
    await act(async () => { disconnect.resolve(failed('late disconnect')) })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
