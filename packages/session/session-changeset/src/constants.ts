/**
 * Advisory note strings a changeset carries. They are values rather than
 * types, so they live outside `types.ts` and stay readable by a Host consumer
 * that wants to recognize a note instead of re-spelling it.
 * @module @deepseek-ai/dsh-session-changeset/src/constants
 */

/** Returned for a message that triggered no file operation. */
export const NO_CHANGES_NOTE = 'This message did not modify any files.'

/** Recorded on a changeset whose diffs lost lines to the per-file cap. */
export const LARGE_CHANGESET_NOTE = 'Large changeset. Full diffs available in git history.'
