/**
 * Where one workspace variable's value is kept: the namespaced credential
 * reference derived from the workspace and the key.
 * @module @deepseek-ai/dsh-project-deployment/src/ref
 */

import { createHash } from 'node:crypto'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** POSIX environment-variable grammar; the credential seam applies the same one to a reference. */
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Prefix every stored workspace variable carries inside the credential store. */
const REF_PREFIX = 'DSH_WSVAR'

/** Hex characters of the workspace digest that make one workspace's namespace. */
const NAMESPACE_LENGTH = 8

/**
 * Whether a string can name an environment variable.
 * @param key - Candidate name.
 * @returns `true` when it matches the POSIX grammar.
 */
export function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key)
}

/**
 * The credential reference one workspace's variable is stored under.
 *
 * The credential store is global and keyed by reference alone, so the
 * workspace has to be part of the reference: two workspaces both defining
 * `DATABASE_URL` are two secrets, and an unqualified reference would make them
 * one. The prefix also keeps the reference out of the way of the ambient
 * process environment, whose entries are read-only and shadow a stored value —
 * `credentials.set` would reject a bare `DATABASE_URL` on any machine that
 * exports one.
 *
 * The namespace is a digest rather than the id itself because a reference must
 * match the POSIX grammar and a workspace id is a uuid, whose hyphens do not.
 * @param workspaceId - Workspace the variable belongs to.
 * @param key - Environment-variable name as the command sees it.
 * @returns the reference the credential provider stores the value under.
 * @throws TypeError when `key` is outside the POSIX grammar.
 */
export function credentialRefFor(workspaceId: WorkspaceId, key: string): CredentialRef {
  if (!isValidKey(key)) {
    throw new TypeError(`project-deployment: "${key}" must match ${String(KEY_PATTERN)}`)
  }
  const namespace = createHash('sha256').update(workspaceId).digest('hex').slice(0, NAMESPACE_LENGTH).toUpperCase()
  return credentialRef(`${REF_PREFIX}_${namespace}_${key}`)
}
