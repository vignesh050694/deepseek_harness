/**
 * Durable storage-domain declaration for the root-scoped remote-host store.
 * One global singleton — a deployment's sandbox configurations are shared
 * across every session, exactly as the Settings page that edits them is — so
 * the spec declares a `global` slot rather than a keyed table.
 *
 * Nothing here holds credential material: {@link remoteHostSchema} projects
 * only `authKind`, and the value it names lives in the credential seam. The
 * durable document is therefore safe to read, copy, and render.
 *
 * @module @deepseek-ai/dsh-remote-host/src/spec
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type { RemoteHost, RemoteHostListResult } from './types.ts'

const epochMillis = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for one stored configuration. Branded ids infer structurally. */
export const remoteHostSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65_535),
  username: z.string().min(1),
  authKind: z.union([z.literal('password'), z.literal('privateKey')]),
  workdir: z.string().optional(),
  hostKeyFingerprint: z.string().optional(),
  createdAt: epochMillis,
  updatedAt: epochMillis,
  verifiedAt: epochMillis.optional(),
}) as unknown as z.ZodType<RemoteHost>

/** Runtime schema for the whole shared configuration list. */
export const remoteHostListSchema = z.object({
  hosts: z.array(remoteHostSchema),
}) as unknown as z.ZodType<RemoteHostListResult>

/** The root-scoped remote-host domain: one global list, no per-session rows. */
export const remoteHostDomainSpec = defineDomain({
  name: 'remote_host',
  version: 0,
  global: {
    schema: remoteHostListSchema,
    initial: { hosts: [] },
  },
  tables: {},
})
