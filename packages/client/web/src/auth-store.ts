/**
 * Kernel-owned session-login store: the authenticated/not signal behind the
 * pre-app login gate plus the persisted identity the sidebar account chip
 * renders. Hand-rolled over the same minimal observable face as the boot
 * signals (shell self-sufficiency rule — no plugin-package imports), and
 * persisted to localStorage so a signed-in session survives page reloads.
 * The storage key and payload shape are a public contract: ui-settings-general
 * re-reads them for the account chip without importing the shell (plugin
 * bundles must not value-import shell code).
 * @module @deepseek-ai/dsh-client-web/src/auth-store
 */
import type { KernelSignal } from './loader-status.ts'

/** The signed-in identity the login flow records (GitHub while it is the only enabled method). */
export interface AuthUser {
  /** Identity provider that produced the session; only GitHub signs in today. */
  readonly provider: 'github'
  /** Account handle shown under/beside the profile picture. */
  readonly login: string
  /** Human display name, preferred over `login` for the chip label when present. */
  readonly name?: string
  /** Profile picture URL, absent until a real provider supplies one. */
  readonly avatarUrl?: string
}

/** localStorage key holding the JSON-serialized {@link AuthUser}. */
export const AUTH_STORAGE_KEY = 'dsh.web.auth.v1'

/**
 * Read the persisted session user.
 * @returns the stored user, or undefined when nothing valid is stored.
 */
export function readStoredUser(): AuthUser | undefined {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY)
    if (raw === null) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const candidate = parsed as Partial<AuthUser>
    if (candidate.provider !== 'github' || typeof candidate.login !== 'string' || candidate.login === '') {
      return undefined
    }
    return {
      provider: 'github',
      login: candidate.login,
      ...typeof candidate.name === 'string' ? { name: candidate.name } : {},
      ...typeof candidate.avatarUrl === 'string' ? { avatarUrl: candidate.avatarUrl } : {},
    }
  } catch {
    // Storage can be unavailable (privacy mode) or hold unparseable residue;
    // either way an unsigned-in state is the correct fall-back and nothing
    // else can recover the value.
    return undefined
  }
}

/** Writable authenticated/not signal backed by localStorage persistence. */
export interface AuthStore extends KernelSignal<boolean> {
  /**
   * Record the signed-in user, persist it, and flip the gate open.
   * @param user - the identity the login flow produced.
   */
  signIn: (user: AuthUser) => void
  /** Forget the session user, clear the persistence, and close the gate. */
  signOut: () => void
}

/** Event dispatched to request a session sign-out across modules. */
export const AUTH_SIGNOUT_EVENT = 'dsh:auth:signout'

/**
 * Create the session-login store seeded from localStorage.
 * @returns the store.
 */
export function createAuthStore(): AuthStore {
  let value = readStoredUser() !== undefined
  const listeners = new Set<() => void>()
  const publish = (): void => {
    for (const fn of [...listeners]) fn()
  }

  const store: AuthStore = {
    getSnapshot: () => value,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    signIn: (user) => {
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user))
      } catch {
        // Persistence is best-effort: the in-memory gate still opens, and a
        // reload simply asks for login again.
      }
      value = true
      publish()
    },
    signOut: () => {
      try {
        window.localStorage.removeItem(AUTH_STORAGE_KEY)
      } catch {
        // Same best-effort contract as signIn's persist arm.
      }
      value = false
      publish()
    },
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_SIGNOUT_EVENT, () => {
      store.signOut()
    })
    window.addEventListener('storage', (event) => {
      if (event.key === AUTH_STORAGE_KEY) {
        const hasUser = readStoredUser() !== undefined
        if (hasUser !== value) {
          value = hasUser
          publish()
        }
      }
    })
  }

  return store
}
