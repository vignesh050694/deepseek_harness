// @vitest-environment jsdom
/**
 * UserStoryPage open/closed surface: while the shared page store is closed
 * nothing renders; once open it shows a full-screen dialog whose title and
 * back button both close it, and an Escape keydown (listener attached only
 * while open) closes it too. Open/closed state arrives through the bound
 * useStore selector, stubbed here over a fixed boolean.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { SessionListState, WorkspaceListState } from '@deepseek-ai/dsh-client-runtime/client'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { UserStoryView } from '../src/client/slots.ts'
import { UserStoryPage } from '../src/client/UserStoryPage.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

/** The empty story view the page body renders against (no stories). */
const emptyView: UserStoryView = { status: 'ready', stories: [], error: null }

/** A bound useStore stub over a fixed open/closed flag. */
function useStoreOf(open: boolean) {
  return function select<S>(selector: (state: { open: boolean }) => S): S { return selector({ open }) }
}

/** A bound useStories stub over a fixed view (the framework-hook double). */
function useStoriesOf(view: UserStoryView) {
  return function select<S>(selector: (state: UserStoryView) => S): S { return selector(view) }
}

/**
 * A no-op standard-kit selector hook the page never reads. Typed only to
 * satisfy the global props share; the backing selector is never invoked on
 * this surface.
 */
function unusedHook<T>(): SnapshotSelectorHook<T> {
  return selector => selector(undefined as unknown as T)
}

function mount(options: { open?: boolean } = {}) {
  const close = vi.fn()
  render(
    <UserStoryPage
      useStore={useStoreOf(options.open ?? false)}
      actions={{ open: vi.fn(), close }}
      onCreate={vi.fn()}
      onLoad={vi.fn()}
      onDevelop={vi.fn()}
      onGithubStatus={vi.fn()}
      onGithubRepos={vi.fn()}
      useSessions={unusedHook<SessionListState>()}
      useWorkspaces={unusedHook<WorkspaceListState>()}
      useStories={useStoriesOf(emptyView)}
      t={t}
    />,
  )
  return { close }
}

describe('UserStoryPage', () => {
  it('renders nothing while the page store is closed', () => {
    mount({ open: false })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('renders an open dialog with the panel title and closes on back', () => {
    const { close } = mount({ open: true })

    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe(t('panel.title'))

    const title = screen.getByRole('heading', { level: 1 })
    expect(title.textContent).toBe(t('panel.title'))

    fireEvent.click(screen.getByRole('button', { name: t('panel.close') }))
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes on an Escape keydown while open', () => {
    const { close } = mount({ open: true })

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('ignores an Escape keydown while closed', () => {
    const { close } = mount({ open: false })

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(close).not.toHaveBeenCalled()
  })
})
