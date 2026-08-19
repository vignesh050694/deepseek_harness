/**
 * The structured result the reviewer child returns, and its validation.
 *
 * This is a model boundary: the child's structured capture is checked against
 * the requested schema by the subagent runtime, but a schema cannot say that a
 * line range is ordered or that a category is one the caller asked for. Those
 * checks live here, and a finding that fails them is dropped rather than
 * repaired — a review that silently invents a plausible line number is worse
 * than one that reports the finding against the whole file.
 *
 * @module @deepseek-ai/dsh-adversarial-review-subagent/src/findings
 */

import type { ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import type { ReviewCategory, ReviewFinding, ReviewSeverity } from '@deepseek-ai/dsh-adversarial-review'

/** Every severity the child may report, as the schema enumerates them. */
const SEVERITIES: readonly ReviewSeverity[] = Object.freeze(['blocker', 'critical', 'major', 'minor'])

/** Every category the child may report, as the schema enumerates them. */
const CATEGORIES: readonly ReviewCategory[] = Object.freeze(['bug', 'security', 'design', 'test', 'quality'])

/**
 * The reviewer child's forced output schema.
 *
 * `additionalProperties: false` everywhere and a closed `enum` on both
 * vocabularies keep the child from inventing a severity or category the seam
 * has no meaning for. Line numbers are `oneOf` integer-or-null because a
 * whole-file finding genuinely has none, and forcing a number there would make
 * the child pick one.
 */
export const REVIEW_OUTPUT_SCHEMA: ObjectJsonSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      description: 'Every problem found in the changes under review. Empty when nothing is wrong.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['filePath', 'startLine', 'endLine', 'severity', 'category', 'description', 'recommendation'],
        properties: {
          filePath: {
            type: 'string',
            description: 'Path of the file the finding is in, exactly as the brief spelled it.',
          },
          startLine: {
            description: 'First line of the finding, 1-based, or null for a finding about the whole file.',
            oneOf: [{ type: 'integer' }, { type: 'null' }],
          },
          endLine: {
            description: 'Last line of the finding, 1-based; equal to startLine for a single line, null with it.',
            oneOf: [{ type: 'integer' }, { type: 'null' }],
          },
          severity: {
            type: 'string',
            description: 'How much this should block acceptance.',
            enum: [...SEVERITIES],
          },
          category: {
            type: 'string',
            description: 'What kind of defect this is.',
            enum: [...CATEGORIES],
          },
          description: {
            type: 'string',
            description: 'What is wrong. State the defect, not what the code does.',
          },
          recommendation: {
            type: 'string',
            description: 'What to do about it, specifically enough to act on.',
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

/** Accept a 1-based line number, or null; anything else reads as "no line". */
function lineOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

/** Accept a non-blank string, or nothing. */
function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

/**
 * Validate one reported finding, or reject it.
 *
 * A finding without a file, a defect, or a recommendation is not actionable and
 * is dropped. A half-stated or inverted line range degrades to a whole-file
 * finding, which is true rather than merely well-formed.
 */
function readFinding(value: unknown, allowed: readonly ReviewCategory[]): ReviewFinding | null {
  if (typeof value !== 'object' || value === null) return null
  const source = value as Record<string, unknown>
  const filePath = textOrNull(field(source, 'filePath'))
  const description = textOrNull(field(source, 'description'))
  const recommendation = textOrNull(field(source, 'recommendation'))
  const severity = field(source, 'severity')
  const category = field(source, 'category')
  if (filePath === null || description === null || recommendation === null) return null
  if (typeof severity !== 'string' || !SEVERITIES.includes(severity as ReviewSeverity)) return null
  if (typeof category !== 'string' || !CATEGORIES.includes(category as ReviewCategory)) return null
  if (!allowed.includes(category as ReviewCategory)) return null

  const startLine = lineOrNull(field(source, 'startLine'))
  const reportedEnd = lineOrNull(field(source, 'endLine'))
  const endLine = startLine === null || reportedEnd === null || reportedEnd < startLine
    ? startLine
    : reportedEnd
  return {
    filePath,
    startLine,
    endLine: startLine === null ? null : endLine,
    severity: severity as ReviewSeverity,
    category: category as ReviewCategory,
    description,
    recommendation,
  }
}

/**
 * Read the child's structured result into findings, dropping what is not
 * actionable.
 * @param structured - the child's captured structured value.
 * @param allowed - the categories the caller asked for.
 * @returns every usable finding, in the order the child reported them.
 * @throws when the value is not the object the schema required, which means the capture failed.
 */
export function readFindings(
  structured: unknown,
  allowed: readonly ReviewCategory[],
): ReviewFinding[] {
  if (typeof structured !== 'object' || structured === null) {
    throw new Error('the reviewer returned no structured result')
  }
  const findings = field(structured as Record<string, unknown>, 'findings')
  if (!Array.isArray(findings)) {
    throw new Error('the reviewer\'s structured result carried no findings array')
  }
  const read: ReviewFinding[] = []
  for (const candidate of findings) {
    const finding = readFinding(candidate, allowed)
    if (finding !== null) read.push(finding)
  }
  return read
}
