/**
 * UserStoryPage: the user-story module as a full-screen take-over surface.
 * Rendered in the frame-wide `shell.overlay` layer, it reads its open/closed
 * state from the shared page store (opened by the sidebar trigger), closes on
 * a back button or Escape, and hands its body to UserStoryPageBody. The
 * overlay layer is click-through by default, so the page root opts back into
 * pointer events to act as a real page.
 */

import { useEffect } from 'react'
import clsx from 'clsx'
import { IconCloseOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { UserStoryPageInjected } from './slots.ts'
import type { createUserStoryPageStore } from './page-store.ts'
import { UserStoryPageBody } from './UserStoryAction.tsx'
import css from './UserStoryPage.module.css'

/** The shared page-store handle type. */
type PageStore = ReturnType<typeof createUserStoryPageStore>

type UserStoryPageProps =
  PropsRuntime<'shell.overlay'>
  & PropsStore<PageStore>
  & InjectFace<UserStoryPageInjected>
  & PropsLocale<'userStory'>

/**
 * The registered `shell.overlay` entry: while the page store is open, a
 * full-screen surface; otherwise nothing.
 * @param props - composed slot props (page store + injected face + locale).
 * @returns the page element tree, or null when closed.
 */
export function UserStoryPage({
  useStore, actions, onCreate, onLoad, onDevelop, onGithubStatus, onGithubRepos, useStories, t,
}: UserStoryPageProps) {
  const open = useStore(s => s.open)

  // Escape closes the page; the listener lives only while open.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') actions.close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, actions])

  if (!open) return null

  return (
    <div className={clsx(css.page)} role="dialog" aria-modal="true" aria-label={t('panel.title')}>
      <header className={css.header}>
        <button
          type="button"
          className={css.back}
          aria-label={t('panel.close')}
          onClick={() => { actions.close() }}
        >
          <IconCloseOutline16 size={16} />
        </button>
        <h1 className={css.title}>{t('panel.title')}</h1>
      </header>
      <main className={css.content}>
        <UserStoryPageBody
          onCreate={onCreate}
          onLoad={onLoad}
          onDevelop={onDevelop}
          onGithubStatus={onGithubStatus}
          onGithubRepos={onGithubRepos}
          useStories={useStories}
          t={t}
        />
      </main>
    </div>
  )
}
