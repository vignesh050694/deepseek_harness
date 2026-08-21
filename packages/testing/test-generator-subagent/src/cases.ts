/**
 * The structured result the generating child returns, and its validation.
 *
 * This is a model boundary. The subagent runtime checks the child's capture
 * against the requested schema, but a schema cannot say that a case names a
 * kind a runner exists for, or that its code is non-empty. Those checks live
 * here, and a case that fails them is dropped rather than repaired: a suite
 * that silently ships an empty test would report a pass nobody earned.
 *
 * @module @deepseek-ai/dsh-test-generator-subagent/src/cases
 */

import type { TestCase, TestKind } from '@deepseek-ai/dsh-test-run'
import type { ObjectJsonSchema } from '@deepseek-ai/dsh-tools'

/** One case as the generator returns it, before the seam assigns identity. */
export type WrittenTestCase = Omit<TestCase, 'caseId' | 'origin'>

/** Every kind the child may write, as the schema enumerates them. */
const KINDS: readonly TestKind[] = Object.freeze(['frontend', 'backend'])

/**
 * The generating child's forced output schema.
 *
 * `additionalProperties: false` everywhere and a closed `enum` on the kind keep
 * the child from inventing a framework the seam has no runner for. `criterion`
 * is string-or-null because a case covering a path the criteria never mention
 * genuinely covers none, and forcing a string there would make the child
 * paraphrase one into existence and report coverage nobody asked for.
 */
export const TEST_CASE_OUTPUT_SCHEMA: ObjectJsonSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['cases'],
  properties: {
    cases: {
      type: 'array',
      description: 'Every test case covering the changes. Empty when the changes are untestable.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'kind', 'criterion', 'code', 'expectation'],
        properties: {
          name: {
            type: 'string',
            description: 'Name of the case, matching the acceptance-criteria scenario it covers.',
          },
          kind: {
            type: 'string',
            description: 'Which half of the application this case exercises.',
            enum: [...KINDS],
          },
          criterion: {
            description:
              'The acceptance-criteria scenario this case covers, copied verbatim, '
              + 'or null when the case covers none of them.',
            oneOf: [{ type: 'string' }, { type: 'null' }],
          },
          code: {
            type: 'string',
            description:
              'The complete test source, in the framework the kind implies. '
              + 'It must run as given, with no placeholder left to fill in.',
          },
          expectation: {
            type: 'string',
            description: 'What this case treats as a pass, in one sentence a reader can check.',
          },
        },
      },
    },
  },
} as const satisfies ObjectJsonSchema)

/** Read a property from an unvalidated record. */
function field(source: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(source, key) ? source[key] : undefined
}

/** Accept a non-blank string, or nothing. */
function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

/**
 * Validate one written case, or reject it.
 *
 * A case without a name, executable code, or a stated expectation cannot be
 * run or read, and a case naming a kind no runner executes would be dropped by
 * the seam anyway — refusing it here is what lets the caller see how many the
 * child wasted on a framework this deployment does not run.
 */
function readCase(value: unknown, kinds: readonly TestKind[]): WrittenTestCase | null {
  if (typeof value !== 'object' || value === null) return null
  const source = value as Record<string, unknown>
  const name = textOrNull(field(source, 'name'))
  const code = textOrNull(field(source, 'code'))
  const expectation = textOrNull(field(source, 'expectation'))
  const kind = field(source, 'kind')
  if (name === null || code === null || expectation === null) return null
  if (typeof kind !== 'string' || !kinds.includes(kind as TestKind)) return null
  return {
    name,
    kind: kind as TestKind,
    criterion: textOrNull(field(source, 'criterion')),
    code,
    expectation,
  }
}

/**
 * Read the child's structured result into cases, dropping what cannot run.
 * @param structured - the child's captured structured value.
 * @param kinds - the kinds a runner is registered for.
 * @returns every usable case, in the order the child wrote them.
 * @throws when the value is not the object the schema required, which means the capture failed.
 */
export function readCases(structured: unknown, kinds: readonly TestKind[]): WrittenTestCase[] {
  if (typeof structured !== 'object' || structured === null) {
    throw new Error('the test generator returned no structured result')
  }
  const cases = field(structured as Record<string, unknown>, 'cases')
  if (!Array.isArray(cases)) {
    throw new Error('the test generator\'s structured result carried no cases array')
  }
  const read: WrittenTestCase[] = []
  for (const candidate of cases) {
    const written = readCase(candidate, kinds)
    if (written !== null) read.push(written)
  }
  return read
}
