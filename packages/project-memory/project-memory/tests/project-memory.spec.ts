import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { setupHarness, TestProvider } from './helpers.ts'
import type { TestHarness } from './helpers.ts'

const WORKSPACE = 'ws-1' as WorkspaceId

let harness: TestHarness | undefined
afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

/** Compose the runtime with one registered workspace and one summarizer. */
async function withProvider(): Promise<{ harness: TestHarness; provider: TestProvider }> {
  const created = await setupHarness()
  harness = created
  created.workspaces.add(WORKSPACE, '/tmp/workspace')
  const provider = new TestProvider()
  created.memory.registerProvider(provider)
  return { harness: created, provider }
}

describe('project memory refresh', () => {
  it('generates, stores, and announces the first digest', async () => {
    const { harness: h, provider } = await withProvider()
    const changes: Array<{ regenerated: boolean }> = []
    h.ctx.on('project-memory/changed', payload => void changes.push({ regenerated: payload.regenerated }))

    const result = await h.memory.refresh(WORKSPACE, { reason: 'initial' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.regenerated).toBe(true)
    expect(result.value.digest.digest).toBe('# Project')
    expect(result.value.digest.status).toBe('ok')
    expect(result.value.digest.totalFiles).toBe(3)
    expect(h.memory.get(WORKSPACE)?.scanFingerprint).toBe('scan-1')
    expect(changes).toEqual([{ regenerated: true }])
    expect(provider.generateCalls).toBe(1)
  })

  it('skips the summarizer when the scan identity is unchanged, moving only checkedAt', async () => {
    const { harness: h, provider } = await withProvider()
    const first = await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    expect(first.ok).toBe(true)
    const generatedAt = h.memory.get(WORKSPACE)?.generatedAt

    const second = await h.memory.refresh(WORKSPACE, { reason: 'scheduled' })

    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.regenerated).toBe(false)
    expect(provider.generateCalls).toBe(1)
    expect(h.memory.get(WORKSPACE)?.generatedAt).toBe(generatedAt)
    expect(h.memory.get(WORKSPACE)?.checkedAt).not.toBe(undefined)
  })

  it('regenerates when the scan identity changes', async () => {
    const { harness: h, provider } = await withProvider()
    provider.scans = [{ value: 'scan-1', totalFiles: 3 }, { value: 'scan-2', totalFiles: 9 }]
    await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    provider.draft = { digest: '# Changed', status: 'ok', sampledFiles: 5 }

    const result = await h.memory.refresh(WORKSPACE, { reason: 'scheduled' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.regenerated).toBe(true)
    expect(result.value.digest.digest).toBe('# Changed')
    expect(result.value.digest.totalFiles).toBe(9)
    expect(provider.generateCalls).toBe(2)
  })

  it('leaves a stored digest untouched when generation fails', async () => {
    const { harness: h, provider } = await withProvider()
    provider.scans = [{ value: 'scan-1', totalFiles: 3 }, { value: 'scan-2', totalFiles: 3 }]
    await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    provider.generateError = new Error('model unavailable')

    const result = await h.memory.refresh(WORKSPACE, { reason: 'scheduled' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('generate-failed')
    expect(result.error.message).toContain('model unavailable')
    expect(h.memory.get(WORKSPACE)?.digest).toBe('# Project')
    expect(h.memory.get(WORKSPACE)?.scanFingerprint).toBe('scan-1')
  })

  it('stores an empty workspace as a real answer', async () => {
    const { harness: h, provider } = await withProvider()
    provider.draft = { digest: 'Empty workspace. No source code detected.', status: 'empty', sampledFiles: 0 }
    provider.scans = [{ value: 'scan-empty', totalFiles: 0 }]

    const result = await h.memory.refresh(WORKSPACE, { reason: 'initial' })

    expect(result.ok).toBe(true)
    expect(h.memory.get(WORKSPACE)?.status).toBe('empty')
    expect(h.memory.get(WORKSPACE)?.sampledFiles).toBe(0)
  })

  it('joins a refresh already in flight instead of scanning twice', async () => {
    const { harness: h, provider } = await withProvider()
    let release = (): void => {}
    provider.gate = new Promise<void>((resolve) => { release = resolve })

    const first = h.memory.refresh(WORKSPACE, { reason: 'manual' })
    const second = h.memory.refresh(WORKSPACE, { reason: 'scheduled' })
    release()
    const [a, b] = await Promise.all([first, second])

    expect(a).toBe(b)
    expect(provider.scanCalls).toBe(1)
    expect(provider.generateCalls).toBe(1)
  })

  it('refuses an unregistered workspace and an uncomposed summarizer', async () => {
    const created = await setupHarness()
    harness = created
    const missing = await created.memory.refresh('ws-absent' as WorkspaceId, { reason: 'manual' })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('workspace-not-found')

    created.workspaces.add(WORKSPACE, '/tmp/workspace')
    const providerless = await created.memory.refresh(WORKSPACE, { reason: 'manual' })
    expect(providerless.ok).toBe(false)
    if (!providerless.ok) expect(providerless.error.code).toBe('provider-unavailable')
  })
})

describe('project memory provider registration', () => {
  it('refuses a second summarizer', async () => {
    const { harness: h } = await withProvider()
    expect(() => h.memory.registerProvider(new TestProvider())).toThrow(/already registered/)
  })

  it('releases the registration with its fiber, so a later one is accepted', async () => {
    const created = await setupHarness()
    harness = created
    created.workspaces.add(WORKSPACE, '/tmp/workspace')
    const dispose = created.memory.registerProvider(new TestProvider())
    dispose()

    expect(() => created.memory.registerProvider(new TestProvider())).not.toThrow()
    const result = await created.memory.refresh(WORKSPACE, { reason: 'manual' })
    expect(result.ok).toBe(true)
  })
})

describe('project memory remote surface', () => {
  it('reads a stored digest, absence as null, and an unknown workspace as a refusal', async () => {
    const { harness: h } = await withProvider()
    const empty = await h.memory.read(WORKSPACE)
    expect(empty).toEqual({ ok: true, value: null })

    await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    const present = await h.memory.read(WORKSPACE)
    expect(present.ok).toBe(true)
    if (present.ok) expect(present.value?.digest).toBe('# Project')

    const unknown = await h.memory.read('ws-absent' as WorkspaceId)
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.error.code).toBe('workspace-not-found')
  })

  it('refreshes on request from a browser client', async () => {
    const { harness: h, provider } = await withProvider()
    const result = await h.memory.refreshRemote(WORKSPACE)
    expect(result.ok).toBe(true)
    expect(provider.generateCalls).toBe(1)
  })
})

describe('project memory hand-edited saves', () => {
  it('stores a person\'s text and marks it user-authored', async () => {
    const { harness: h } = await withProvider()
    const changes: Array<{ regenerated: boolean }> = []
    h.ctx.on('project-memory/changed', payload => void changes.push({ regenerated: payload.regenerated }))

    const result = await h.memory.save(WORKSPACE, '# Written by hand')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.digest).toBe('# Written by hand')
    expect(result.value.source).toBe('user')
    expect(result.value.status).toBe('ok')
    expect(h.memory.get(WORKSPACE)?.digest).toBe('# Written by hand')
    expect(changes).toEqual([{ regenerated: false }])
  })

  it('carries the scan fingerprint and file counts forward across an edit', async () => {
    const { harness: h } = await withProvider()
    await h.memory.refresh(WORKSPACE, { reason: 'initial' })

    await h.memory.save(WORKSPACE, '# Edited')

    const stored = h.memory.get(WORKSPACE)
    expect(stored?.scanFingerprint).toBe('scan-1')
    expect(stored?.totalFiles).toBe(3)
    expect(stored?.sampledFiles).toBe(3)
  })

  it('records blank text as the empty answer rather than a missing digest', async () => {
    const { harness: h } = await withProvider()

    const result = await h.memory.save(WORKSPACE, '   ')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.status).toBe('empty')
    expect(h.memory.get(WORKSPACE)).toBeDefined()
  })

  it('refuses a save for an unregistered workspace', async () => {
    const { harness: h } = await withProvider()

    const result = await h.memory.save('ws-absent' as WorkspaceId, '# Nope')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('workspace-not-found')
  })

  it('leaves a hand-edited digest alone on a scheduled sweep, without scanning', async () => {
    const { harness: h, provider } = await withProvider()
    await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    await h.memory.save(WORKSPACE, '# Written by hand')
    provider.scans = [{ value: 'scan-2', totalFiles: 9 }]
    const scansBefore = provider.scanCalls

    const result = await h.memory.refresh(WORKSPACE, { reason: 'scheduled' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.regenerated).toBe(false)
    expect(result.value.digest.digest).toBe('# Written by hand')
    // The guard sits before the scan, so an edited workspace costs a sweep nothing.
    expect(provider.scanCalls).toBe(scansBefore)
    expect(provider.generateCalls).toBe(1)
  })

  it('replaces a hand-edited digest when a person asks for a manual regeneration', async () => {
    const { harness: h, provider } = await withProvider()
    await h.memory.refresh(WORKSPACE, { reason: 'initial' })
    await h.memory.save(WORKSPACE, '# Written by hand')
    provider.scans = [{ value: 'scan-2', totalFiles: 9 }]
    provider.draft = { digest: '# Regenerated', status: 'ok', sampledFiles: 9 }

    const result = await h.memory.refresh(WORKSPACE, { reason: 'manual' })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.regenerated).toBe(true)
    expect(result.value.digest.digest).toBe('# Regenerated')
    expect(result.value.digest.source).toBe('generated')
  })

  it('keeps a save that lands while a scheduled summarizer is still running', async () => {
    const { harness: h, provider } = await withProvider()
    let release = (): void => {}
    provider.gate = new Promise<void>((resolve) => { release = resolve })
    provider.draft = { digest: '# Regenerated', status: 'ok', sampledFiles: 9 }

    const sweep = h.memory.refresh(WORKSPACE, { reason: 'scheduled' })
    const saved = h.memory.save(WORKSPACE, '# Written by hand')
    release()
    const [sweepResult] = await Promise.all([sweep, saved])

    // The commit-point re-check sees the person's text and declines to write over it.
    expect(sweepResult.ok).toBe(true)
    expect(h.memory.get(WORKSPACE)?.digest).toBe('# Written by hand')
    expect(h.memory.get(WORKSPACE)?.source).toBe('user')
  })
})
