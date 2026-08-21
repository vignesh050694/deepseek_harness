/**
 * Turning what Playwright left on disk into evidence the seam can store.
 *
 * Screenshots move into the attachment store rather than into the durable test
 * row: the store owns the bytes and answers for them over the session-authorized
 * path the chat already uses for images, which keeps one run's record bounded by
 * the number of screenshots rather than by their size.
 *
 * @module @deepseek-ai/dsh-test-runner-playwright/src/evidence
 */

import { Buffer } from 'node:buffer'
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ReportedAttachment } from './report.ts'

/** Image media types the attachment seam accepts, keyed by the content type Playwright reports. */
const IMAGE_TYPES: Readonly<Record<string, ImageMediaType>> = Object.freeze({
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
})

/**
 * Truncate text to a UTF-8 byte bound, keeping the TAIL.
 *
 * The tail is what a reader needs: a failing case's last lines carry the
 * assertion that failed, while its first lines carry setup noise. Truncation is
 * marked so a short log and a truncated one cannot be confused.
 *
 * @param value - the text to bound.
 * @param maxBytes - the UTF-8 byte bound.
 * @returns the text, or its marked tail.
 */
export function boundText(value: string, maxBytes: number): string {
  const encoded = Buffer.from(value, 'utf8')
  if (encoded.byteLength <= maxBytes) return value
  const marker = '... earlier output was dropped to fit the evidence budget\n'
  const room = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'))
  // Decoding a slice that lands mid-character yields the replacement character
  // rather than throwing, so the bound holds even for multi-byte output.
  return marker + encoded.subarray(encoded.byteLength - room).toString('utf8')
}

/**
 * Move one case's image artifacts into the attachment store.
 *
 * An artifact that cannot be read or that the store refuses is skipped rather
 * than failing the case: the case's own status is what the reader came for, and
 * losing a screenshot must not turn an observed failure into an unexplained one.
 *
 * @param ctx - context carrying the filesystem and attachment seams.
 * @param attachments - the artifacts Playwright recorded for this case.
 * @param limit - how many screenshots to keep for one case.
 * @param signal - aborts each read.
 * @returns the stored references, in capture order.
 */
export async function storeScreenshots(
  ctx: Context,
  attachments: readonly ReportedAttachment[],
  limit: number,
  signal: AbortSignal,
): Promise<ImageAttachmentRef[]> {
  const stored: ImageAttachmentRef[] = []
  for (const attachment of attachments) {
    if (stored.length >= limit) break
    const mediaType = IMAGE_TYPES[attachment.contentType]
    if (mediaType === undefined) continue
    try {
      const target = await ctx.fs.resolve(attachment.path, { signal })
      const data = await ctx.fs.readBytes(target, signal, ctx.attachments.imageLimits.maxImageBytes)
      stored.push(await ctx.attachments.saveImage({
        data,
        mediaType,
        ...(attachment.name === '' ? {} : { name: attachment.name }),
      }))
    } catch {
      // The artifact is gone, unreadable, or larger than the store accepts. The
      // case's status and failure text are unaffected, and nothing else in this
      // package reads the artifact, so there is no other path to fall back to.
      continue
    }
  }
  return stored
}
