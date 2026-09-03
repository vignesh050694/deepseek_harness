/**
 * The spec-packet domain's decisions, exercised where they are made: what an
 * archive is allowed to contain, what a manifest is allowed to look like, what
 * order the packets come out in, and what the Remote surface refuses.
 *
 * Fixtures are synthetic. Real customer bundles are export-controlled and do
 * not belong in a repository, so the shapes that matter — the filename and key
 * variance actually observed across one customer's deliveries, the duplicate
 * packet shipped inside two family archives, the prerequisite that lives
 * outside the bundle — are reproduced here rather than imported.
 */

import { strFromU8, strToU8, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { SpecPacketService } from '../src/index.ts'
import { SpecPacketError } from '../src/runtime.ts'
import { expandArchive, normalizeArchivePath, DEFAULT_ARCHIVE_LIMITS } from '../src/archive.ts'
import { normalizeFileName, parsePacketManifest, roleOf, salvageManifest } from '../src/packet.ts'
import { orderPackets } from '../src/graph.ts'
import { reduceBundle } from '../src/bundle.ts'
import type { SpecBundle, SpecPacket } from '../src/types.ts'
import type { StoredSpecFile, StoredSpecSource } from '../src/spec.ts'

/* ----------------------------------------------------------------- fixtures */

/** A manifest in the dashed-key dialect the majority of packets use. */
function manifest(key: string, extra = ''): string {
  return [
    `packet_id: ${key}`,
    'family: process-plan',
    `title: ${key} title`,
    'status: draft',
    'shape: workflow-automation',
    'risk_tier: high',
    'classification: { verdict: controlled, us_person_verified_required: true }',
    'automation: { suitability: human-in-loop, lane: itar }',
    'ai_capability: none',
    'contexts: [engineering, quality]',
    'screens: [one, two]',
    'protected_paths: ["builder/migrations/"]',
    'transactions:',
    '  - { id: T-1, name: open, endpoints: ["GET /x"], ac: [AC-OPEN-01, AC-OPEN-02] }',
    '  - { id: T-2, name: release, endpoints: ["POST /y"], ac: [AC-REL-01] }',
    'state_machines:',
    '  - { entity: engineering_task, guard_prefix: G-ETASK, states: [open, in_progress, blocked, done, cancelled], terminal_this_packet: [done, cancelled], esign_transitions: [] }',
    'guards:',
    '  - { id: G-01, mode: hard, on: T-1, rule: "one per part" }',
    '  - { id: G-02, mode: warn, on: [T-1, T-2], rule: "two-person release", owner_packet: other-01 }',
    'cross_cutting_ac: [AC-ITAR-01]',
    'golden_set: [AC-OPEN-01, AC-REL-01]',
    'open_decisions_register:',
    '  - { id: OD-1, decision: "which migration binds release", load_bearing: false, ruling: null, owner: "E. R" }',
    '  - { id: OD-2, decision: "where the queue lives", load_bearing: true, ruling: null }',
    'done_when: all AC ids green',
    extra,
  ].join('\n')
}

/** A packet directory, with the file names given. */
function packetDir(prefix: string, key: string, files: Readonly<Record<string, string>>): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(files)) {
    out[`${prefix}/${key}/${name}`] = strToU8(content)
  }
  return out
}

/** The default companion set most packets ship. */
function companions(key: string): Record<string, string> {
  return {
    'packet.yaml': manifest(key),
    'SPEC.md': `# ${key}\n\nfull specification prose`,
    'scenarios.yaml': `packet_id: ${key}\nscenarios:\n  - id: AC-OPEN-01\n    level: 1`,
    'task.md': `# Open SWE task — ${key}`,
    'help.yaml': `packet_id: ${key}\ntopics: []`,
    'REVIEW.md': '# Review',
    'confirmation-a.md': '# Confirmation A',
    'technical-log.md': '# Technical log',
    'prototype.html': '<html><body>proto</body></html>',
  }
}

/** One inner archive holding the named packet directories. */
function innerZip(entries: Record<string, Uint8Array>): Uint8Array {
  return zipSync(entries, { level: 0 })
}

/** The real delivery shape: an outer archive of per-family archives. */
function deliveryArchive(): Uint8Array {
  const core = innerZip(packetDir('.', 'process-plan-core-01', companions('process-plan-core-01')))
  const builder = innerZip({
    ...packetDir('.', 'pcr-builder-01', {
      ...companions('pcr-builder-01'),
      'packet.yaml': manifest('pcr-builder-01', [
        'depends_on:',
        '  - { ref: process-plan-core-01, status: in-flight, note: "owns the model" }',
        '  - { ref: item-master-core-01, status: available, note: "parts and revisions" }',
      ].join('\n')),
    }),
    // Shipped inside this family archive as well: the identical duplicate.
    ...packetDir('.', 'process-plan-core-01', companions('process-plan-core-01')),
  })
  return zipSync({
    'Specs/process-plan-core-01.zip': core,
    'Specs/pcr-builder-01.zip': builder,
  }, { level: 0 })
}

/* ------------------------------------------------------------------ archive */

describe('normalizeArchivePath', () => {
  it('folds backslashes so a Windows-authored path is judged by the same rule', () => {
    expect(normalizeArchivePath('a\\b\\c.md')).toBe('a/b/c.md')
  })

  it('refuses an absolute path, POSIX or drive-lettered', () => {
    expect(() => normalizeArchivePath('/etc/passwd')).toThrow(SpecPacketError)
    expect(() => normalizeArchivePath('C:/Windows/system32')).toThrow(/absolute/)
  })

  it('refuses upward traversal however it is spelled', () => {
    expect(() => normalizeArchivePath('../outside.md')).toThrow(/traverses outside/)
    expect(() => normalizeArchivePath('a\\..\\..\\outside.md')).toThrow(/traverses outside/)
  })

  it('skips directory markers and macOS resource forks', () => {
    expect(normalizeArchivePath('a/b/')).toBeUndefined()
    expect(normalizeArchivePath('__MACOSX/a/._SPEC.md')).toBeUndefined()
    expect(normalizeArchivePath('pkg/._SPEC.md')).toBeUndefined()
  })
})

describe('expandArchive', () => {
  it('descends into nested archives and keeps their contents, not the containers', () => {
    const entries = expandArchive(deliveryArchive())
    const paths = entries.map(entry => entry.path)
    expect(paths.some(path => path.endsWith('.zip'))).toBe(false)
    expect(paths.some(path => path.includes('process-plan-core-01/SPEC.md'))).toBe(true)
    expect(paths.some(path => path.includes('pcr-builder-01/packet.yaml'))).toBe(true)
  })

  it('refuses an archive that is not one', () => {
    expect(() => expandArchive(strToU8('not a zip at all'))).toThrow(/not a readable zip/)
  })

  it('stops at the entry ceiling rather than expanding forever', () => {
    const many: Record<string, Uint8Array> = {}
    for (let index = 0; index < 40; index += 1) many[`f${String(index)}.md`] = strToU8('x')
    expect(() => expandArchive(zipSync(many, { level: 0 }), { ...DEFAULT_ARCHIVE_LIMITS, maxEntries: 10 }))
      .toThrow(/more than 10 files/)
  })

  it('stops at the total-byte ceiling, which is what a zip bomb hits', () => {
    const big = zipSync({ 'big.md': strToU8('x'.repeat(5000)) }, { level: 0 })
    expect(() => expandArchive(big, { ...DEFAULT_ARCHIVE_LIMITS, maxTotalBytes: 1000 }))
      .toThrow(/expands past/)
  })

  it('stops at the per-file ceiling', () => {
    const big = zipSync({ 'big.md': strToU8('x'.repeat(5000)) }, { level: 0 })
    expect(() => expandArchive(big, { ...DEFAULT_ARCHIVE_LIMITS, maxFileBytes: 1000 }))
      .toThrow(/per-file ceiling/)
  })

  it('stores a nested archive as a file once the depth ceiling is reached', () => {
    const entries = expandArchive(deliveryArchive(), { ...DEFAULT_ARCHIVE_LIMITS, maxDepth: 1 })
    expect(entries.every(entry => entry.path.endsWith('.zip'))).toBe(true)
  })
})

/* ------------------------------------------------------------------- packet */

describe('roleOf', () => {
  it('matches a role through separator variance, which real bundles disagree on', () => {
    for (const name of ['confirmation-a.md', 'confirmation_a.md', 'confirmationa.md', 'Confirmation-A.md']) {
      expect(roleOf(name)).toBe('confirmation-a')
    }
    for (const name of ['technical-log.md', 'technicallog.md']) {
      expect(roleOf(name)).toBe('technical-log')
    }
  })

  it('recognises the documents a packet is built from', () => {
    expect(roleOf('packet.yaml')).toBe('packet')
    expect(roleOf('SPEC.md')).toBe('spec')
    expect(roleOf('scenarios.yaml')).toBe('scenarios')
    expect(roleOf('task.md')).toBe('task')
    expect(roleOf('help.yaml')).toBe('help')
    expect(roleOf('REVIEW.md')).toBe('review')
    expect(roleOf('itar-scan.md')).toBe('itar-scan')
    expect(roleOf('prototype.html')).toBe('prototype')
  })

  it('recognises a numbered ADR by shape, since its name is a slug', () => {
    expect(roleOf('0012cleartobuildfourfacetgate.md')).toBe('adr')
    expect(roleOf('0011-pcr-is-one-unified-plan.md')).toBe('adr')
  })

  it('keeps an unknown document rather than discarding it', () => {
    expect(roleOf('diagram.png')).toBe('other')
  })

  it('normalizes names to one comparison key', () => {
    expect(normalizeFileName('Confirmation-A.md')).toBe(normalizeFileName('confirmationa.md'))
  })
})

describe('parsePacketManifest', () => {
  const parsed = parsePacketManifest(manifest('pcr-builder-01'))

  it('reads identity, classification and automation', () => {
    expect(parsed.key).toBe('pcr-builder-01')
    expect(parsed.family).toBe('process-plan')
    expect(parsed.classification?.verdict).toBe('controlled')
    expect(parsed.classification?.usPersonRequired).toBe(true)
    expect(parsed.automation?.suitability).toBe('human-in-loop')
    expect(parsed.automation?.lane).toBe('itar')
    expect(parsed.aiCapability).toBe('none')
  })

  it('unions acceptance ids across transactions and the cross-cutting list', () => {
    expect(parsed.acceptanceIds).toEqual(['AC-OPEN-01', 'AC-OPEN-02', 'AC-REL-01', 'AC-ITAR-01'])
    expect(parsed.goldenSet).toEqual(['AC-OPEN-01', 'AC-REL-01'])
  })

  it('accepts a guard whose `on` is a scalar or a list, which packets mix freely', () => {
    expect(parsed.guards.find(guard => guard.id === 'G-01')?.on).toEqual(['T-1'])
    expect(parsed.guards.find(guard => guard.id === 'G-02')?.on).toEqual(['T-1', 'T-2'])
    expect(parsed.guards.find(guard => guard.id === 'G-02')?.ownerPacket).toBe('other-01')
  })

  it('reads the declared lifecycle, which a phase must never invent', () => {
    const [machine] = parsed.stateMachines
    expect(machine?.entity).toBe('engineering_task')
    expect(machine?.states).toEqual(['open', 'in_progress', 'blocked', 'done', 'cancelled'])
    expect(machine?.terminal).toEqual(['done', 'cancelled'])
    expect(machine?.guardPrefix).toBe('G-ETASK')
  })

  it('separates the load-bearing open decisions from the rest', () => {
    expect(parsed.openDecisions).toHaveLength(2)
    expect(parsed.openDecisions.find(decision => decision.id === 'OD-1')?.loadBearing).toBe(false)
    expect(parsed.openDecisions.find(decision => decision.id === 'OD-2')?.loadBearing).toBe(true)
    // `ruling: null` is genuinely open, not the string "null".
    expect(parsed.openDecisions.find(decision => decision.id === 'OD-2')?.ruling).toBeUndefined()
  })

  it('reads camelCase and snake_case spellings of the same field', () => {
    const camel = parsePacketManifest('packetId: k\ntitle: t\nriskTier: low\ndoneWhen: never\ncrossCuttingAc: [AC-1]')
    expect(camel.key).toBe('k')
    expect(camel.riskTier).toBe('low')
    expect(camel.doneWhen).toBe('never')
    expect(camel.acceptanceIds).toEqual(['AC-1'])
  })

  it('accepts prerequisites as mappings or as bare keys', () => {
    const mapped = parsePacketManifest('packet_id: a\ntitle: t\ndepends_on:\n  - { ref: b, status: available }')
    expect(mapped.dependsOn).toEqual([{ ref: 'b', status: 'available' }])
    const bare = parsePacketManifest('packet_id: a\ntitle: t\ndepends_on: [b, c]')
    expect(bare.dependsOn.map(dependency => dependency.ref)).toEqual(['b', 'c'])
  })

  it('warns instead of throwing when the manifest is unusable', () => {
    expect(parsePacketManifest(': : not yaml : :').warnings.length).toBeGreaterThan(0)
    expect(parsePacketManifest('- a list, not a mapping').warnings).toContain('packet.yaml does not describe a mapping')
    expect(parsePacketManifest('title: t').warnings).toContain('packet.yaml names no packet_id')
    expect(parsePacketManifest('packet_id: a').warnings).toContain('packet.yaml names no title')
  })
})

describe('salvageManifest', () => {
  // The shape of a real authoring mistake: a mapping key indented level with
  // the sequence items above it, which is fatal to a strict parse of the file.
  const broken = [
    'packet_id: aps-clear-to-build',
    'title: Clear-to-Build gate',
    'family: aps-clear-to-build',
    'status: draft',
    'risk_tier: high',
    'golden_set: [AC-1, AC-2]',
    'basis: >',
    '  a folded block whose content is on the following lines',
    'open_decisions:',
    '  - { id: OD-1, decision: "a", load_bearing: true }',
    '  count: 1',
  ].join('\n')

  it('recovers a packet\'s identity from a manifest that does not parse', () => {
    const parsed = parsePacketManifest(broken)
    expect(parsed.key).toBe('aps-clear-to-build')
    expect(parsed.title).toBe('Clear-to-Build gate')
    expect(parsed.family).toBe('aps-clear-to-build')
    expect(parsed.riskTier).toBe('high')
    expect(parsed.goldenSet).toEqual(['AC-1', 'AC-2'])
  })

  it('says plainly that the nested structure was NOT recovered', () => {
    const parsed = parsePacketManifest(broken)
    expect(parsed.transactions).toEqual([])
    expect(parsed.guards).toEqual([])
    expect(parsed.openDecisions).toEqual([])
    expect(parsed.warnings.join(' ')).toContain('only its top-level fields were recovered')
  })

  it('drops a block scalar rather than keeping its introducer as the value', () => {
    const salvaged = salvageManifest(broken)
    expect(salvaged?.['basis']).toBeUndefined()
  })

  it('drops a line whose brackets do not close on it', () => {
    expect(salvageManifest('a: [1, 2\nb: 3')?.['a']).toBeUndefined()
    expect(salvageManifest('a: [1, 2\nb: 3')?.['b']).toBe(3)
  })

  it('gives up when there is nothing top-level to recover', () => {
    expect(salvageManifest('  - just: a nested fragment')).toBeUndefined()
    expect(parsePacketManifest('\t: : :').warnings[0]).toMatch(/not valid YAML/)
  })
})

/* -------------------------------------------------------------------- graph */

describe('orderPackets', () => {
  it('puts a prerequisite before its dependent', () => {
    const { order, cycle } = orderPackets([
      { key: 'b', dependsOn: ['a'] },
      { key: 'a', dependsOn: [] },
    ])
    expect(order).toEqual(['a', 'b'])
    expect(cycle).toEqual([])
  })

  it('ignores a reference outside the bundle rather than stalling on it', () => {
    const { order, cycle } = orderPackets([{ key: 'a', dependsOn: ['item-master-core-01'] }])
    expect(order).toEqual(['a'])
    expect(cycle).toEqual([])
  })

  it('keeps input order for packets that do not constrain each other', () => {
    const { order } = orderPackets([
      { key: 'x', dependsOn: [] },
      { key: 'y', dependsOn: [] },
      { key: 'z', dependsOn: [] },
    ])
    expect(order).toEqual(['x', 'y', 'z'])
  })

  it('reports a cycle and still returns every packet', () => {
    const { order, cycle } = orderPackets([
      { key: 'a', dependsOn: ['b'] },
      { key: 'b', dependsOn: ['a'] },
      { key: 'c', dependsOn: [] },
    ])
    expect([...cycle].sort()).toEqual(['a', 'b'])
    expect([...order].sort()).toEqual(['a', 'b', 'c'])
    expect(order[0]).toBe('c')
  })

  it('does not treat a self-reference as a cycle', () => {
    const { order, cycle } = orderPackets([{ key: 'a', dependsOn: ['a'] }])
    expect(order).toEqual(['a'])
    expect(cycle).toEqual([])
  })
})

/* ------------------------------------------------------------------- bundle */

describe('reduceBundle', () => {
  const draft = reduceBundle(expandArchive(deliveryArchive()))

  it('finds one packet per directory holding a packet.yaml', () => {
    expect(draft.packets.map(packet => packet.key)).toEqual(['process-plan-core-01', 'pcr-builder-01'])
  })

  it('collapses a byte-identical duplicate silently, because deliveries ship one', () => {
    expect(draft.packets.filter(packet => packet.key === 'process-plan-core-01')).toHaveLength(1)
    expect(draft.conflicts).toEqual([])
  })

  it('reports a duplicate whose content differs instead of picking one quietly', () => {
    const archive = zipSync({
      'one/pkg-01/packet.yaml': strToU8(manifest('pkg-01')),
      'two/pkg-01/packet.yaml': strToU8(manifest('pkg-01', 'status: in-review')),
    }, { level: 0 })
    const conflicted = reduceBundle(expandArchive(archive))
    expect(conflicted.packets).toHaveLength(1)
    expect(conflicted.conflicts[0]?.key).toBe('pkg-01')
    expect(conflicted.conflicts[0]?.reason).toMatch(/two different versions/)
  })

  it('names prerequisites the archive does not contain', () => {
    expect(draft.warnings.join(' ')).toContain('item-master-core-01')
  })

  it('attaches every companion to its packet, missing ones included', () => {
    const builder = draft.packets.find(packet => packet.key === 'pcr-builder-01')
    const roles = new Set(builder?.files.map(file => file.role))
    expect(roles.has('spec')).toBe(true)
    expect(roles.has('scenarios')).toBe(true)
    expect(roles.has('prototype')).toBe(true)
    // No itar-scan.md and no confirmation-b.md in the fixture; both optional.
    expect(roles.has('itar-scan')).toBe(false)
    expect(roles.has('confirmation-b')).toBe(false)
  })

  it('stores text as text and anything else as base64', () => {
    const archive = zipSync({
      'pkg/packet.yaml': strToU8(manifest('pkg')),
      'pkg/diagram.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    }, { level: 0 })
    const reduced = reduceBundle(expandArchive(archive))
    const files = reduced.packets[0]?.files ?? []
    expect(files.find(file => file.name === 'packet.yaml')?.binary).toBe(false)
    expect(files.find(file => file.name === 'diagram.png')?.binary).toBe(true)
    expect(reduced.packets[0]?.contents.get('pkg/diagram.png')).toBe('iVBORw==')
  })

  it('falls back to the directory name when a manifest names no packet_id', () => {
    const archive = zipSync({ 'my-packet/packet.yaml': strToU8('title: untitled') }, { level: 0 })
    const reduced = reduceBundle(expandArchive(archive))
    expect(reduced.packets[0]?.key).toBe('my-packet')
    expect(reduced.warnings.join(' ')).toContain('names no packet_id')
  })

  it('says so plainly when the archive holds no packet at all', () => {
    const archive = zipSync({ 'notes/readme.md': strToU8('# hello') }, { level: 0 })
    const reduced = reduceBundle(expandArchive(archive))
    expect(reduced.packets).toEqual([])
    expect(reduced.warnings).toContain('no packet.yaml was found anywhere in the archive')
  })
})

/* ------------------------------------------------------------------ service */

/** A domain handle exposing the four tables the service opens. */
class MockDomainHandle {
  readonly tables = new Map<string, Map<string, unknown>>()

  table = (name: string) => {
    let rows = this.tables.get(name)
    if (rows === undefined) {
      rows = new Map<string, unknown>()
      this.tables.set(name, rows)
    }
    const target = rows
    return {
      get: (key: string) => target.get(key),
      entries: () => target.entries(),
      keys: () => target.keys(),
      size: target.size,
      put: async (key: string, value: unknown) => { target.set(key, value) },
      delete: async (key: string) => target.delete(key),
      update: async (key: string, fn: (current: unknown) => unknown) => {
        const next = fn(target.get(key))
        target.set(key, next)
        return next
      },
    }
  }

  close = async () => {}
}

/** A context carrying just enough of each injected service for the Remote surface. */
function harness(projectId = 'proj-1') {
  const ctx = new Context()
  const handle = new MockDomainHandle()
  const createStory = vi.fn(async (request: Record<string, unknown>) => ({
    story: { ...request, id: `story-${String(createStory.mock.calls.length)}` },
  }))
  ctx.provide('storageDomain', { open: async () => handle })
  ctx.provide('projects', {
    list: async () => ({ projects: [{ id: projectId, name: 'Demo', repositories: [], stories: [] }] }),
    createStory,
  })
  return { ctx, handle, createStory }
}

/** Mount the service and wait for its durable domain to open. */
async function mount(projectId = 'proj-1') {
  const { ctx, handle, createStory } = harness(projectId)
  const service = new SpecPacketService(ctx, {})
  // `Service.init` is the protocol slot the runtime calls; a test drives it
  // directly rather than booting a Loader tree around one Remote surface.
  const init = (service as unknown as Record<symbol, () => Promise<void>>)[Service.init]
  await init?.call(service)
  return { ctx, handle, service, createStory }
}

/** The delivery archive as the browser would send it. */
function deliveryBase64(): string {
  return Buffer.from(deliveryArchive()).toString('base64')
}

describe('SpecPacketService', () => {
  it('imports an archive into ordered packets with their documents', async () => {
    const { service, handle } = await mount()
    const result = await service.import({ projectId: 'proj-1', name: 'specs.zip', dataBase64: deliveryBase64() })

    expect(result.packets.map(packet => packet.key)).toEqual(['process-plan-core-01', 'pcr-builder-01'])
    expect(result.bundle.order).toEqual(['process-plan-core-01', 'pcr-builder-01'])
    expect(handle.tables.get('packets')?.size).toBe(2)
    expect((handle.tables.get('files')?.size ?? 0)).toBeGreaterThan(10)
    expect(handle.tables.get('sources')?.size).toBe(1)
  })

  it('marks a prerequisite inside the bundle resolved and one outside it not', async () => {
    const { service } = await mount()
    const { packets } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    const builder = packets.find(packet => packet.key === 'pcr-builder-01')
    expect(builder?.dependsOn.find(dependency => dependency.ref === 'process-plan-core-01')?.resolved).toBe(true)
    expect(builder?.dependsOn.find(dependency => dependency.ref === 'item-master-core-01')?.resolved).toBe(false)
  })

  it('keeps the manifest verbatim, so a field this domain cannot name survives', async () => {
    const { service } = await mount()
    const { packets } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    expect(packets[0]?.raw).toContain('packet_id: process-plan-core-01')
    expect(packets[0]?.raw).toContain('done_when: all AC ids green')
  })

  it('refuses a project it has never heard of', async () => {
    const { service } = await mount()
    await expect(service.import({ projectId: 'nope', name: 's.zip', dataBase64: deliveryBase64() }))
      .rejects.toThrow(/no project "nope"/)
  })

  it('refuses an archive with no packet in it, naming the reason', async () => {
    const { service } = await mount()
    const empty = Buffer.from(zipSync({ 'a/readme.md': strToU8('hi') }, { level: 0 })).toString('base64')
    await expect(service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: empty }))
      .rejects.toThrow(/no packet.yaml was found/)
  })

  it('refuses an empty upload', async () => {
    const { service } = await mount()
    await expect(service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: '' }))
      .rejects.toThrow(/empty/)
  })

  it('serves one packet\'s documents, filtered by role', async () => {
    const { service } = await mount()
    const { packets } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    const all = await service.files({ packetId: packets[0]?.id ?? '' })
    expect(all.files.length).toBeGreaterThan(5)
    const only = await service.files({ packetId: packets[0]?.id ?? '', roles: ['spec'] })
    expect(only.files).toHaveLength(1)
    expect(only.files[0]?.content).toContain('full specification prose')
  })

  it('refuses a packet id it does not know', async () => {
    const { service } = await mount()
    await expect(service.files({ packetId: 'nope' })).rejects.toThrow(SpecPacketError)
  })

  it('lists and reads back what it stored', async () => {
    const { service } = await mount()
    const imported = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    expect((await service.list({})).bundles).toHaveLength(1)
    expect((await service.list({ projectId: 'other' })).bundles).toHaveLength(0)
    const read = await service.get({ bundleId: imported.bundle.id })
    expect(read.bundle?.name).toBe('s.zip')
    expect(read.packets.map(packet => packet.key)).toEqual(['process-plan-core-01', 'pcr-builder-01'])
    expect((await service.get({ bundleId: 'nope' })).packets).toEqual([])
  })

  it('creates stories in dependency order, wiring links only inside the selection', async () => {
    const { service, createStory } = await mount()
    const { bundle } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    const { created } = await service.createStories({
      bundleId: bundle.id,
      selections: [
        { packetKey: 'pcr-builder-01', repository: 'acme/erp', baseBranch: 'main' },
        { packetKey: 'process-plan-core-01', repository: 'acme/erp', baseBranch: 'main' },
      ],
    })

    expect(created.map(entry => entry.packetKey)).toEqual(['process-plan-core-01', 'pcr-builder-01'])
    const second = createStory.mock.calls[1]?.[0] as Record<string, unknown>
    expect(second['dependsOn']).toEqual([created[0]?.storyId])
    expect(second['moduleName']).toBe('process-plan')
    expect(second['title']).toBe('pcr-builder-01 — pcr-builder-01 title')
    expect(second['priority']).toBe('high')
    expect(second['specPacketKey']).toBe('pcr-builder-01')
  })

  it('leaves a story unlinked when its prerequisite was not selected', async () => {
    const { service, createStory } = await mount()
    const { bundle } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    await service.createStories({ bundleId: bundle.id, selections: [{ packetKey: 'pcr-builder-01' }] })
    const only = createStory.mock.calls[0]?.[0] as Record<string, unknown>
    expect(only['dependsOn']).toBeUndefined()
  })

  it('refuses to schedule a bundle it does not know', async () => {
    const { service } = await mount()
    await expect(service.createStories({ bundleId: 'nope', selections: [] }))
      .rejects.toThrow(/no spec bundle/)
  })

  it('deletes a bundle and everything stored under it', async () => {
    const { service, handle } = await mount()
    const { bundle } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    expect(await service.delete({ bundleId: bundle.id })).toEqual({ ok: true })
    expect(handle.tables.get('packets')?.size).toBe(0)
    expect(handle.tables.get('files')?.size).toBe(0)
    expect(handle.tables.get('sources')?.size).toBe(0)
    expect(await service.delete({ bundleId: bundle.id })).toEqual({ ok: false })
  })

  it('announces an import whose order matches the packets it stored', async () => {
    const { ctx, service } = await mount()
    const seen = vi.fn()
    ctx.on('spec-packet/imported', seen)
    await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    const payload = seen.mock.calls[0]?.[0] as { bundle: SpecBundle; packets: readonly SpecPacket[] }
    expect(new Set(payload.bundle.order)).toEqual(new Set(payload.packets.map(packet => packet.key)))
  })

  it('keeps the uploaded archive when configured to, and drops it when not', async () => {
    const { ctx, handle } = harness()
    const service = new SpecPacketService(ctx, { retainSource: false })
    const init = (service as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    await init?.call(service)
    await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    expect(handle.tables.get('sources')?.size ?? 0).toBe(0)
  })

  it('stores a document byte-for-byte, so an agent reads what the author wrote', async () => {
    const { service, handle } = await mount()
    const { packets } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: deliveryBase64() })
    const rows = [...(handle.tables.get('files')?.values() ?? [])] as StoredSpecFile[]
    const spec = rows.find(row => row.path.endsWith('process-plan-core-01/SPEC.md'))
    expect(spec?.content).toBe('# process-plan-core-01\n\nfull specification prose')
    expect(spec?.packetId).toBe(packets[0]?.id)
  })

  it('records the uploaded archive\'s own digest and size', async () => {
    const { service, handle } = await mount()
    const base64 = deliveryBase64()
    const { bundle } = await service.import({ projectId: 'proj-1', name: 's.zip', dataBase64: base64 })
    const source = [...(handle.tables.get('sources')?.values() ?? [])][0] as StoredSpecSource
    expect(source.sha256).toBe(bundle.sourceSha256)
    expect(source.bytes).toBe(bundle.sourceBytes)
    expect(strFromU8(new Uint8Array(Buffer.from(source.dataBase64, 'base64')), true).length).toBeGreaterThan(0)
  })
})
