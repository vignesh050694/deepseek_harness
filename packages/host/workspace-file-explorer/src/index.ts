/**
 * Workspace-scoped file explorer service: read-only directory listing and file
 * content retrieval. Reads are confined to the workspace root; the service
 * enforces path containment and respects `.gitignore` patterns.
 *
 * Two methods:
 * - {@link WorkspaceFileExplorer.listEntries} — list direct children of a
 *   directory within the workspace, filtered by `.gitignore` rules and a
 *   built-in ignore set.
 * - {@link WorkspaceFileExplorer.readFile} — read a text or image file,
 *   returning its content (text or base64-encoded bytes) with a media-type
 *   hint and a truncated flag when the file exceeds a size bound.
 *
 * Both methods validate the workspace id against the workspace registry and
 * ensure the resolved path stays inside the workspace root — path traversal
 * attempts are rejected.
 * @module @deepseek-ai/dsh-host-workspace-file-explorer
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { join, basename, extname } from 'node:path'

/** Default per-level entry bound (follows GitHub's directory-listing cap). */
const DEFAULT_MAX_ENTRIES = 1000

/** Default byte cap for a text file returned by readFile. */
const DEFAULT_MAX_TEXT_BYTES = 512 * 1024

/** Default byte cap for an image returned by readFile (base64-encoded). */
const DEFAULT_MAX_IMAGE_BYTES = 2 * 1024 * 1024

/** Caps applied when the plugin is mounted without a `config` entry. */
const DEFAULT_CONFIG: Config = {
  maxEntries: DEFAULT_MAX_ENTRIES,
  maxTextBytes: DEFAULT_MAX_TEXT_BYTES,
  maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
}

/** File extensions recognised as inline-previewable images (lower-cased, no dot). */
const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif',
])

/** The global ignore set: patterns applied in every directory regardless of `.gitignore`. */
const GLOBAL_IGNORE_PATTERNS: readonly IgnorePattern[] = [
  namePattern('.git', true),
  namePattern('.DS_Store', false),
  namePattern('Thumbs.db', false),
]

/** Parsed ignore rule with its directory-only flag. */
interface IgnorePattern {
  /** Exact base-name match (no wildcards). */
  readonly name: string
  /** Only ignore directories. */
  readonly directoryOnly: boolean
}

/** One entry in the listing response sent over the wire. */
export interface ExplorerEntry {
  /** Base name of the child. */
  readonly name: string
  /** Relative path from workspace root, using forward slashes. */
  readonly path: string
  /** `'file'` or `'directory'`. */
  readonly kind: 'file' | 'directory'
  /** Whether the entry is hidden (dot-prefixed on POSIX). */
  readonly hidden: boolean
}

/** Result of a readFile call. */
export interface ExplorerFileContent {
  /** UTF-8 text content, or base64-encoded bytes for images/binary. */
  readonly content: string
  /** `'utf8'` for text files, `'base64'` for images and binary. */
  readonly encoding: 'utf8' | 'base64'
  /** MIME media type inferred from the file extension. */
  readonly mediaType: string | undefined
  /** Byte size of the original file. */
  readonly size: number
  /** Whether the content was truncated to the byte cap. */
  readonly truncated: boolean
}

/** Validated plugin configuration. */
export interface Config {
  /** Complete-result bound of one listing level; see {@link WorkspaceFileExplorer}. */
  maxEntries: number
  /** Byte cap for text content returned by readFile. */
  maxTextBytes: number
  /** Byte cap for image/binary content returned by readFile. */
  maxImageBytes: number
}

/** Construct a single-name exact-match pattern. */
function namePattern(name: string, directoryOnly: boolean): IgnorePattern {
  return { name, directoryOnly }
}

/** True when the entry name starts with a POSIX dot. */
function isHidden(name: string): boolean {
  return name.startsWith('.')
}

/** Read `.gitignore` rules from the workspace root to the given relative directory. */
async function gitignoreRules(
  fs: FileSystem,
  rootTarget: Awaited<ReturnType<FileSystem['resolve']>>,
  relDir: string,
): Promise<readonly IgnorePattern[]> {
  const patterns: IgnorePattern[] = []
  const segments = relDir === '' ? [] : relDir.split('/')
  // Walk from root to the target directory, collecting .gitignore rules.
  for (let i = 0; i <= segments.length; i++) {
    const ancestorRel = segments.slice(0, i).join('/')
    const ignoreTarget = await fs.resolve(join(rootTarget.displayPath, ancestorRel, '.gitignore')).catch(() => undefined)
    if (ignoreTarget === undefined) continue
    try {
      const text = await fs.readText(ignoreTarget)
      for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '' || trimmed.startsWith('#')) continue
        const directoryOnly = trimmed.endsWith('/')
        const pattern = directoryOnly ? trimmed.slice(0, -1) : trimmed
        // Unanchored names without slashes match any path component.
        if (!pattern.includes('/') && !pattern.startsWith('/')) {
          patterns.push(namePattern(basename(pattern), directoryOnly))
        }
        // Skip anchored or slash-containing patterns for now — they require
        // relative-path matching beyond the current simple name-match model.
      }
    } catch {
      // .gitignore read failure: skip silently.
    }
  }
  return patterns
}

/** True when the name matches any pattern in the list. */
function matchesIgnore(name: string, isDir: boolean, patterns: readonly IgnorePattern[]): boolean {
  for (const p of patterns) {
    if (p.name === name && (!p.directoryOnly || isDir)) return true
  }
  return false
}

/** Infer a simple MIME media type from the file extension. */
function mediaTypeFor(ext: string): string | undefined {
  switch (ext.toLowerCase()) {
    case '.png': return 'image/png'
    case '.jpg': case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.svg': return 'image/svg+xml'
    case '.bmp': return 'image/bmp'
    case '.ico': return 'image/x-icon'
    case '.avif': return 'image/avif'
    case '.json': return 'application/json'
    case '.md': return 'text/markdown'
    case '.html': case '.htm': return 'text/html'
    case '.css': return 'text/css'
    case '.js': case '.mjs': case '.cjs': return 'text/javascript'
    case '.ts': case '.tsx': case '.jsx': return 'text/typescript'
    case '.py': return 'text/x-python'
    case '.yaml': case '.yml': return 'text/yaml'
    case '.toml': return 'application/toml'
    case '.xml': return 'application/xml'
    case '.csv': return 'text/csv'
    case '.txt': case '.log': return 'text/plain'
    case '.pdf': return 'application/pdf'
    default: return undefined
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceFileExplorer: WorkspaceFileExplorer
  }
}

/**
 * Workspace-scoped read-only file explorer service. Resolves workspace ids
 * through the workspace registry, reads directory entries and file content
 * through the filesystem seam, and enforces `.gitignore` filtering and
 * path-containment on every call.
 */
export default class WorkspaceFileExplorer extends Service {
  /**
   * Both dependencies are mandatory: every method resolves the workspace
   * through the registry and reads through the filesystem seam, so neither
   * absence leaves a listing this service could still answer.
   */
  static inject = ['fs', 'workspaceRegistry']

  /**
   * @param ctx - Cordis context carrying the filesystem seam and workspace registry.
   * @param config - validated plugin config; omitted takes the built-in caps.
   */
  constructor(ctx: Context, private readonly config: Config = DEFAULT_CONFIG) {
    super(ctx, 'workspaceFileExplorer')
  }

  /**
   * List direct children of a directory within a workspace, filtered by
   * `.gitignore` rules and the built-in ignore set. The resolved directory is
   * validated to be inside the workspace root; path-traversal attempts are
   * rejected.
   * @param workspaceId - target workspace.
   * @param relDir - relative directory path from workspace root; `''` or
   *   `undefined` lists the root itself.
   * @param signal - aborts the filesystem reads.
   * @returns the filtered entry list and a `truncated` flag.
   */
  async listEntries(
    workspaceId: WorkspaceId,
    relDir: string = '',
    signal?: AbortSignal,
  ): Promise<{ entries: ExplorerEntry[]; truncated: boolean }> {
    const workspace = this.resolveWorkspace(workspaceId)
    const rootTarget = await this.ctx.fs.resolve(workspace.path)
    const safeRel = this.validateRelativePath(workspaceId, relDir)
    const target = await this.ctx.fs.resolve(join(workspace.path, safeRel), signal === undefined ? undefined : { signal })
    // Containment check after resolve (resolve may follow symlinks).
    if (!this.ctx.fs.contains(rootTarget, target)) {
      throw new FileExplorerError('path-outside-workspace', workspaceId, safeRel)
    }

    const rawEntries = await this.ctx.fs.listDir(target, signal)

    // Build ignore set: global + workspace-root .gitignore + directory-local .gitignore.
    const ignorePatterns: IgnorePattern[] = [...GLOBAL_IGNORE_PATTERNS]
    const dirPatterns = await gitignoreRules(this.ctx.fs, rootTarget, safeRel)
    ignorePatterns.push(...dirPatterns)

    const kept: ExplorerEntry[] = []
    let truncated = false
    for (const raw of rawEntries) {
      const isDir = raw.type === 'directory'
      if (matchesIgnore(raw.name, isDir, ignorePatterns)) continue
      if (kept.length >= this.config.maxEntries) {
        truncated = true
        break
      }
      const entryRel = safeRel === '' ? raw.name : `${safeRel}/${raw.name}`
      kept.push({
        name: raw.name,
        path: entryRel,
        kind: isDir ? 'directory' : 'file',
        hidden: isHidden(raw.name),
      })
    }
    // `truncated` reports only the maxEntries cap. Ignore-filtered children are
    // a complete result for this level, not a partial one, so a directory
    // holding a `.git` or a `.gitignore`d name must not claim truncation.
    return { entries: kept, truncated }
  }

  /**
   * Read a file within a workspace. Text files are returned as UTF-8; images
   * are returned as base64 with a media-type hint; binary files that fail
   * the text-decoding gate are returned as base64 with a "cannot preview"
   * media type. Large files exceeding the configured cap report `truncated`
   * and do not load the full content.
   * @param workspaceId - target workspace.
   * @param relPath - relative file path from workspace root.
   * @param signal - aborts the filesystem reads.
   * @returns the file content, encoding, media type, size, and truncation flag.
   */
  async readFile(
    workspaceId: WorkspaceId,
    relPath: string,
    signal?: AbortSignal,
  ): Promise<ExplorerFileContent> {
    const workspace = this.resolveWorkspace(workspaceId)
    const rootTarget = await this.ctx.fs.resolve(workspace.path)
    const safeRel = this.validateRelativePath(workspaceId, relPath)
    if (safeRel === '') {
      throw new FileExplorerError('not-a-file', workspaceId, relPath)
    }
    const target = await this.ctx.fs.resolve(join(workspace.path, safeRel), signal === undefined ? undefined : { signal })
    if (!this.ctx.fs.contains(rootTarget, target)) {
      throw new FileExplorerError('path-outside-workspace', workspaceId, safeRel)
    }
    const info = await this.ctx.fs.stat(target, signal)
    if (info === undefined || info.type !== 'file') {
      throw new FileExplorerError('not-a-file', workspaceId, relPath)
    }
    const ext = extname(safeRel)
    const mediaType = mediaTypeFor(ext)
    const isImage = IMAGE_EXTENSIONS.has(ext.replace('.', '').toLowerCase())
    const size = info.size ?? 0

    // Image path: read raw bytes and base64-encode.
    if (isImage) {
      if (size > this.config.maxImageBytes) {
        return { content: '', encoding: 'base64', mediaType, size, truncated: true }
      }
      const bytes = await this.ctx.fs.readBytes(target, signal, this.config.maxImageBytes)
      return {
        content: Buffer.from(bytes).toString('base64'),
        encoding: 'base64',
        mediaType,
        size,
        truncated: false,
      }
    }

    // Text path: attempt UTF-8 decode; fall back to base64 for binary.
    if (size > this.config.maxTextBytes) {
      return { content: '', encoding: 'utf8', mediaType, size, truncated: true }
    }
    try {
      const text = await this.ctx.fs.readText(target, signal)
      return { content: text, encoding: 'utf8', mediaType, size, truncated: false }
    } catch {
      // Not valid UTF-8 — fall back to raw bytes.
      const bytes = await this.ctx.fs.readBytes(target, signal, this.config.maxImageBytes)
      return {
        content: Buffer.from(bytes).toString('base64'),
        encoding: 'base64',
        mediaType: 'application/octet-stream',
        size,
        truncated: false,
      }
    }
  }

  /** Resolve the workspace or throw. */
  private resolveWorkspace(workspaceId: WorkspaceId) {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new FileExplorerError('workspace-not-found', workspaceId, '')
    }
    return workspace
  }

  /** Validate a relative path: no separators that escape the workspace. */
  private validateRelativePath(workspaceId: WorkspaceId, rel: string): string {
    if (rel === '' || rel === '.') return ''
    // Normalise separators and reject absolute or traversal paths.
    const normalised = rel.replace(/\\/g, '/')
    if (normalised.startsWith('/') || normalised.includes('..')) {
      throw new FileExplorerError('path-outside-workspace', workspaceId, rel)
    }
    return normalised
  }
}

/** Stable error code vocabulary for explorer failures. */
export type FileExplorerErrorCode =
  | 'workspace-not-found'
  | 'path-outside-workspace'
  | 'not-a-file'

/** Typed error thrown by the explorer service so consumers can map business codes. */
export class FileExplorerError extends Error {
  constructor(
    readonly code: FileExplorerErrorCode,
    readonly workspaceId: WorkspaceId,
    readonly path: string,
  ) {
    super(`workspace file explorer: ${code} (${workspaceId}: ${path})`)
    this.name = 'FileExplorerError'
  }
}
