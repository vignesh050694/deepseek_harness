/**
 * Reading one of the reviewing child's tool calls as a line a person can
 * follow, so a run under way says what it is doing instead of only that it is
 * doing something.
 *
 * Pure and free of seam imports: the mapping from a tool call to reader-facing
 * text is the only judgement here, and it is the same whichever event stream
 * delivered the call.
 *
 * @module @deepseek-ai/dsh-adversarial-review-subagent/src/progress
 */

/**
 * Argument keys that name what a call acts on, most specific first. `file_path`
 * is the read tool's, and is the only one that identifies a file the reviewer
 * opened; the rest name a search rather than a file.
 */
const TARGET_KEYS: readonly string[] = ['file_path', 'pattern', 'path']

/** The argument key whose value is a file the reviewer opened. */
const FILE_KEY = 'file_path'

/** Longest target text kept in a progress line before it is cut short. */
const MAX_TARGET_CHARS = 120

/** One of the reviewing child's tool calls, read for display. */
export interface ToolActivity {
  /** The call as a reader should read it: the tool name and what it acts on. */
  readonly detail: string
  /**
   * The workspace file this call opened, or null when the call opened none.
   * Only a file read counts, so the examined-file count reports files rather
   * than searches.
   */
  readonly filePath: string | null
}

/** Cut over-long target text rather than letting one call fill the progress line. */
function bounded(target: string): string {
  return target.length <= MAX_TARGET_CHARS ? target : `${target.slice(0, MAX_TARGET_CHARS)}…`
}

/**
 * Read the arguments the model produced as a plain object.
 *
 * The model writes this JSON, so it is untrusted text rather than a typed
 * value: anything unparseable or non-object yields no arguments, and the call
 * still reports its tool name.
 */
function parseArguments(argumentsJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(argumentsJson)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    // A model-produced argument string that is not JSON: the tool call itself
    // fails downstream, and progress reports the tool name without a target.
    return {}
  }
}

/**
 * Describe one tool call for the progress line.
 * @param name - the tool the model invoked.
 * @param argumentsJson - the raw argument JSON exactly as the model produced it.
 * @returns the reader-facing line and the file the call opened, if any.
 */
export function readToolActivity(name: string, argumentsJson: string): ToolActivity {
  const args = parseArguments(argumentsJson)
  const key = TARGET_KEYS.find(candidate => typeof args[candidate] === 'string' && args[candidate] !== '')
  if (key === undefined) return { detail: name, filePath: null }
  const target = args[key] as string
  return {
    detail: `${name} ${bounded(target)}`,
    filePath: key === FILE_KEY ? target : null,
  }
}
