/**
 * Shell chrome content registered into the shell's trigger/header seats: the
 * account chip (profile picture + username — the settings entry point) and
 * the panel title text. The shell renders the surrounding chrome (button, nav
 * heading row) and reads each entry's `label` option for aria text.
 */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { readSessionUser } from './session-user.ts'
import css from './chrome.module.css'

/** Trigger content props: the sidebar column state + the standard locale seat. */
export type TriggerContentProps = PropsRuntime<'settings.trigger'> & PropsLocale<'settings'>

/** Header content props: the standard locale seat only. */
export type HeaderContentProps = PropsRuntime<'settings.header'> & PropsLocale<'settings'>

/** Up to two leading initials from a display name or login (avatar fallback). */
function initialsOf(name: string): string {
  const parts = name.split(/[\s@._-]+/u).filter(part => part !== '')
  const source = parts.length > 0 ? parts : [name]
  return source.slice(0, 2).map(part => part.charAt(0).toUpperCase()).join('')
}

/**
 * Render the account chip content: profile picture (image when the session
 * carries one, initials otherwise) and the session display name in the wide
 * column. Everything visible is presentation-only (`aria-hidden`); the
 * visually-hidden seat names the entry point ("Settings"), so the button's
 * accessible name — and every locator anchored on it — stays stable across
 * both column widths and whatever account happens to be signed in. The
 * session user is read at render time from the login gate's persistence
 * (session-user.ts); the chip only exists after sign-in, so its first render
 * always sees the fresh session.
 * @param props - composed slot props.
 * @returns the trigger content fragment.
 */
export function TriggerContent({ wide, t }: TriggerContentProps) {
  const user = readSessionUser()
  const displayName = user?.name ?? user?.login ?? t('account.fallback')
  return (
    <>
      <span className={css.avatar} aria-hidden="true">
        {user?.avatarUrl !== undefined
          ? <img className={css.avatarImage} src={user.avatarUrl} alt="" />
          : <span className={css.avatarInitials}>{initialsOf(displayName)}</span>}
      </span>
      {wide && <span className={css.triggerLabel} aria-hidden="true">{displayName}</span>}
      <span className={css.hiddenLabel}>{t('trigger')}</span>
    </>
  )
}

/**
 * Render the panel title text.
 * @param props - composed slot props.
 * @returns the title text node.
 */
export function HeaderContent({ t }: HeaderContentProps) {
  return <>{t('title')}</>
}

/** Close-button label text props: the standard locale seat only. */
export type CloseLabelProps = PropsRuntime<'settings.close'> & PropsLocale<'settings'>

/**
 * Render the close button's visually-hidden label text.
 * @param props - composed slot props.
 * @returns the label text node.
 */
export function CloseLabel({ t }: CloseLabelProps) {
  return <>{t('close')}</>
}
