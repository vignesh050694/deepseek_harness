// @vitest-environment jsdom
/**
 * UserStoryAction trigger rendering and gesture: the wide row carries the
 * module label plus a live count badge once the shared list is ready, the
 * collapsed rail shows only the icon, and the click opens the full-screen
 * page through the shared store actions. The list arrives through the bound
 * useStories selector hook and the open state through the bound useStore
 * hook, both stubbed here over fixed values.
 */
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { UserStory, UserStoryId } from '@deepseek-ai/dsh-user-story/client'
import { UserStoryAction } from '../src/client/UserStoryAction.tsx'
import type { UserStoryView } from '../src/client/slots.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

function story(id: string): UserStory {
  return { id: id as UserStoryId, title: `Story ${id}`, priority: 'medium', status: 'open', createdAt: 1 }
}

function viewOf(overrides: Partial<UserStoryView>): UserStoryView {
  return { status: 'ready', stories: [], error: null, ...overrides }
}

/** A bound useStories stub over a fixed view (the framework-hook double). */
function useStoriesOf(view: UserStoryView) {
  return function select<S>(selector: (state: UserStoryView) => S): S { return selector(view) }
}

/** A bound useStore stub over a fixed open/closed value (the store-share double). */
function useStoreOf(open: boolean) {
  return function select<S>(selector: (state: { open: boolean }) => S): S { return selector({ open }) }
}

function mount(options: { wide?: boolean; open?: boolean; view?: UserStoryView } = {}) {
  const actions = { open: vi.fn(), close: vi.fn() }
  render(
    <UserStoryAction
      {...({
        wide: options.wide ?? true,
        useStore: useStoreOf(options.open ?? false),
        actions,
        useStories: useStoriesOf(options.view ?? viewOf({ stories: [story('a')] })),
        t,
      } as unknown as ComponentProps<typeof UserStoryAction>)}
    />,
  )
  return { actions }
}

const trigger = () => screen.getByRole('button', { name: 'Open the user stories panel' })

describe('UserStoryAction trigger', () => {
  it('renders the wide row with the label and a live count badge once ready', () => {
    mount({ view: viewOf({ stories: [story('a'), story('b')] }) })

    expect(trigger().textContent).toContain('User stories')
    expect(trigger().textContent).toContain('2')
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
  })

  it('hides the badge while the list is not ready', () => {
    mount({ view: viewOf({ status: 'loading' }) })

    expect(trigger().textContent).toBe('User stories')
  })

  it('renders the collapsed rail without label or badge', () => {
    mount({ wide: false, view: viewOf({ stories: [story('a'), story('b')] }) })

    expect(trigger().textContent).toBe('')
  })

  it('reflects the shared store state on aria-expanded', () => {
    mount({ open: true })
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
  })

  it('opens the page through the shared store actions on click', () => {
    const { actions } = mount()

    fireEvent.click(trigger())

    expect(actions.open).toHaveBeenCalledTimes(1)
    expect(actions.close).not.toHaveBeenCalled()
  })
})
