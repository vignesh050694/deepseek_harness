/**
 * Reading Playwright's JSON report into case results.
 *
 * The report is a process boundary: it is produced by a program this package
 * does not control, at whatever version the workspace resolved. Every field is
 * therefore read defensively and a shape that does not carry what a case needs
 * leaves that case `error` rather than being guessed into a pass.
 *
 * @module @deepseek-ai/dsh-test-runner-playwright/src/report
 */

import type { TestCaseStatus } from '@deepseek-ai/dsh-test-run'

/** One attachment Playwright recorded for a case, as this package uses it. */
export interface ReportedAttachment {
  readonly contentType: string
  /** Absolute path of the artifact on the executing machine. */
  readonly path: string
  readonly name: string
}

/** What one spec in the report says happened, reduced to what a result needs. */
export interface ReportedSpec {
  /** Spec file path as the report names it, relative to the config's `testDir`. */
  readonly file: string
  readonly status: TestCaseStatus
  readonly durationMs: number
  /** The failure text, or null for a case that did not fail. */
  readonly failure: string | null
  /** The failure's stack, or null when the report carried none. */
  readonly stack: string | null
  /** Console and executor output the case produced, joined in report order. */
  readonly logs: string
  readonly attachments: readonly ReportedAttachment[]
}

/** Read a property from an unvalidated record. */
function field(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined
  const record = source as Record<string, unknown>
  return Object.hasOwn(record, key) ? record[key] : undefined
}

/** Read an array property, or an empty list when the report carried none. */
function list(source: unknown, key: string): readonly unknown[] {
  const value = field(source, key)
  return Array.isArray(value) ? value : []
}

/** Read a string property, or an empty string. */
function text(source: unknown, key: string): string {
  const value = field(source, key)
  return typeof value === 'string' ? stripAnsi(value) : ''
}

/**
 * Terminal color sequences Playwright writes into the report verbatim. They are
 * meaningful to a terminal and to nothing else: left in place, a failure a
 * person is trying to read arrives as `[2mexpect( [22m [31mlocator [39m`, with
 * the escapes shown as text in the middle of every phrase. Stripping happens
 * where strings are read out of the report, so no field can be missed.
 */
const ANSI_SEQUENCE = /\u001B\[[0-9;]*[A-Za-z]/gu

/** Remove terminal color sequences from one string the report carried. */
function stripAnsi(value: string): string {
  return value.replace(ANSI_SEQUENCE, '')
}

/**
 * Map Playwright's own status vocabulary onto the seam's.
 *
 * `timedOut` and `interrupted` become `failed` rather than `error`: the case
 * ran and did not satisfy its assertion in the time it was given, which is a
 * statement about the application. `error` is reserved for a case that never
 * ran at all.
 */
function statusOf(value: unknown): TestCaseStatus {
  switch (value) {
    case 'passed': return 'passed'
    case 'skipped': return 'skipped'
    case 'timedOut':
    case 'interrupted':
    case 'failed': return 'failed'
    default: return 'error'
  }
}

/** Join one result's stdout and stderr entries, whichever form they take. */
function outputOf(result: unknown): string {
  const lines: string[] = []
  for (const stream of ['stdout', 'stderr'] as const) {
    for (const entry of list(result, stream)) {
      if (typeof entry === 'string') lines.push(entry)
      else {
        const chunk = text(entry, 'text')
        if (chunk.length > 0) lines.push(chunk)
      }
    }
  }
  return lines.join('')
}

/** Read the first error a result recorded, as message and stack. */
function errorOf(result: unknown): { message: string | null; stack: string | null } {
  const errors = list(result, 'errors')
  const first = errors[0] ?? field(result, 'error')
  if (first === undefined) return { message: null, stack: null }
  const message = text(first, 'message')
  const stack = text(first, 'stack')
  return {
    message: message.length === 0 ? null : message,
    stack: stack.length === 0 ? null : stack,
  }
}

/** Read the image and text artifacts one result attached. */
function attachmentsOf(result: unknown): ReportedAttachment[] {
  const read: ReportedAttachment[] = []
  for (const entry of list(result, 'attachments')) {
    const path = text(entry, 'path')
    const contentType = text(entry, 'contentType')
    if (path.length === 0 || contentType.length === 0) continue
    read.push({ path, contentType, name: text(entry, 'name') })
  }
  return read
}

/**
 * Reduce one spec's test results to the last attempt.
 *
 * Playwright records one result per attempt when `retries` is set, and the last
 * one is the outcome the run stands on: an earlier attempt that failed and then
 * passed is a flake, not a failure, and reporting the first would contradict
 * Playwright's own exit code.
 */
function lastResult(spec: unknown): unknown {
  const tests = list(spec, 'tests')
  const results = list(tests[tests.length - 1], 'results')
  return results[results.length - 1]
}

/** Walk the report's nested suites, yielding every spec with the file it came from. */
function collectSpecs(suite: unknown, inherited: string, into: ReportedSpec[]): void {
  const file = text(suite, 'file')
  const owner = file.length === 0 ? inherited : file
  for (const spec of list(suite, 'specs')) {
    const result = lastResult(spec)
    const duration = field(result, 'duration')
    const { message, stack } = errorOf(result)
    const status = result === undefined ? 'error' : statusOf(field(result, 'status'))
    into.push({
      file: text(spec, 'file').length === 0 ? owner : text(spec, 'file'),
      status,
      durationMs: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration)
        : 0,
      failure: status === 'failed' || status === 'error'
        ? message ?? 'the case failed without reporting why'
        : null,
      stack,
      logs: outputOf(result),
      attachments: attachmentsOf(result),
    })
  }
  for (const child of list(suite, 'suites')) collectSpecs(child, owner, into)
}

/** What one whole report says, before it is joined back to the cases that produced it. */
export interface ParsedReport {
  /** Every spec the report carried, in the order it listed them. */
  readonly specs: readonly ReportedSpec[]
  /**
   * Errors the report recorded outside any spec — a spec file that failed to
   * load reports here and produces no spec at all, which is why a case with no
   * spec is `error` rather than missing.
   */
  readonly errors: readonly string[]
}

/**
 * Read Playwright's JSON report.
 * @param document - the report file's contents.
 * @returns every spec and every suite-level error the report carried.
 * @throws when the document is not JSON, which means the run produced no report.
 */
export function parseReport(document: string): ParsedReport {
  const parsed: unknown = JSON.parse(document)
  const specs: ReportedSpec[] = []
  for (const suite of list(parsed, 'suites')) collectSpecs(suite, '', specs)
  const errors: string[] = []
  for (const error of list(parsed, 'errors')) {
    const message = text(error, 'message')
    if (message.length > 0) errors.push(message)
  }
  return { specs, errors }
}
