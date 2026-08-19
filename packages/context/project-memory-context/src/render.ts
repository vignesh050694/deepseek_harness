/**
 * The model-visible framing of a project-memory digest, and the identity that
 * decides whether a session has already received it.
 * @module @deepseek-ai/dsh-project-memory-context/render
 */

import { createHash } from 'node:crypto'

/**
 * Neutralize a literal `</system-reminder>` in repository-controlled text.
 * A digest is written by a model from files a repository owns, so it must not
 * be able to close the frame this plugin puts around it.
 * @param value - Digest text as stored.
 * @returns the text with any closing tag defused.
 */
export function escapeReminderClose(value: string): string {
  return value.replaceAll('</system-reminder>', '<⁄system-reminder>')
}

/**
 * Identify one injected digest. Two sessions receiving the same text produce
 * the same identity, so a resume can tell "already delivered" from "changed
 * since".
 * @param digest - Digest text as stored.
 * @returns the hex SHA-1 of the text.
 */
export function digestIdentity(digest: string): string {
  return createHash('sha1').update(digest).digest('hex')
}

/**
 * Frame one digest as the text a session receives. The wording tells the
 * model what the digest is, how stale it may be, and that it does not
 * override anything the person says — the same standing this repository gives
 * workspace instruction files.
 * @param options - The digest, when it was generated, and the workspace title.
 * @returns the complete model-visible text.
 */
export function renderProjectMemory(options: {
  digest: string
  generatedAt: string
  workspaceTitle: string
}): string {
  return `<system-reminder>
Project memory for the workspace "${escapeReminderClose(options.workspaceTitle)}", summarized at ${options.generatedAt}.

This is a generated summary of the project, not a substitute for reading it. It may be out of date, and it may be wrong about details. Prefer what you read in the files, and prefer what the user tells you over both. Do not mention this summary to the user unless they ask about it.

${escapeReminderClose(options.digest)}
</system-reminder>`
}
