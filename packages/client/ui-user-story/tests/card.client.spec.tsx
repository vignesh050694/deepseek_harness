// @vitest-environment jsdom
/**
 * UserStoryPageBody StoryCard rendering: each recorded story renders as a card
 * carrying the title, a description paragraph only when a description was
 * supplied, an acceptance-criteria paragraph with the "Acceptance criteria" label only when
 * criteria were supplied, and a Develop button whose aria-label names the
 * story. The list arrives through the bound useStories selector hook, stubbed
 * here over a fixed view with one described story and one bare story.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { UserStory, UserStoryId } from '@deepseek-ai/dsh-user-story/client'
import { UserStoryPageBody } from '../src/client/UserStoryAction.tsx'
import type { UserStoryView } from '../src/client/slots.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

const withBoth: UserStory = {
  id: 'us-1' as UserStoryId,
  title: 'Build login page',
  description: 'Users must be able to sign in.',
  acceptanceCriteria: 'The form submits and shows an error on bad credentials.',
  priority: 'high',
  status: 'open',
  createdAt: 1,
}

const bare: UserStory = {
  id: 'us-2' as UserStoryId,
  title: 'Support offline mode',
  priority: 'low',
  status: 'open',
  createdAt: 2,
}

/** A bound useStories stub over a fixed view (the framework-hook double). */
function useStoriesOf(view: UserStoryView) {
  return function select<S>(selector: (state: UserStoryView) => S): S { return selector(view) }
}

function mount(stories: readonly UserStory[] = [withBoth, bare]) {
  const view: UserStoryView = { status: 'ready', stories, error: null }
  const onCreate = vi.fn(async () => ({ ok: true as const }))
  const onLoad = vi.fn()
  const onDevelop = vi.fn(async () => ({ ok: true as const }))
  const onGithubStatus = vi.fn(async () => ({ ok: true as const, value: { connected: true as const, account: { login: 'octocat', htmlUrl: 'https://github.com/octocat' } } }))
  const onGithubRepos = vi.fn(async () => ({ ok: true as const, value: { repos: [] } }))
  render(
    <UserStoryPageBody
      onCreate={onCreate}
      onLoad={onLoad}
      onDevelop={onDevelop}
      onGithubStatus={onGithubStatus}
      onGithubRepos={onGithubRepos}
      useStories={useStoriesOf(view)}
      t={t}
    />,
  )
  return { onCreate, onLoad, onDevelop }
}

/** The card root of one story (the story's `<li data-story-id>`). */
function card(id: string): HTMLElement | null {
  return document.querySelector(`[data-story-id="${id}"]`)
}

/** The Develop `<button>` inside one card. */
function developButton(id: string): HTMLButtonElement {
  return card(id)!.querySelector('button') as HTMLButtonElement
}

describe('UserStoryPageBody story card', () => {
  it('renders each story title on its card', () => {
    mount()

    expect(screen.getByText('Build login page')).toBeDefined()
    expect(screen.getByText('Support offline mode')).toBeDefined()
  })

  it('renders a description paragraph when the story has a description', () => {
    mount()

    const p = screen.getByText('Users must be able to sign in.')
    expect(p.tagName).toBe('P')
  })

  it('renders acceptance criteria with the Acceptance criteria label when defined', () => {
    mount()

    const paras = Array.from(card('us-1')!.querySelectorAll('p'))
    const criteria = paras.find(p => p.textContent.includes('Acceptance criteria'))
    expect(criteria).toBeDefined()
    expect(criteria!.textContent).toContain('Acceptance criteria')
    expect(criteria!.textContent).toContain('shows an error on bad credentials')
  })

  it('renders no description paragraph when the story has none', () => {
    mount()

    const bareParas = Array.from(card('us-2')!.querySelectorAll('p'))
    expect(bareParas.length).toBe(0)
  })

  it('labels the Develop button with its story title in the aria-label', () => {
    mount()

    expect(developButton('us-1').getAttribute('aria-label')).toContain('Build login page')
    expect(developButton('us-2').getAttribute('aria-label')).toContain('Support offline mode')
  })
})
