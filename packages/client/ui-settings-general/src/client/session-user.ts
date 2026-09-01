/**
 * The signed-in session user, read from the persistence the shell's login
 * gate writes. The storage key and payload shape mirror
 * `dsh-client-web/src/auth-store.ts` exactly; the constant is restated here
 * because a plugin bundle must not value-import shell code (client bundle
 * purity). Read at render time: the account chip first mounts only after the
 * login gate opened, so its reads always see the just-written session.
 */

/** The signed-in identity (GitHub while it is the only enabled method). */
export interface SessionUser {
  readonly provider: 'github'
  readonly login: string
  readonly name?: string
  readonly avatarUrl?: string
}

/** localStorage key the shell login gate persists the session user under. */
const AUTH_STORAGE_KEY = 'dsh.web.auth.v1'

/**
 * Read the persisted session user.
 * @returns the stored user, or undefined when nothing valid is stored.
 */
export function readSessionUser(): SessionUser | undefined {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY)
    if (raw === null) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const candidate = parsed as Partial<SessionUser>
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
    // Unavailable storage or unparseable residue renders the fallback chip;
    // nothing else can recover the value.
    return undefined
  }
}

/**
 * Sign out the current session user: clear persisted credentials and notify
 * the shell auth gate to return to the login screen.
 */
export function signOutSession(): void {
  try {
    window.localStorage.removeItem(AUTH_STORAGE_KEY)
  } catch {
    // Best-effort storage removal.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('dsh:auth:signout'))
  }
}
