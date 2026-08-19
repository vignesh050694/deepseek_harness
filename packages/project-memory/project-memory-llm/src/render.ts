/**
 * Prompt assembly and budgeting for the project-memory summarizer: the stable
 * instruction text, the byte budget that decides how much workspace content
 * reaches one request, and the sampling note the digest carries.
 * @module @deepseek-ai/dsh-project-memory-llm/render
 */

import { Buffer } from 'node:buffer'

/** Instruction text sent as the summarization request's system prompt. */
export const SUMMARIZER_SYSTEM_PROMPT = `You are summarizing a software project into a short reference digest for an AI coding assistant that will work in it.

Write GitHub-flavored Markdown with these sections, in this order, omitting any section the material does not support:

## Purpose
One or two sentences: what this project is and who it is for.

## Tech stack
Frontend, backend, data stores, and deployment, as a short list. Name only what the files show.

## Layout
The directories that matter, two levels deep at most, each with a few words on what lives there.

## Entry points
The files a newcomer opens first: process entry points, route or controller roots, and primary configuration.

## Recent changes
What the latest commits indicate is being worked on. Omit this section entirely when no commit log is provided.

Rules:
- Describe only what the provided material shows. Never guess a framework, a database, or a deployment target from a file name alone.
- Stay under 400 words. This text is prepended to every future conversation, so every sentence costs tokens forever.
- Do not include code blocks, credentials, or file contents verbatim.
- Do not address the reader or describe your own process. Write the digest and nothing else.`

/** The digest stored for a workspace that holds no readable source. */
export const EMPTY_DIGEST = 'Empty workspace. No source code detected.'

/** One file's content, ready to be framed into the request. */
export interface SourceFile {
  /** Workspace-relative path. */
  readonly path: string
  /** File content, already read and known to be text. */
  readonly content: string
}

/** The assembled request text and what it managed to include. */
export interface SummarizerInput {
  /** The user-role text sent alongside {@link SUMMARIZER_SYSTEM_PROMPT}. */
  readonly text: string
  /** How many files' contents reached the request. */
  readonly sampledFiles: number
}

/**
 * Truncate to a UTF-8 byte budget without emitting a partial code point. A
 * cut buffer decodes its trailing partial sequence as U+FFFD, so that one
 * character is dropped when present.
 * @param value - Text to truncate.
 * @param maxBytes - Budget in UTF-8 bytes.
 * @returns the text, cut to fit.
 */
export function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length <= maxBytes) return value
  const cut = bytes.subarray(0, maxBytes).toString('utf8')
  return cut.endsWith('�') ? cut.slice(0, -1) : cut
}

/**
 * The note a digest carries when the workspace was too large to read whole.
 * It is model-visible and person-visible: a reader has to know the digest
 * describes a sample rather than the project entire.
 * @param sampled - Files whose contents reached the request.
 * @param total - Files the enumeration found.
 * @returns the note line.
 */
export function samplingNote(sampled: number, total: number): string {
  return `Sampled ${String(sampled)}/${String(total)} files due to workspace size.`
}

/**
 * Assemble the summarization request. Files are framed in the order given —
 * the scan puts project-describing files first — and the budget cuts from the
 * end, so exhausting it drops the least descriptive material rather than the
 * README. A file that cannot fit whole is included truncated when at least
 * some of it fits, because a partial manifest still names dependencies.
 * @param options - Workspace path, ordered files, commit log, and the budget.
 * @returns the request text and how many files it carries.
 */
export function buildSummarizerInput(options: {
  workspacePath: string
  files: readonly SourceFile[]
  totalFiles: number
  commits: readonly string[]
  maxInputBytes: number
}): SummarizerInput {
  const header = `Project directory: ${options.workspacePath}\nFiles found: ${String(options.totalFiles)}\n`
  const commitBlock = options.commits.length === 0
    ? ''
    : `\n## Recent commits\n${options.commits.map(line => `- ${line}`).join('\n')}\n`
  // The commit log is small and describes current work, so it is reserved
  // before file content competes for the remaining budget.
  const reserved = Buffer.byteLength(header, 'utf8') + Buffer.byteLength(commitBlock, 'utf8')
  let remaining = Math.max(0, options.maxInputBytes - reserved)
  const sections: string[] = []
  let sampledFiles = 0
  for (const file of options.files) {
    const opening = `\n## ${file.path}\n\n`
    // The section's own trailing newline is part of what it costs; charging
    // only the heading would let each file overshoot the budget by a byte.
    const framingBytes = Buffer.byteLength(opening, 'utf8') + 1
    // A heading with no room for content teaches the model nothing.
    if (remaining <= framingBytes) break
    const body = truncateUtf8(file.content, remaining - framingBytes)
    if (body.length === 0) break
    sections.push(`${opening}${body}\n`)
    sampledFiles += 1
    remaining -= framingBytes + Buffer.byteLength(body, 'utf8')
  }
  return {
    text: `${header}${commitBlock}${sections.join('')}`,
    sampledFiles,
  }
}
