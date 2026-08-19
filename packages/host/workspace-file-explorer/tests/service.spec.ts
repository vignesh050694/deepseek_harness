/** Behavior of the workspace file explorer service over a real temporary directory tree. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import WorkspaceFileExplorer, { FileExplorerError } from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { WorkspaceId, WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'

let root: string
let explorer: WorkspaceFileExplorer
let dispose: () => Promise<void>
let workspaceId: WorkspaceId

/**
 * Mount one isolated explorer over the shared temporary tree. Each mount owns
 * its own Context because the service name may be provided only once per
 * store, so a differently configured instance needs its own root.
 * @param config - explorer plugin config; omitted takes the plugin defaults.
 * @returns the mounted service and its disposer.
 */
async function mountExplorer(
  config?: Config,
): Promise<{ explorer: WorkspaceFileExplorer; dispose: () => Promise<void> }> {
  const fsLocal = (await import('@deepseek-ai/dsh-fs-local')).default
  const ctx = new Context()
  const fsFiber = ctx.plugin(fsLocal)
  await fsFiber.await()

  // Registry double: the explorer reads only `get(id).path`, so the stub
  // narrows to that one member rather than building a whole registry.
  const registry: Pick<WorkspaceRegistry, 'get'> = {
    get: (id: WorkspaceId) => id === workspaceId ? { id, path: root } as ReturnType<WorkspaceRegistry['get']> : undefined,
  }
  ctx.provide('workspaceRegistry', registry as WorkspaceRegistry)

  const fiber = config === undefined ? ctx.plugin(WorkspaceFileExplorer) : ctx.plugin(WorkspaceFileExplorer, config)
  await fiber.await()
  return {
    explorer: ctx.workspaceFileExplorer,
    dispose: async () => { await fiber.dispose(); await fsFiber.dispose() },
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-explorer-'))
  await writeFile(join(root, '.gitignore'), 'node_modules/\napp.log\n')
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'index.ts'), 'export const x = 1;')
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'node_modules', 'foo.js'), 'module.exports = {};')
  await writeFile(join(root, 'app.log'), 'log content')

  workspaceId = 'test-ws' as WorkspaceId
  const mounted = await mountExplorer()
  explorer = mounted.explorer
  dispose = mounted.dispose
})

afterAll(async () => {
  await dispose?.()
  await rm(root, { recursive: true, force: true })
})

describe('WorkspaceFileExplorer', () => {
  it('lists directory entries filtered by .gitignore', async () => {
    const { entries, truncated } = await explorer.listEntries(workspaceId)
    const names = entries.map(e => e.name)
    expect(names).toContain('src')
    expect(names).toContain('.gitignore')
    // node_modules and app.log should be filtered by .gitignore
    expect(names).not.toContain('node_modules')
    expect(names).not.toContain('app.log')
    // Ignore-filtered children leave a complete level: truncation reports the
    // maxEntries cap alone, never the gap between raw and kept entries.
    expect(truncated).toBe(false)
  })

  it('reports truncation only when the entry cap cuts the level', async () => {
    const capped = await mountExplorer({ maxEntries: 1, maxTextBytes: 1024, maxImageBytes: 1024 })
    try {
      const { entries, truncated } = await capped.explorer.listEntries(workspaceId)
      expect(entries).toHaveLength(1)
      expect(truncated).toBe(true)
    } finally {
      await capped.dispose()
    }
  })

  it('lists subdirectory entries', async () => {
    const { entries } = await explorer.listEntries(workspaceId, 'src')
    expect(entries.map(e => e.name)).toContain('index.ts')
  })

  it('rejects paths outside the workspace', async () => {
    await expect(explorer.listEntries(workspaceId, '../outside'))
      .rejects.toThrow(FileExplorerError)
  })

  it('reads text files', async () => {
    const content = await explorer.readFile(workspaceId, 'src/index.ts')
    expect(content.encoding).toBe('utf8')
    expect(content.content).toBe('export const x = 1;')
    expect(content.truncated).toBe(false)
  })

  it('rejects reading directories', async () => {
    await expect(explorer.readFile(workspaceId, 'src'))
      .rejects.toThrow(FileExplorerError)
  })

  it('rejects unknown workspace ids', async () => {
    await expect(explorer.listEntries('unknown-ws' as WorkspaceId))
      .rejects.toThrow(FileExplorerError)
  })
})
