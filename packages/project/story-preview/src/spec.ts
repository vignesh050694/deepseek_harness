/**
 * Durable storage-domain declaration for the story-preview domain.
 *
 * One table keyed by run id rather than a global list: a preview is written on
 * every state change of every run being previewed at once, and a shared
 * document would make each of those a rewrite of all of them. A table also
 * gives the reaper the only read it needs — one record, by the run it belongs
 * to.
 *
 * Sessions are stored at all for one reason: a dev server is a process on
 * another machine that outlives this one. A harness restarted while a preview
 * ran must still be able to find and kill it, and the pid and checkout path
 * that make that possible live nowhere else.
 *
 * @module @deepseek-ai/dsh-story-preview/src/spec
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { StoryPreview } from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Port numbers accepted at the durable boundary; 0 is never a bound port. */
const port = z.number().int().min(1).max(65_535)

/** Runtime schema for one stored preview session. */
export const storyPreviewSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  state: z.union([
    z.literal('starting'),
    z.literal('ready'),
    z.literal('stopped'),
    z.literal('failed'),
  ]),
  command: z.string(),
  template: z.string().optional(),
  source: z.union([
    z.literal('configured'),
    z.literal('operator'),
    z.literal('detected'),
  ]),
  remotePort: port,
  localPort: port.optional(),
  url: z.string().optional(),
  pid: nonNegativeSafeInteger.optional(),
  logPath: z.string(),
  log: z.string(),
  failure: z.string().optional(),
  startedAt: nonNegativeSafeInteger,
  readyAt: nonNegativeSafeInteger.optional(),
  stoppedAt: nonNegativeSafeInteger.optional(),
}) as unknown as z.ZodType<StoryPreview>

/** The story-preview domain: one session per run, keyed by run id. */
export const storyPreviewDomainSpec = defineDomain({
  name: 'story_preview',
  version: 0,
  tables: {
    sessions: domainTable<string, StoryPreview>(storyPreviewSchema),
  },
})
