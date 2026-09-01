/**
 * The two pieces of the story surface that hold behavior rather than markup:
 * the run controller's polling and refusal handling, and the diff reader that
 * turns real `git diff` output into rendered lines.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import { StoryRunController, isAdvancing } from '../src/client/story-run-controller.ts'
import type { StoryRunRemote } from '../src/client/slots.ts'
import { diffTotals, parseUnifiedDiff } from '../src/client/diff.ts'

function run(overrides: Partial<Omit<StoryRun, 'id'>> & { id?: string } = {}): StoryRun {
  return {
    id: 'run-1',
    projectId: 'proj-1',
    storyId: 'story-1',
    phase: 'planning',
    clarifications: [],
    reviews: [],
    events: [],
    sessions: {},
    startedAt: 1000,
    updatedAt: 1000,
    ...overrides,
  } as StoryRun
}

function fakeRemote(script: Partial<StoryRunRemote> = {}): {
  remote: StoryRunRemote
  calls: string[]
} {
  const calls: string[] = []
  const remote: StoryRunRemote = {
    list: async (request) => {
      calls.push('list')
      return script.list ? await script.list(request) : { ok: true, value: { runs: [] } }
    },
    get: async (request) => {
      calls.push('get')
      return script.get ? await script.get(request) : { ok: true, value: {} }
    },
    start: async (request) => {
      calls.push('start')
      return script.start ? await script.start(request) : { ok: true, value: { run: run() } }
    },
    answer: async (request) => {
      calls.push('answer')
      return script.answer ? await script.answer(request) : { ok: true, value: { run: run() } }
    },
    cancel: async (request) => {
      calls.push('cancel')
      return script.cancel ? await script.cancel(request) : { ok: true, value: { run: run() } }
    },
  }
  return { remote, calls }
}

describe('StoryRunController', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('keeps only the newest run of each story', async () => {
    const { remote } = fakeRemote({
      list: async () => ({
        ok: true,
        value: {
          runs: [
            run({ id: 'old', storyId: 'story-1', startedAt: 1000, phase: 'failed' }),
            run({ id: 'new', storyId: 'story-1', startedAt: 2000, phase: 'done' }),
          ],
        },
      }),
    })
    const controller = new StoryRunController(remote)
    controller.open('proj-1')
    await vi.runOnlyPendingTimersAsync()

    expect(controller.runFor('story-1')?.id).toBe('new')
    controller.dispose()
  })

  it('polls while a run is advancing and stops once none is', async () => {
    let phase: StoryRun['phase'] = 'coding'
    const { remote, calls } = fakeRemote({
      list: async () => ({ ok: true, value: { runs: [run({ phase })] } }),
    })
    const controller = new StoryRunController(remote, 1000)
    controller.open('proj-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.filter(call => call === 'list')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.filter(call => call === 'list')).toHaveLength(2)

    // A run parked on a person is NOT advancing: the surface itself will submit
    // the answers, so polling would learn nothing.
    phase = 'clarifying'
    await vi.advanceTimersByTimeAsync(1000)
    const settled = calls.filter(call => call === 'list').length
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls.filter(call => call === 'list')).toHaveLength(settled)
    controller.dispose()
  })

  it('reports the host refusal message rather than a generic failure', async () => {
    const { remote } = fakeRemote({
      start: async () => ({
        ok: false,
        error: { code: 'STORY_RUN_NO_SANDBOX', message: 'no sandbox is configured', details: {} },
      }),
    })
    const controller = new StoryRunController(remote)
    controller.open('proj-1')
    const result = await controller.start('proj-1', 'story-1')

    // The wire error's `details` must not reach the surface: the declared
    // outcome is a code and a message.
    expect(result).toStrictEqual({
      ok: false,
      error: { code: 'STORY_RUN_NO_SANDBOX', message: 'no sandbox is configured' },
    })
    controller.dispose()
  })

  it('refuses every verb when the pipeline is not composed', async () => {
    const controller = new StoryRunController(undefined)
    controller.open('proj-1')
    const result = await controller.start('proj-1', 'story-1')

    expect(result.ok).toBe(false)
    expect(result.ok ? undefined : result.error.code).toBe('NO_REMOTE')
    controller.dispose()
  })

  it('classifies which phases are still being advanced by the host', () => {
    expect(isAdvancing(run({ phase: 'coding' }))).toBe(true)
    expect(isAdvancing(run({ phase: 'clarifying' }))).toBe(false)
    expect(isAdvancing(run({ phase: 'done' }))).toBe(false)
    expect(isAdvancing(run({ phase: 'failed' }))).toBe(false)
  })
})

describe('parseUnifiedDiff', () => {
  it('numbers both sides of a modified file from its hunk header', () => {
    const [file] = parseUnifiedDiff([
      'diff --git a/src/add.js b/src/add.js',
      'index 1234567..89abcde 100644',
      '--- a/src/add.js',
      '+++ b/src/add.js',
      '@@ -1,3 +1,3 @@',
      ' function add(a, b) {',
      '-  return a - b',
      '+  return a + b',
      ' }',
    ].join('\n'))

    expect(file?.path).toBe('src/add.js')
    expect(file?.status).toBe('modified')
    expect(file?.additions).toBe(1)
    expect(file?.deletions).toBe(1)
    const added = file?.lines.find(line => line.kind === 'add')
    expect(added?.newLine).toBe(2)
    expect(added?.oldLine).toBeUndefined()
  })

  it('reads the added and deleted markers off the file header', () => {
    const files = parseUnifiedDiff([
      'diff --git a/new.ts b/new.ts',
      'new file mode 100644',
      '@@ -0,0 +1,1 @@',
      '+export const x = 1',
      'diff --git a/gone.ts b/gone.ts',
      'deleted file mode 100644',
      '@@ -1,1 +0,0 @@',
      '-export const y = 2',
    ].join('\n'))

    expect(files.map(file => file.status)).toStrictEqual(['added', 'deleted'])
    expect(diffTotals(files)).toStrictEqual({ additions: 1, deletions: 1 })
  })

  it('yields nothing for an empty diff rather than an invented file', () => {
    expect(parseUnifiedDiff('')).toStrictEqual([])
    expect(parseUnifiedDiff('   \n  ')).toStrictEqual([])
  })
})
