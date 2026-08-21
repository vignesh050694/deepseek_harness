/**
 * The `.env` document reader: plain assignments only, never evaluated.
 * @module @deepseek-ai/dsh-project-deployment/src/dotenv
 */

import { isValidKey } from './ref.ts'
import type { DotenvEntry } from './types.ts'

/** One assignment line: an optional `export`, a name, `=`, and the rest of the line. */
const ASSIGNMENT = /^\s*(?:export\s+)?([^\s=]+)\s*=(.*)$/

/** A line that contributes nothing: blank, or a comment. */
const IGNORED = /^\s*(?:#.*)?$/

/** Why one line of a `.env` document could not be read. */
export interface DotenvProblem {
  /** 1-based line number in the submitted document. */
  readonly line: number
  /** What is wrong with it, phrased for the person who uploaded the file. */
  readonly message: string
}

/** A document either yields every entry it holds, or names the lines that stopped it. */
export type DotenvParse =
  | { readonly ok: true; readonly entries: readonly DotenvEntry[] }
  | { readonly ok: false; readonly problems: readonly DotenvProblem[] }

/**
 * Strip one layer of surrounding quotes from a value.
 *
 * A single-quoted value is literal, and a double-quoted one is returned
 * literally too: this reader never expands `$NAME`, never runs `$(…)`, and
 * never unescapes, because a `.env` file arrives from outside the harness and
 * anything it can make this process compute is a way in. An unquoted value
 * keeps its inline comment only when nothing separates it from the value, on
 * the same rule every `.env` reader follows.
 */
function readValue(raw: string): string {
  const trimmed = raw.trim()
  const first = trimmed.at(0)
  if ((first === '"' || first === '\'') && trimmed.length > 1 && trimmed.endsWith(first)) {
    return trimmed.slice(1, -1)
  }
  const comment = trimmed.search(/\s#/)
  return comment === -1 ? trimmed : trimmed.slice(0, comment).trimEnd()
}

/**
 * Read a `.env` document into its entries.
 *
 * Every line has to be a blank, a comment, or one assignment. A line that is
 * none of those stops the whole import and is reported with its number rather
 * than skipped: a file whose half was silently dropped looks exactly like one
 * that imported cleanly, and the missing variable surfaces later as a command
 * that fails for no visible reason.
 * @param document - The file's text.
 * @returns every entry in document order, or the lines that could not be read.
 */
export function parseDotenv(document: string): DotenvParse {
  const entries: DotenvEntry[] = []
  const problems: DotenvProblem[] = []
  const lines = document.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    if (IGNORED.test(line)) continue
    const match = ASSIGNMENT.exec(line)
    if (match === null) {
      problems.push({ line: index + 1, message: 'not a KEY=value assignment' })
      continue
    }
    const key = (match[1] as string).trim()
    if (!isValidKey(key)) {
      problems.push({ line: index + 1, message: `"${key}" is not a valid environment-variable name` })
      continue
    }
    entries.push({ key, value: readValue(match[2] as string) })
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, entries }
}
