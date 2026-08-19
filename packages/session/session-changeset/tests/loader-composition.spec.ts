/**
 * REAL-composition proof: the shipped YAML shape boots through the vendored
 * Loader over real session persistence, the real `ctx.sessionQuery` backend,
 * and the real storage hub; a logged turn's changeset survives a cold restart
 * and is served by the published Remote contract.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SqliteSessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import SessionChangesetService from '../src/index.ts'
import { appendFileTool, appendPrompt } from './helpers.ts'

let root: string | undefined
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function loadComposition(configPath: string): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root as string).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-session-query-sqlite', SqliteSessionQuery],
    ['@deepseek-ai/dsh-storage', Storage],
    ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain],
    ['@deepseek-ai/dsh-session-changeset', SessionChangesetService],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await ctx.loader.await()
  const unloaded = [...ctx.loader.entries()]
    .filter(entry => entry.fiber === undefined && !entry.disabled)
    .map(entry => entry.options.name)
  expect(unloaded).toEqual([])
  return ctx
}

describe('session changeset through a real Loader composition', () => {
  it('serves a persisted session\'s per-message changeset after a cold restart', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-session-changeset-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-session'",
      "- name: '@deepseek-ai/dsh-session-persistence-jsonl'",
      '  config:',
      `    root: ${JSON.stringify(join(root, 'sessions'))}`,
      '    compression: none',
      '    writeBatchMaxDelayMs: 1',
      "- name: '@deepseek-ai/dsh-session-query-sqlite'",
      '  config:',
      "    path: ':memory:'",
      '    openAt: never',
      "- name: '@deepseek-ai/dsh-storage'",
      "- name: '@deepseek-ai/dsh-storage-json'",
      '  config:',
      `    root: ${JSON.stringify(join(root, 'storage'))}`,
      "- name: '@deepseek-ai/dsh-storage-domain'",
      '  config:',
      '    backend: json',
      "- name: '@deepseek-ai/dsh-session-changeset'",
      '  config:',
      '    maxDiffLinesPerFile: 500',
      '    gitTimeoutMs: 5000',
      '    gitOutputMaxBytes: 1048576',
      '',
    ].join('\n'))

    const first = await loadComposition(configPath)
    expect(first.sessionChangeset.typertRemote.namespace).toBe('sessionChangeset')
    expect(remoteMethods(first.sessionChangeset).map(marker => marker.method))
      .toEqual(['read', 'byMessage'])

    const session = first.sessions.create(SessionId('loader-changeset'), { meta: { cwd: root } })
    const add = appendPrompt(session, 'Add a login endpoint')
    appendFileTool(session, {
      path: join(root, 'auth.py'), operation: 'create', hunks: [],
    })
    const fix = appendPrompt(session, 'Fix the login bug')
    appendFileTool(session, {
      tool: 'edit',
      path: join(root, 'auth.py'), operation: 'update', hunks: [{ oldText: 'def login(): ...', newText: 'def login(): return 1' }],
    })
    await first.sessions.flush(session)

    const live = await first.sessionChangeset.read({ sessionId: session.id })
    if (!live.ok) throw new Error(`expected a changeset, got ${live.error.code}`)
    expect(live.value.changesByMessage.map(group => group.messageId)).toEqual([add, fix])

    await first.fiber.dispose()
    contexts.splice(contexts.indexOf(first), 1)

    const second = await loadComposition(configPath)
    expect(second.sessions.get(session.id)).toBeUndefined()

    const cold = await second.sessionChangeset.read({ sessionId: session.id })
    if (!cold.ok) throw new Error(`expected a changeset, got ${cold.error.code}`)
    expect(cold.value.changesByMessage.map(group => group.messageId)).toEqual([add, fix])
    expect(cold.value.summary.operations).toBe(2)

    await expect(second.sessionChangeset.byMessage({ sessionId: session.id, messageId: fix }))
      .resolves.toEqual({
        ok: true,
        value: {
          operations: [expect.objectContaining({
            filePath: 'auth.py',
            operationType: 'modified',
            tool: 'edit',
            triggerMessageId: fix,
          })],
        },
      })
  })
})
