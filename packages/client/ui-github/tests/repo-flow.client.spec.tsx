// @vitest-environment jsdom
/**
 * The repository chooser occupant, driven through the owner conversation
 * ui-workspace holds with it: it connects an account when none is, lists and
 * filters what that account can see, clones the chosen repository, and hands
 * the working copy back. Every refusal a person can answer by choosing again
 * stays in the dialog; only a connection it cannot read reaches the owner's
 * error arm. The refresh arm reports once per request so the row can raise
 * another.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  GithubAccount, GithubConnectionStatus, GithubDeviceFlowStart, GithubDevicePollResult,
  GithubListReposResult, GithubRepo,
} from '@deepseek-ai/dsh-github/client'
import type { RepoFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { GithubRepoFlow } from '../src/client/GithubRepoFlow.tsx'
import type { GithubRepoFlowProps } from '../src/client/GithubRepoFlow.tsx'
import { en, type GithubKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** The bound translator the slot system passes in, with `{key}` interpolation. */
const t = ((key: GithubKey, values?: Record<string, string>): string =>
  Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])
) as GithubRepoFlowProps['t']

const ACCOUNT: GithubAccount = { login: 'octocat', htmlUrl: 'https://github.com/octocat' }
const FLOW: GithubDeviceFlowStart = {
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device',
  expiresInSeconds: 900,
  intervalSeconds: 5,
}
const HELLO: GithubRepo = {
  fullName: 'octocat/hello',
  name: 'hello',
  owner: 'octocat',
  description: 'greeting service',
  cloneUrl: 'https://github.com/octocat/hello.git',
  defaultBranch: 'main',
  isPrivate: false,
}
/** A private repository that carries no description, the other rendering arm. */
const SECRET: GithubRepo = (() => {
  const { description: _drop, ...rest } = HELLO
  return { ...rest, fullName: 'aardvark/secret', name: 'secret', isPrivate: true }
})()

/** A resolved Remote success, in the envelope the client face returns. */
const ok = <T,>(value: T) => ({ ok: true as const, value })
/** A rejected Remote call, in the envelope the client face returns. */
const failed = (message: string) => ({ ok: false as const, error: { code: 'REMOTE_ERROR', message, details: {} } })

const CONNECTED = ok<GithubConnectionStatus>({ connected: true, account: ACCOUNT })
const DISCONNECTED = ok<GithubConnectionStatus>({ connected: false, configured: true })
const UNCONFIGURED = ok<GithubConnectionStatus>({ connected: false, configured: false })

interface Script {
  status?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onStatus']>>>
  start?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onStartDeviceFlow']>>>
  poll?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onPollDeviceFlow']>>>
  connectToken?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onConnectToken']>>>
  repos?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onListRepos']>>>
  provision?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onProvision']>>>
  pull?: () => Promise<Awaited<ReturnType<GithubRepoFlowProps['onPull']>>>
}

/** Owner state the surface would hold, plus the injected Remote face. */
function harness(script: Script = {}, owner: Partial<RepoFlowOwnerProps> = {}) {
  const face = {
    onStatus: vi.fn(script.status ?? (async () => CONNECTED)),
    onStartDeviceFlow: vi.fn(script.start ?? (async () => ok(FLOW))),
    onPollDeviceFlow: vi.fn(script.poll ?? (async () => ok<GithubDevicePollResult>({ phase: 'pending' }))),
    onConnectToken: vi.fn(script.connectToken ?? (async () => ok({ account: ACCOUNT }))),
    onListRepos: vi.fn(script.repos ?? (async () => ok<GithubListReposResult>({ repos: [HELLO, SECRET] }))),
    onProvision: vi.fn(script.provision ?? (async () => ok({
      fullName: 'octocat/hello',
      path: '/repos/octocat/hello',
      remoteUrl: 'https://github.com/octocat/hello.git',
      defaultBranch: 'main',
    }))),
    onPull: vi.fn(script.pull ?? (async () => ok({ fullName: 'octocat/hello', path: '/repos/octocat/hello', branch: 'main' }))),
  }
  const callbacks = {
    onProvisioned: vi.fn(),
    onPulled: vi.fn(),
    onCancel: vi.fn(),
    onError: vi.fn(),
  }
  const props = (over: Partial<RepoFlowOwnerProps> = {}): GithubRepoFlowProps => ({
    open: true,
    busy: false,
    pull: null,
    ...callbacks,
    ...owner,
    ...over,
    ...face,
    t,
  })
  return { face, callbacks, props }
}

/** Render the occupant and settle its opening reads. */
async function mount(script: Script = {}, owner: Partial<RepoFlowOwnerProps> = {}) {
  const bench = harness(script, owner)
  const view = await act(async () => render(<GithubRepoFlow {...bench.props()} />))
  return {
    ...bench,
    view,
    /** Re-render with a changed owner share (the surface's only side channel). */
    update: async (over: Partial<RepoFlowOwnerProps>) => {
      await act(async () => { view.rerender(<GithubRepoFlow {...bench.props(over)} />) })
    },
  }
}

/** Select one repository row by its identity. */
function select(fullName: string): void {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(fullName) }))
}

describe('GithubRepoFlow', () => {
  it('renders nothing until the owner requests an interaction', async () => {
    const b = await mount({}, { open: false })
    expect(b.view.container.querySelector('[role="dialog"]')).toBeNull()
    expect(b.face.onStatus).not.toHaveBeenCalled()
  })

  it('lists the connected account repositories with their visibility and description', async () => {
    const b = await mount()
    expect(b.face.onStatus).toHaveBeenCalledOnce()
    expect(b.face.onListRepos).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog', { name: en['repos.dialog'] })).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('greeting service')).toBeTruthy()
    expect(screen.getAllByText(en['repos.private'])).toHaveLength(1)
  })

  it('filters by identity and description, and reports an empty result apart from an empty account', async () => {
    await mount()
    fireEvent.change(screen.getByLabelText(en['repos.filter']), { target: { value: 'SECRET' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)

    fireEvent.change(screen.getByLabelText(en['repos.filter']), { target: { value: 'greeting' } })
    expect(screen.getByText('octocat/hello')).toBeTruthy()

    fireEvent.change(screen.getByLabelText(en['repos.filter']), { target: { value: 'nothing here' } })
    expect(screen.getByText(en['repos.noMatches'])).toBeTruthy()

    cleanup()
    await mount({ repos: async () => ok<GithubListReposResult>({ repos: [] }) })
    expect(screen.getByText(en['repos.empty'])).toBeTruthy()
  })

  it('orders by name on request and by GitHub arrival order otherwise', async () => {
    await mount()
    const names = () => screen.getAllByRole('listitem').map(row => row.querySelector('span')?.textContent)
    expect(names()).toEqual(['octocat/hello', 'aardvark/secret'])

    fireEvent.change(screen.getByLabelText(en['repos.order']), { target: { value: 'name' } })
    expect(names()).toEqual(['aardvark/secret', 'octocat/hello'])

    fireEvent.change(screen.getByLabelText(en['repos.order']), { target: { value: 'updated' } })
    expect(names()).toEqual(['octocat/hello', 'aardvark/secret'])
  })

  it('clones the selected repository and hands the working copy to the owner', async () => {
    const b = await mount()
    // Nothing is chosen yet, so there is nothing to create.
    expect(screen.getByRole('button', { name: en['repos.create'] }).hasAttribute('disabled')).toBe(true)

    select('octocat/hello')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['repos.create'] })) })

    expect(b.face.onProvision).toHaveBeenCalledWith({ fullName: 'octocat/hello' })
    expect(b.callbacks.onProvisioned).toHaveBeenCalledWith({
      path: '/repos/octocat/hello',
      fullName: 'octocat/hello',
      remoteUrl: 'https://github.com/octocat/hello.git',
      defaultBranch: 'main',
    })
  })

  it('reports the clone in progress while git runs', async () => {
    const provision = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onProvision']>>>()
    const b = await mount({ provision: async () => await provision.promise })
    select('octocat/hello')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['repos.create'] })) })

    expect(screen.getByRole('status').textContent).toBe(t('repos.cloning', { name: 'octocat/hello' }))
    // Nothing else may start while the clone runs.
    expect(screen.getByRole('button', { name: en['repos.create'] }).hasAttribute('disabled')).toBe(true)

    await act(async () => {
      provision.resolve(ok({
        fullName: 'octocat/hello',
        path: '/repos/octocat/hello',
        remoteUrl: 'https://github.com/octocat/hello.git',
        defaultBranch: 'main',
      }))
      await provision.promise
    })
    expect(b.callbacks.onProvisioned).toHaveBeenCalledOnce()
  })

  it('reports the token check in progress while GitHub validates it', async () => {
    const connect = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onConnectToken']>>>()
    await mount({ status: async () => UNCONFIGURED, connectToken: async () => await connect.promise })
    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_live' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['token.connect'] })) })

    expect(screen.getByRole('status').textContent).toBe(en['repos.connecting'])
    await act(async () => {
      connect.resolve(ok({ account: ACCOUNT }))
      await connect.promise
    })
  })

  it('drops every in-flight answer that arrives after unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const status = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onStatus']>>>()
    const repos = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onListRepos']>>>()
    const start = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onStartDeviceFlow']>>>()
    const connectToken = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onConnectToken']>>>()
    const provision = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onProvision']>>>()
    const pull = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onPull']>>>()

    // A status read still in flight at unmount.
    const reading = harness({ status: async () => await status.promise })
    render(<GithubRepoFlow {...reading.props()} />).unmount()
    await act(async () => { status.resolve(failed('late status')) })
    expect(reading.callbacks.onError).not.toHaveBeenCalled()

    // A repository listing still in flight at unmount: the status read has to
    // land first, or the listing is never reached at all.
    const listing = harness({ repos: async () => await repos.promise })
    const listingView = render(<GithubRepoFlow {...listing.props()} />)
    await act(async () => { await Promise.resolve() })
    listingView.unmount()
    await act(async () => { repos.resolve(failed('late repos')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A device-flow start still in flight at unmount.
    const starting = await mount({ status: async () => DISCONNECTED, start: async () => await start.promise })
    fireEvent.click(screen.getByRole('button', { name: en['connect.button'] }))
    starting.view.unmount()
    await act(async () => { start.resolve(failed('late start')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A token check still in flight at unmount.
    const checking = await mount({ status: async () => UNCONFIGURED, connectToken: async () => await connectToken.promise })
    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_live' } })
    fireEvent.click(screen.getByRole('button', { name: en['token.connect'] }))
    checking.view.unmount()
    await act(async () => { connectToken.resolve(failed('late token')) })
    expect(screen.queryByRole('alert')).toBeNull()

    // A clone still in flight at unmount.
    const cloning = await mount({ provision: async () => await provision.promise })
    select('octocat/hello')
    fireEvent.click(screen.getByRole('button', { name: en['repos.create'] }))
    cloning.view.unmount()
    await act(async () => { provision.resolve(failed('late clone')) })
    expect(cloning.callbacks.onProvisioned).not.toHaveBeenCalled()

    // A refresh still in flight at unmount.
    const pulling = await mount({ pull: async () => await pull.promise }, { open: false })
    await pulling.update({ open: false, pull: { fullName: 'octocat/hello', path: '/repos/octocat/hello' } })
    pulling.view.unmount()
    await act(async () => { pull.resolve(failed('late pull')) })
    expect(pulling.callbacks.onPulled).not.toHaveBeenCalled()
  })

  it('holds the create action while the owner adopts a provisioned copy', async () => {
    await mount({}, { busy: true })
    select('octocat/hello')
    expect(screen.getByRole('button', { name: en['repos.create'] }).hasAttribute('disabled')).toBe(true)
  })

  it('keeps the list up with the reason when a clone is refused', async () => {
    const b = await mount({
      provision: async () => failed('A folder named "hello" already exists at "/repos/octocat/hello"'),
    })
    select('octocat/hello')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['repos.create'] })) })

    expect(screen.getByRole('alert').textContent).toBe('A folder named "hello" already exists at "/repos/octocat/hello"')
    // Choosing a different repository is the answer, so the list stays.
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(b.callbacks.onProvisioned).not.toHaveBeenCalled()
  })

  it('reports a failed listing in the dialog', async () => {
    const b = await mount({ repos: async () => failed('rate limited') })
    expect(screen.getByRole('alert').textContent).toBe('rate limited')
    expect(b.callbacks.onError).not.toHaveBeenCalled()
  })

  it('hands an unreadable connection to the owner error surface', async () => {
    const b = await mount({ status: async () => failed('gateway down') })
    expect(b.callbacks.onError).toHaveBeenCalledWith('gateway down')
    expect(b.view.container.querySelector('ul')).toBeNull()
  })

  it('dismisses through the owner cancel arm', async () => {
    const b = await mount()
    fireEvent.click(screen.getByRole('button', { name: en['repos.cancel'] }))
    expect(b.callbacks.onCancel).toHaveBeenCalledOnce()
  })

  it('offers both connect routes while disconnected, and only the token route without an OAuth App', async () => {
    await mount({ status: async () => DISCONNECTED })
    expect(screen.getByRole('button', { name: en['connect.button'] })).toBeTruthy()
    expect(screen.getByLabelText(en['token.label'])).toBeTruthy()

    cleanup()
    await mount({ status: async () => UNCONFIGURED })
    expect(screen.queryByRole('button', { name: en['connect.button'] })).toBeNull()
    expect(screen.getByText(en.unconfigured)).toBeTruthy()
    expect(screen.getByLabelText(en['token.label'])).toBeTruthy()
  })

  it('connects a pasted token and lists what the account can see', async () => {
    let reads = 0
    const b = await mount({
      status: async () => {
        reads += 1
        return reads === 1 ? UNCONFIGURED : CONNECTED
      },
    })
    expect(screen.getByRole('button', { name: en['token.connect'] }).hasAttribute('disabled')).toBe(true)

    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_live' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['token.connect'] })) })

    expect(b.face.onConnectToken).toHaveBeenCalledWith({ token: 'ghp_live' })
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('reports a refused token in the dialog and stays on the connect step', async () => {
    const b = await mount({
      status: async () => UNCONFIGURED,
      connectToken: async () => failed('GitHub rejected this token'),
    })
    fireEvent.change(screen.getByLabelText(en['token.label']), { target: { value: 'ghp_typo' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['token.connect'] })) })

    expect(screen.getByRole('alert').textContent).toBe('GitHub rejected this token')
    expect(screen.getByLabelText(en['token.label'])).toBeTruthy()
    expect(b.face.onListRepos).not.toHaveBeenCalled()
  })

  it('shows the device code, then lists on authorization', async () => {
    vi.useFakeTimers()
    let reads = 0
    let polls = 0
    const bench = harness({
      status: async () => {
        reads += 1
        return reads === 1 ? DISCONNECTED : CONNECTED
      },
      poll: async () => {
        polls += 1
        return polls === 1
          ? ok<GithubDevicePollResult>({ phase: 'pending' })
          : ok<GithubDevicePollResult>({ phase: 'authorized', account: ACCOUNT })
      },
    })
    const view = render(<GithubRepoFlow {...bench.props()} />)
    await act(async () => { await Promise.resolve() })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
    expect(screen.getByText(FLOW.userCode)).toBeTruthy()
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe(FLOW.verificationUri)

    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(bench.face.onPollDeviceFlow).toHaveBeenCalledOnce()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })

    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('reports a device flow the host refused to start', async () => {
    const b = await mount({ status: async () => DISCONNECTED, start: async () => failed('device flow disabled') })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
    expect(screen.getByRole('alert').textContent).toBe('device flow disabled')
    expect(b.face.onPollDeviceFlow).not.toHaveBeenCalled()
  })

  it('adopts a flow the host already had in flight', async () => {
    vi.useFakeTimers()
    const bench = harness({
      status: async () => ok<GithubConnectionStatus>({
        connected: false,
        configured: true,
        deviceUserCode: 'WXYZ-9876',
        deviceVerificationUri: FLOW.verificationUri,
        deviceExpiresInSeconds: 120,
        deviceIntervalSeconds: 7,
      }),
    })
    render(<GithubRepoFlow {...bench.props()} />)
    await act(async () => { await Promise.resolve() })

    expect(screen.getByText('WXYZ-9876')).toBeTruthy()
    expect(bench.face.onStartDeviceFlow).not.toHaveBeenCalled()
    // The adopted interval is the host's, not this surface's default.
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(bench.face.onPollDeviceFlow).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(bench.face.onPollDeviceFlow).toHaveBeenCalledOnce()
  })

  it('reports an expired flow, a rejected flow, and a lost poll', async () => {
    for (const [poll, expected] of [
      [ok<GithubDevicePollResult>({ phase: 'expired' }), en['connecting.expired']],
      [ok<GithubDevicePollResult>({ phase: 'error', error: 'access_denied' }), t('connecting.error', { message: 'access_denied' })],
      [failed('socket closed'), 'socket closed'],
    ] as const) {
      vi.useFakeTimers()
      const bench = harness({ status: async () => DISCONNECTED, poll: async () => poll })
      render(<GithubRepoFlow {...bench.props()} />)
      await act(async () => { await Promise.resolve() })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })

      expect(screen.getByRole('alert').textContent).toBe(expected)
      cleanup()
      vi.useRealTimers()
    }
  })

  it('reports an authorized flow the host could not name an account for', async () => {
    vi.useFakeTimers()
    let reads = 0
    const bench = harness({
      status: async () => {
        reads += 1
        return reads <= 2 ? DISCONNECTED : CONNECTED
      },
      poll: async () => ok<GithubDevicePollResult>({ phase: 'authorized' }),
    })
    render(<GithubRepoFlow {...bench.props()} />)
    await act(async () => { await Promise.resolve() })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['connect.button'] })) })
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })

    // The host status decides what the settled flow means; the second read
    // still reported disconnected, so the connect step stays.
    expect(bench.face.onStatus).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText(en['token.label'])).toBeTruthy()
  })

  it('runs a requested refresh and reports it settled once', async () => {
    const b = await mount({}, { open: false })
    await b.update({ open: false, pull: { fullName: 'octocat/hello', path: '/repos/octocat/hello' } })

    expect(b.face.onPull).toHaveBeenCalledWith({ fullName: 'octocat/hello', path: '/repos/octocat/hello' })
    expect(b.callbacks.onPulled).toHaveBeenCalledOnce()
    // A successful refresh has nothing left to say.
    expect(b.view.container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps a failed refresh readable until it is dismissed', async () => {
    const b = await mount({ pull: async () => failed('git pull failed: not a fast-forward') }, { open: false })
    await b.update({ open: false, pull: { fullName: 'octocat/hello', path: '/repos/octocat/hello' } })

    expect(b.callbacks.onPulled).toHaveBeenCalledOnce()
    expect(screen.getByRole('alert').textContent).toBe('git pull failed: not a fast-forward')

    fireEvent.click(screen.getByRole('button', { name: en['pull.dismiss'] }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the refresh in progress while git runs', async () => {
    const pull = Promise.withResolvers<Awaited<ReturnType<GithubRepoFlowProps['onPull']>>>()
    const b = await mount({ pull: async () => await pull.promise }, { open: false })
    await b.update({ open: false, pull: { fullName: 'octocat/hello', path: '/repos/octocat/hello' } })

    expect(screen.getByRole('status').textContent).toBe(en['pull.running'])
    await act(async () => {
      pull.resolve(ok({ fullName: 'octocat/hello', path: '/repos/octocat/hello', branch: 'main' }))
      await pull.promise
    })
    expect(b.callbacks.onPulled).toHaveBeenCalledOnce()
  })
})
