/**
 * Account preference row registered into the General section item slot:
 * displays the signed-in user avatar, name, handle, and a Log out button.
 */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { readSessionUser, signOutSession } from './session-user.ts'
import css from './AccountRow.module.css'

/** Full component props: runtime share + locale seat + optional close. */
export type AccountRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsLocale<'settings'> & { close?: () => void }

/** Up to two leading initials from a display name or login (avatar fallback). */
function initialsOf(name: string): string {
  const parts = name.split(/[\s@._-]+/u).filter(part => part !== '')
  const source = parts.length > 0 ? parts : [name]
  return source.slice(0, 2).map(part => part.charAt(0).toUpperCase()).join('')
}

/**
 * Render the Account and Logout row in General Settings.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function AccountRow({ t, close }: AccountRowComponentProps) {
  const user = readSessionUser()
  const displayName = user?.name ?? user?.login ?? t('account.fallback')

  const handleLogout = (): void => {
    close?.()
    signOutSession()
  }

  return (
    <div className={css.group}>
      <div className={css.title}>{t('account.title')}</div>
      <div className={css.card}>
        <div className={css.userProfile}>
          <span className={css.avatar}>
            {user?.avatarUrl !== undefined
              ? <img className={css.avatarImage} src={user.avatarUrl} alt="" />
              : <span className={css.avatarInitials}>{initialsOf(displayName)}</span>}
          </span>
          <div className={css.details}>
            <div className={css.nameRow}>
              <span className={css.name}>{displayName}</span>
              {user !== undefined && (
                <span className={css.badge}>{t('account.connectedVia')}</span>
              )}
            </div>
            {user?.login !== undefined && (
              <span className={css.handle}>@{user.login}</span>
            )}
          </div>
        </div>
        <div className={css.actions}>
          <Button
            variant="outline"
            size="sm"
            className={css.logoutButton}
            onClick={handleLogout}
          >
            {t('account.logout')}
          </Button>
        </div>
      </div>
    </div>
  )
}
