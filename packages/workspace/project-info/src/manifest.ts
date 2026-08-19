/**
 * The files a project-info read opens, and reading them through the
 * filesystem seam. The list is fixed and shallow by design: a project states
 * what it is built from in its manifests, so the read costs a known handful
 * of stats rather than a walk of the workspace.
 * @module @deepseek-ai/dsh-project-info/manifest
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: the filesystem seam's `ctx.fs` declaration. The read goes
// through the seam rather than node:fs so a routed provider serves it, which
// is what lets a workspace on a remote sandbox be read at all.
import type {} from '@deepseek-ai/dsh-fs'

/**
 * Workspace-relative paths one read opens, in no significant order. Every
 * detection and every derived setup step names one of these, so adding a
 * detection means adding its evidence file here.
 */
export const MANIFEST_PATHS: readonly string[] = [
  // Node
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'bun.lockb',
  'tsconfig.json',
  '.nvmrc',
  '.node-version',
  // Python
  'pyproject.toml',
  'requirements.txt',
  'uv.lock',
  'poetry.lock',
  'Pipfile',
  'Pipfile.lock',
  'setup.py',
  '.python-version',
  'alembic.ini',
  'manage.py',
  // Other languages
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Gemfile',
  'composer.json',
  // Containers and services
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  // Schema and environment
  'prisma/schema.prisma',
  '.env.example',
  '.env.sample',
  '.env.template',
  // Authored guidance
  'README.md',
  'README.rst',
  'SETUP.md',
  'CONTRIBUTING.md',
  'docs/SETUP.md',
  'docs/setup.md',
  'Makefile',
  'justfile',
]

/**
 * Read every manifest the workspace actually has. A path that is missing, is
 * not a file, or that the filesystem policy refuses is simply absent from the
 * result: project info describes what it could read, and one unreadable
 * manifest is never a reason to refuse the whole read.
 * @param ctx - Plugin context carrying the filesystem seam.
 * @param path - Canonical workspace directory.
 * @param maxFileBytes - Ceiling on bytes read from one file; a larger file is read truncated.
 * @param signal - Cancellation for the reads.
 * @returns the files that exist, keyed by their workspace-relative path.
 */
export async function readManifests(
  ctx: Context,
  path: string,
  maxFileBytes: number,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const decoder = new TextDecoder()
  for (const relative of MANIFEST_PATHS) {
    signal.throwIfAborted()
    let content: string
    try {
      const target = await ctx.fs.resolve(relative, { cwd: path, signal })
      const info = await ctx.fs.stat(target, signal)
      if (info?.type !== 'file') continue
      content = decoder.decode(await ctx.fs.readBytes(target, signal, maxFileBytes))
    } catch (error) {
      // Cancellation is the caller's, not this file's: rethrowing keeps an
      // aborted read from returning a half-read workspace as a complete one.
      if (signal.aborted) throw error
      // Missing, binary, or refused by the filesystem policy — all three mean
      // this manifest contributes nothing, and none of them is a read failure.
      continue
    }
    files.set(relative, content)
  }
  return files
}
