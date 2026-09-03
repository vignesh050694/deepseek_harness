/**
 * Client-facing type re-exports for the story-preview domain. Deliberately
 * types and the error class only: the host entry carries the cordis `Context`
 * merge, the SSH transport and `node:net`, none of which a browser bundle may
 * load.
 * @module @deepseek-ai/dsh-story-preview/client
 */

export type * from './types.ts'
export { StoryPreviewError } from './runtime.ts'
export type { StoryPreviewErrorCode } from './runtime.ts'
