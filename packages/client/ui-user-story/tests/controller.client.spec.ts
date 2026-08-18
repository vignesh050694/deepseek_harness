/**
 * UserStoryController: the browser-local object layer over the root-scoped
 * user-story store. One instance serves the whole surface, so these specs pin
 * the shared-list contract — a single session-less list read seeds the view,
 * concurrent loads collapse, a create re-reads the authoritative list, carrier
 * and transport failures settle as results without corrupting the view, and a
 * disposed controller stops publishing.
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  CreateUserStoryRequest, CreateUserStoryResult, UserStory, UserStoryId, UserStoryListResult,
} from '@deepseek-ai/dsh-user-story/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { UserStoryController } from '../src/client/controller.ts'
import type { UserStoryRemote } from '../src/client/slots.ts'

function story(overrides: Partial<UserStory> = {}): UserStory {
  return {
    id: 'us-1' as UserStoryId,
    title: 'Add login',
    priority: 'medium',
    status: 'open',
    createdAt: 1,
    ...overrides,
  }
}

/** A recording fake Remote whose answers are scripted per method. */
function fakeRemote(script: {
  list?: () => Promise<RemoteResult<UserStoryListResult>>
  create?: (request: CreateUserStoryRequest) => Promise<RemoteResult<CreateUserStoryResult>>
} = {}) {
  const calls: { method: 'list' | 'create'; request?: CreateUserStoryRequest }[] = []
  const remote: UserStoryRemote = {
    list: async () => {
      calls.push({ method: 'list' })
      return script.list === undefined
        ? Promise.resolve({ ok: true, value: { stories: [] } })
        : script.list()
    },
    create: async (request) => {
      calls.push({ method: 'create', request })
      return script.create === undefined
        ? Promise.resolve({ ok: true, value: { id: 'us-1' as UserStoryId } })
        : script.create(request)
    },
  }
  return { remote, calls }
}

describe('UserStoryController', () => {
  it('starts cold and seeds the ready view from one session-less list read', async () => {
    const seeded = story()
    const { remote, calls } = fakeRemote({
      list: () => Promise.resolve({ ok: true, value: { stories: [seeded] } }),
    })
    const controller = new UserStoryController(remote)

    expect(controller.getSnapshot()).toEqual({ status: 'cold', stories: [], error: null })
    await controller.ensure()

    expect(controller.getSnapshot()).toEqual({ status: 'ready', stories: [seeded], error: null })
    expect(calls).toEqual([{ method: 'list' }])
  })

  it('collapses concurrent loads onto one in-flight read', async () => {
    const { remote, calls } = fakeRemote()
    const controller = new UserStoryController(remote)

    await Promise.all([controller.ensure(), controller.ensure(), controller.refresh()])

    expect(calls).toEqual([{ method: 'list' }])
  })

  it('re-reads the authoritative list after a successful create and reports ok', async () => {
    const created = story({ id: 'us-2' as UserStoryId, title: 'Build dashboard' })
    const { remote, calls } = fakeRemote({
      list: () => Promise.resolve({ ok: true, value: { stories: [created] } }),
    })
    const controller = new UserStoryController(remote)

    const result = await controller.create({ title: 'Build dashboard', priority: 'high', status: 'open' })

    expect(result).toEqual({ ok: true })
    expect(calls.map(call => call.method)).toEqual(['create', 'list'])
    expect(calls[0]!.request).toEqual({ title: 'Build dashboard', priority: 'high', status: 'open' })
    expect(controller.getSnapshot().stories).toEqual([created])
  })

  it('surfaces a create carrier failure with the business code without loading', async () => {
    const { remote, calls } = fakeRemote({
      create: () => Promise.resolve({
        ok: false,
        error: { code: 'USER_STORY_INVALID_TITLE', message: 'the title is empty', details: {} },
      }),
    })
    const controller = new UserStoryController(remote)

    expect(await controller.create({ title: '' })).toEqual({
      ok: false,
      error: { code: 'USER_STORY_INVALID_TITLE', message: 'the title is empty' },
    })
    expect(calls.map(call => call.method)).toEqual(['create'])
    expect(controller.getSnapshot().status).toBe('cold')
  })

  it('settles a create transport throw as a transport result', async () => {
    const { remote } = fakeRemote({ create: () => Promise.reject(new Error('socket closed')) })
    const controller = new UserStoryController(remote)

    expect(await controller.create({ title: 'x' })).toEqual({
      ok: false,
      error: { code: 'transport', message: 'socket closed' },
    })
    expect(controller.getSnapshot().status).toBe('cold')
  })

  it('publishes an error view when the list read is rejected by the Host', async () => {
    const { remote } = fakeRemote({
      list: () => Promise.resolve({ ok: false, error: { code: 'boom', message: 'storage unavailable', details: {} } }),
    })
    const controller = new UserStoryController(remote)

    await controller.ensure()

    expect(controller.getSnapshot()).toEqual({ status: 'error', stories: [], error: 'storage unavailable' })
  })

  it('describes a list transport throw through the error-code table', async () => {
    const { remote } = fakeRemote({ list: () => Promise.reject(new Error('USER_STORY_INVALID_PRIORITY')) })
    const controller = new UserStoryController(remote)

    await controller.ensure()

    expect(controller.getSnapshot()).toEqual({
      status: 'error',
      stories: [],
      error: 'the story priority is invalid',
    })
  })

  it('falls back to the raw message for an unrecognized list failure', async () => {
    const { remote } = fakeRemote({ list: () => Promise.reject(new Error('something else')) })
    const controller = new UserStoryController(remote)

    await controller.ensure()

    expect(controller.getSnapshot().error).toBe('something else')
  })

  it('describes a non-Error list rejection with a stable message', async () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the non-Error rejection is the scenario under test.
    const { remote } = fakeRemote({ list: () => Promise.reject('socket string') })
    const controller = new UserStoryController(remote)

    await controller.ensure()

    expect(controller.getSnapshot()).toMatchObject({ status: 'error', error: 'user story list failed' })
  })

  it('recovers to ready on the next load after a list error', async () => {
    const seeded = story()
    let failing = true
    const { remote } = fakeRemote({
      list: () => failing
        ? Promise.resolve({ ok: false, error: { code: 'boom', message: 'nope', details: {} } })
        : Promise.resolve({ ok: true, value: { stories: [seeded] } }),
    })
    const controller = new UserStoryController(remote)

    await controller.refresh()
    expect(controller.getSnapshot().status).toBe('error')

    failing = false
    await controller.refresh()
    expect(controller.getSnapshot()).toEqual({ status: 'ready', stories: [seeded], error: null })
  })

  it('notifies subscribers on publication and stops after unsubscribe', async () => {
    const { remote } = fakeRemote()
    const controller = new UserStoryController(remote)
    const listener = vi.fn()
    const unsubscribe = controller.subscribe(listener)

    await controller.ensure()
    const seen = listener.mock.calls.length
    expect(seen).toBeGreaterThan(0)

    unsubscribe()
    await controller.refresh()
    expect(listener).toHaveBeenCalledTimes(seen)
  })

  it('contains a throwing subscriber at the observable boundary', async () => {
    const { remote } = fakeRemote()
    const controller = new UserStoryController(remote)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    controller.subscribe(() => { throw new Error('subscriber exploded') })
    const healthy = vi.fn()
    controller.subscribe(healthy)

    await controller.ensure()

    expect(healthy).toHaveBeenCalled()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('stops notifying once disposed and guards a late list settlement', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const { remote } = fakeRemote({
      list: async () => {
        await gate
        return { ok: true, value: { stories: [story()] } }
      },
    })
    const controller = new UserStoryController(remote)
    const pending = controller.ensure()
    const listener = vi.fn()
    controller.subscribe(listener)

    controller.dispose()
    release()
    await pending

    expect(listener).not.toHaveBeenCalled()
    expect(controller.getSnapshot().stories).toEqual([])
  })

  it('refuses no notification from a create admitted after disposal', async () => {
    const { remote, calls } = fakeRemote()
    const controller = new UserStoryController(remote)
    await controller.ensure()
    const listener = vi.fn()
    controller.subscribe(listener)

    controller.dispose()
    const before = calls.length
    expect(await controller.create({ title: 'late' })).toEqual({ ok: true })

    // The wire call already went out, but no subscriber is told the view moved.
    expect(calls).toHaveLength(before + 1)
    expect(listener).not.toHaveBeenCalled()
    expect(controller.getSnapshot().status).toBe('loading')
  })
})
