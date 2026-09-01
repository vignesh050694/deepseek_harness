/**
 * Client-facing type re-exports for the story-run domain. Deliberately types
 * and the error class only: the host entry carries the cordis `Context` merge
 * and the SSH transport, neither of which a browser bundle may load.
 * @module @deepseek-ai/dsh-story-run/client
 */

export type * from './types.ts'
export { StoryRunError } from './runtime.ts'
export type { StoryRunErrorCode } from './runtime.ts'
