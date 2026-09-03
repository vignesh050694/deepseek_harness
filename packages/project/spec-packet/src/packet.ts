/**
 * Reading one `packet.yaml` into the vocabulary this domain stores, and
 * deciding what each companion file is.
 *
 * Everything here is lenient on purpose, and the leniency is grounded in real
 * deliveries rather than imagined ones. Across one customer's bundles the same
 * tool emitted `confirmation-a.md` and `confirmationa.md`; `themes` and
 * `theme`; `design_token_path` and `design_tokens`; `revision` in some packets
 * and `module` plus `sequence` plus `date` in others. Packets differ in which
 * companion documents exist at all — one ships no prototype, no ITAR scan and
 * no second confirmation.
 *
 * So: `packet.yaml` is the only required file, names are matched after
 * normalization, keys are read through alias lists, a scalar is accepted
 * wherever a list is expected, and anything that still cannot be understood
 * becomes a warning on the packet rather than a rejected import. The whole
 * document is kept in `raw`, so a field this module has no name for survives
 * for a later reader.
 *
 * @module @deepseek-ai/dsh-spec-packet/src/packet
 */

import { parse as parseYaml } from 'yaml'
import type {
  SpecAutomation,
  SpecStateMachine,
  SpecClassification,
  SpecDependency,
  SpecFileRole,
  SpecGuard,
  SpecOpenDecision,
  SpecTransaction,
} from './types.ts'

/** The file every packet directory is recognised by. */
export const PACKET_MANIFEST = 'packet.yaml'

/** Role by normalized base name, for the names that are exact. */
const ROLE_BY_NAME: Readonly<Record<string, SpecFileRole>> = {
  packetyaml: 'packet',
  packetyml: 'packet',
  specmd: 'spec',
  scenariosyaml: 'scenarios',
  scenariosyml: 'scenarios',
  taskmd: 'task',
  helpyaml: 'help',
  helpyml: 'help',
  reviewmd: 'review',
  confirmationamd: 'confirmation-a',
  confirmationbmd: 'confirmation-b',
  technicallogmd: 'technical-log',
  itarscanmd: 'itar-scan',
  prototypehtml: 'prototype',
}

/**
 * Reduce a file name to the form roles are matched on: lowercase, with every
 * separator removed. `confirmation-a.md`, `confirmation_a.md` and
 * `confirmationa.md` are one name; only the separators differed.
 * @param name - the file's base name.
 * @returns the normalized comparison key.
 */
export function normalizeFileName(name: string): string {
  return name.toLowerCase().replace(/[\s._-]+/g, '')
}

/**
 * Decide what one file in a packet directory is.
 * @param name - the file's base name.
 * @returns the role, `other` when nothing claims it.
 */
export function roleOf(name: string): SpecFileRole {
  const normalized = normalizeFileName(name)
  const exact = ROLE_BY_NAME[normalized]
  if (exact !== undefined) return exact
  // An ADR arrives as a numbered markdown file whose title is its slug, so it
  // is recognised by shape rather than by name.
  if (/^\d{3,}/.test(normalized) && normalized.endsWith('md')) return 'adr'
  return 'other'
}

/** Read a value under the first key present, so an alias set reads as one field. */
function pick(record: Readonly<Record<string, unknown>>, ...keys: readonly string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key]
  }
  return undefined
}

/** Coerce to a trimmed non-empty string, or nothing. */
function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

/**
 * Coerce to a list of strings, accepting a bare scalar as a one-element list.
 * Guards state `on: T-1` and `on: [T-2, T-3]` interchangeably.
 */
function asStringList(value: unknown): readonly string[] {
  if (Array.isArray(value)) {
    return value.map(asString).filter((item): item is string => item !== undefined)
  }
  const single = asString(value)
  return single === undefined ? [] : [single]
}

/** Coerce to a boolean, treating the strings YAML may leave behind as one. */
function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === 'yes') return true
    if (normalized === 'false' || normalized === 'no') return false
  }
  return undefined
}

/** Coerce to a plain object, or nothing. */
function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return value as Readonly<Record<string, unknown>>
}

/** Coerce to a list of plain objects, dropping entries that are not. */
function asRecordList(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) return []
  return value.map(asRecord).filter((item): item is Readonly<Record<string, unknown>> => item !== undefined)
}

/** What {@link parsePacketManifest} recovered, before files or ids are attached. */
export interface ParsedManifest {
  /** `packet_id`, absent when the document names none. */
  readonly key?: string
  /** The title, absent when the document names none. */
  readonly title?: string
  /** The family. */
  readonly family?: string
  /** A module name, where the bundle used one instead of a family. */
  readonly module?: string
  /** Lifecycle status. */
  readonly status?: string
  /** Primary shape. */
  readonly shape?: string
  /** Risk tier. */
  readonly riskTier?: string
  /** Export-control position. */
  readonly classification?: SpecClassification
  /** Automation expectations. */
  readonly automation?: SpecAutomation
  /** Permitted AI capability. */
  readonly aiCapability?: string
  /** Business contexts. */
  readonly contexts: readonly string[]
  /** Prerequisite packets, before bundle resolution marks them. */
  readonly dependsOn: readonly Omit<SpecDependency, 'resolved'>[]
  /** Packets that consume this one. */
  readonly downstreamConsumers: readonly string[]
  /** Specified transactions. */
  readonly transactions: readonly SpecTransaction[]
  /** Declared and cited guards. */
  readonly guards: readonly SpecGuard[]
  /** Declared and cited entity lifecycles. */
  readonly stateMachines: readonly SpecStateMachine[]
  /** Specified screens. */
  readonly screens: readonly string[]
  /** Paths marked protected. */
  readonly protectedPaths: readonly string[]
  /** Every acceptance id, from transactions and the cross-cutting list. */
  readonly acceptanceIds: readonly string[]
  /** The blocking subset. */
  readonly goldenSet: readonly string[]
  /** Acceptance ids applying across transactions. */
  readonly crossCuttingAc: readonly string[]
  /** Decisions left open. */
  readonly openDecisions: readonly SpecOpenDecision[]
  /** The packet's completion condition. */
  readonly doneWhen?: string
  /** What could not be understood. */
  readonly warnings: readonly string[]
}

/** The manifest a total parse failure produces: nothing recovered, one warning. */
function emptyManifest(warning: string): ParsedManifest {
  return {
    contexts: [], dependsOn: [], downstreamConsumers: [], transactions: [], guards: [],
    stateMachines: [], screens: [], protectedPaths: [], acceptanceIds: [], goldenSet: [],
    crossCuttingAc: [], openDecisions: [],
    warnings: [warning],
  }
}

/**
 * Recover the top-level fields of a manifest whose nested structure is broken.
 *
 * Authors do make YAML mistakes, and one real delivery carried a `count: 4`
 * mapping key indented level with the sequence items above it — invalid, and
 * fatal to a strict parse of the whole document. Losing that packet's
 * identity, family and title over one stray line would put it on the board as
 * an unnamed directory with nothing in it.
 *
 * So: keep only the lines that are self-contained top-level entries — a key at
 * column zero whose value completes on the same line, with its brackets
 * balanced — and parse those. Block scalars and nested structures are dropped
 * rather than guessed at, because a half-recovered guard list is worse than an
 * absent one.
 *
 * @param text - the manifest text that failed a strict parse.
 * @returns the reduced document, or `undefined` when nothing was recoverable.
 */
export function salvageManifest(text: string): Readonly<Record<string, unknown>> | undefined {
  const kept: string[] = []
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*): +(.+)$/.exec(line)
    if (match === null) continue
    const value = match[2]?.trim() ?? ''
    if (value.length === 0) continue
    // A block scalar's content is on the FOLLOWING lines, which this pass drops.
    if (value.startsWith('>') || value.startsWith('|')) continue
    const balanced = (spelling: string, close: string): boolean =>
      value.split(spelling).length === value.split(close).length
    if (!balanced('{', '}') || !balanced('[', ']')) continue
    kept.push(line)
  }
  if (kept.length === 0) return undefined
  try {
    const parsed = parseYaml(kept.join('\n')) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Readonly<Record<string, unknown>>
      : undefined
  } catch {
    // The reduced document is line-filtered from one that already failed; if
    // even that does not parse there is nothing further to try, and the caller
    // has already been told the manifest is unusable.
    return undefined
  }
}

/**
 * Parse one `packet.yaml`.
 *
 * Never throws for content: a document that is not a mapping, or that names no
 * `packet_id`, still returns a manifest carrying the warnings that say so. The
 * caller decides whether a packet with no key is worth storing, because that
 * is a bundle-level judgement rather than a parse failure.
 *
 * @param text - the manifest's text.
 * @returns everything recovered, with a warning per thing that was not.
 */
export function parsePacketManifest(text: string): ParsedManifest {
  const warnings: string[] = []

  let document: unknown
  try {
    document = parseYaml(text)
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error)
    const salvaged = salvageManifest(text)
    if (salvaged === undefined) return emptyManifest(`packet.yaml is not valid YAML: ${reason}`)
    document = salvaged
    warnings.push(
      `packet.yaml is not valid YAML (${reason}); only its top-level fields were recovered, `
      + 'so transactions, guards and acceptance criteria are missing until it is fixed',
    )
  }

  const root = asRecord(document)
  if (root === undefined) return emptyManifest('packet.yaml does not describe a mapping')

  const key = asString(pick(root, 'packet_id', 'packetId', 'id'))
  if (key === undefined) warnings.push('packet.yaml names no packet_id')
  const title = asString(pick(root, 'title', 'name'))
  if (title === undefined) warnings.push('packet.yaml names no title')

  const classificationRecord = asRecord(pick(root, 'classification'))
  const classification: SpecClassification | undefined = classificationRecord === undefined
    ? undefined
    : {
      ...asString(pick(classificationRecord, 'verdict')) === undefined
        ? {}
        : { verdict: asString(pick(classificationRecord, 'verdict')) as string },
      ...asString(pick(classificationRecord, 'packet_scope', 'packetScope')) === undefined
        ? {}
        : { packetScope: asString(pick(classificationRecord, 'packet_scope', 'packetScope')) as string },
      ...asBoolean(pick(classificationRecord, 'us_person_verified_required', 'us_person_required')) === undefined
        ? {}
        : { usPersonRequired: asBoolean(pick(classificationRecord, 'us_person_verified_required', 'us_person_required')) as boolean },
      ...asString(pick(classificationRecord, 'basis')) === undefined
        ? {}
        : { basis: asString(pick(classificationRecord, 'basis')) as string },
    }

  const automationRecord = asRecord(pick(root, 'automation'))
  const automation: SpecAutomation | undefined = automationRecord === undefined
    ? undefined
    : {
      ...asString(pick(automationRecord, 'suitability')) === undefined
        ? {}
        : { suitability: asString(pick(automationRecord, 'suitability')) as string },
      ...asString(pick(automationRecord, 'lane')) === undefined
        ? {}
        : { lane: asString(pick(automationRecord, 'lane')) as string },
      ...asString(pick(automationRecord, 'reason')) === undefined
        ? {}
        : { reason: asString(pick(automationRecord, 'reason')) as string },
    }

  const transactions: SpecTransaction[] = []
  for (const entry of asRecordList(pick(root, 'transactions'))) {
    const id = asString(pick(entry, 'id'))
    if (id === undefined) continue
    transactions.push({
      id,
      name: asString(pick(entry, 'name')) ?? id,
      endpoints: asStringList(pick(entry, 'endpoints')),
      ac: asStringList(pick(entry, 'ac', 'acceptance')),
    })
  }

  const guards: SpecGuard[] = []
  for (const entry of asRecordList(pick(root, 'guards'))) {
    const id = asString(pick(entry, 'id'))
    if (id === undefined) continue
    const owner = asString(pick(entry, 'owner_packet', 'ownerPacket'))
    guards.push({
      id,
      mode: asString(pick(entry, 'mode')) ?? 'hard',
      on: asStringList(pick(entry, 'on')),
      rule: asString(pick(entry, 'rule')) ?? '',
      ...owner === undefined ? {} : { ownerPacket: owner },
    })
  }

  const stateMachines: SpecStateMachine[] = []
  for (const entry of asRecordList(pick(root, 'state_machines', 'stateMachines'))) {
    const entity = asString(pick(entry, 'entity'))
    if (entity === undefined) continue
    const guardPrefix = asString(pick(entry, 'guard_prefix', 'guardPrefix'))
    const owner = asString(pick(entry, 'owner_packet', 'ownerPacket'))
    const note = asString(pick(entry, 'note'))
    stateMachines.push({
      entity,
      ...guardPrefix === undefined ? {} : { guardPrefix },
      states: asStringList(pick(entry, 'states')),
      terminal: asStringList(pick(entry, 'terminal_this_packet', 'terminal')),
      esignTransitions: asStringList(pick(entry, 'esign_transitions', 'esignTransitions')),
      ...owner === undefined ? {} : { ownerPacket: owner },
      ...note === undefined ? {} : { note },
    })
  }

  const dependsOn: Omit<SpecDependency, 'resolved'>[] = []
  const rawDepends = pick(root, 'depends_on', 'dependsOn')
  for (const entry of asRecordList(rawDepends)) {
    const ref = asString(pick(entry, 'ref', 'packet_id', 'id'))
    if (ref === undefined) continue
    const status = asString(pick(entry, 'status'))
    const note = asString(pick(entry, 'note'))
    dependsOn.push({
      ref,
      ...status === undefined ? {} : { status },
      ...note === undefined ? {} : { note },
    })
  }
  // Some packets list prerequisites as bare keys rather than mappings.
  if (dependsOn.length === 0 && Array.isArray(rawDepends)) {
    for (const ref of asStringList(rawDepends)) dependsOn.push({ ref })
  }

  const openDecisions: SpecOpenDecision[] = []
  for (const entry of asRecordList(pick(root, 'open_decisions_register', 'open_decisions'))) {
    const id = asString(pick(entry, 'id'))
    if (id === undefined) continue
    const ruling = asString(pick(entry, 'ruling'))
    const owner = asString(pick(entry, 'owner'))
    const note = asString(pick(entry, 'note'))
    openDecisions.push({
      id,
      decision: asString(pick(entry, 'decision')) ?? '',
      loadBearing: asBoolean(pick(entry, 'load_bearing', 'loadBearing')) ?? false,
      ...ruling === undefined ? {} : { ruling },
      ...owner === undefined ? {} : { owner },
      ...note === undefined ? {} : { note },
    })
  }

  const crossCuttingAc = asStringList(pick(root, 'cross_cutting_ac', 'crossCuttingAc'))
  const acceptanceIds = [...new Set([...transactions.flatMap(txn => txn.ac), ...crossCuttingAc])]

  const family = asString(pick(root, 'family'))
  const moduleName = asString(pick(root, 'module'))
  const status = asString(pick(root, 'status'))
  const shape = asString(pick(root, 'shape'))
  const riskTier = asString(pick(root, 'risk_tier', 'riskTier'))
  const aiCapability = asString(pick(root, 'ai_capability', 'aiCapability'))
  const doneWhen = asString(pick(root, 'done_when', 'doneWhen'))

  if (acceptanceIds.length === 0) warnings.push('packet.yaml declares no acceptance criteria')

  return {
    ...key === undefined ? {} : { key },
    ...title === undefined ? {} : { title },
    ...family === undefined ? {} : { family },
    ...moduleName === undefined ? {} : { module: moduleName },
    ...status === undefined ? {} : { status },
    ...shape === undefined ? {} : { shape },
    ...riskTier === undefined ? {} : { riskTier },
    ...classification === undefined ? {} : { classification },
    ...automation === undefined ? {} : { automation },
    ...aiCapability === undefined ? {} : { aiCapability },
    contexts: asStringList(pick(root, 'contexts')),
    dependsOn,
    downstreamConsumers: asStringList(pick(root, 'downstream_consumers', 'downstreamConsumers')),
    transactions,
    guards,
    stateMachines,
    screens: asStringList(pick(root, 'screens')),
    protectedPaths: asStringList(pick(root, 'protected_paths', 'protectedPaths')),
    acceptanceIds,
    goldenSet: asStringList(pick(root, 'golden_set', 'goldenSet')),
    crossCuttingAc,
    openDecisions,
    ...doneWhen === undefined ? {} : { doneWhen },
    warnings,
  }
}
