/**
 * Client-facing type re-exports for the spec-packet domain. Deliberately types
 * and the error class only: the host entry carries the cordis `Context` merge,
 * `node:crypto` and the archive reader, none of which a browser bundle may
 * load.
 * @module @deepseek-ai/dsh-spec-packet/client
 */

export type * from './types.ts'
export { SpecPacketError } from './runtime.ts'
export type { SpecPacketErrorCode } from './runtime.ts'
