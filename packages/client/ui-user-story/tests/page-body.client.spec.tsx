// @vitest-environment jsdom
/**
 * UserStoryPageBody Develop gestures: each story card carries a Develop action
 * that calls the injected onDevelop verb, disables itself while the develop is
 * in flight, and surfaces a failure inline (on success the page closes and the
 * chat takes over, so the card needs no success state). The list arrives
 * through the bound useStories selector hook, stubbed here over a fixed view.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { UserStory, UserStoryId } from '@deepseek-ai/dsh-user-story/client'
import type { GithubConnectionStatus, GithubListReposResult } from '@deepseek-ai/dsh-github/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { UserStoryPageBody } from '../src/client/UserStoryAction.tsx'
import type { DevelopStoryResult, UserStoryView } from '../src/client/slots.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

function story(overrides: Partial<UserStory> = {}): UserStory {
  return {
    id: 'us-1' as UserStoryId,
    title: 'Add login',
    description: 'Users need to sign in.',
    priority: 'high',
    status: 'open',
    createdAt: 1,
    ...overrides,
  }
}

/** A bound useStories stub over a fixed view (the framework-hook double). */
function useStoriesOf(view: UserStoryView) {
  return function select<S>(selector: (state: UserStoryView) => S): S { return selector(view) }
}

/** The Develop button of the single rendered card. */
function developButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /development session/ }) as HTMLButtonElement
}

function mount(options: {
  stories?: readonly UserStory[]
  develop?: () => Promise<DevelopStoryResult>
  githubStatus?: () => Promise<RemoteResult<GithubConnectionStatus>>
  githubRepos?: () => Promise<RemoteResult<GithubListReposResult>>
} = {}) {
  const view: UserStoryView = { status: 'ready', stories: options.stories ?? [story()], error: null }
  const onCreate = vi.fn(async () => ({ ok: true as const }))
  const onLoad = vi.fn()
  const onDevelop = vi.fn(options.develop ?? (async () => ({ ok: true as const })))
  const onGithubStatus = vi.fn(options.githubStatus ?? (async () => ({ ok: true as const, value: { connected: true as const, account: { login: 'octocat', htmlUrl: 'https://github.com/octocat' } } })))
  const onGithubRepos = vi.fn(options.githubRepos ?? (async () => ({
    ok: true as const,
    value: { repos: [{ fullName: 'octocat/hello', name: 'hello', owner: 'octocat', cloneUrl: '', defaultBranch: 'main', isPrivate: false }] },
  })))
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
  return { onDevelop, onGithubStatus, onGithubRepos }
}

describe('UserStoryPageBody develop', () => {
  it('calls onDevelop with the card story and the local destination when Develop is clicked', async () => {
    const target = story({ id: 'us-9' as UserStoryId, title: 'Build dashboard' })
    const { onDevelop } = mount({ stories: [target] })

    fireEvent.click(developButton())

    await waitFor(() => { expect(onDevelop).toHaveBeenCalledWith(target, { kind: 'local' }) })
  })

  it('disables the button while the develop is in flight', async () => {
    let release = (): void => {}
    const gate = new Promise<DevelopStoryResult>((resolve) => { release = () => { resolve({ ok: true }) } })
    mount({ develop: () => gate })

    const button = developButton()
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => { expect(button.disabled).toBe(true) })

    await act(async () => { release() })
    await waitFor(() => { expect(button.disabled).toBe(false) })
  })

  it('shows the failure inline and re-enables when develop fails', async () => {
    mount({ develop: async () => ({ ok: false, error: { code: 'NO_WORKSPACE', message: 'no workspace to develop against' } }) })

    const button = developButton()
    fireEvent.click(button)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('no workspace to develop against')
    })
    expect(button.disabled).toBe(false)
  })

  it('clears a prior failure on the next attempt', async () => {
    let attempt = 0
    mount({
      develop: async () => {
        attempt += 1
        return attempt === 1
          ? { ok: false, error: { code: 'CONNECT_FAILED', message: 'connect failed' } }
          : { ok: true }
      },
    })

    const button = developButton()
    fireEvent.click(button)
    await waitFor(() => { expect(screen.getByRole('alert')).toBeDefined() })

    fireEvent.click(button)
    await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  })

  it('develops into a selected GitHub repo when the GitHub destination is chosen', async () => {
    const { onDevelop, onGithubStatus, onGithubRepos } = mount({})

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }))

    const select = await screen.findByRole('combobox', { name: 'Select a repository' })
    expect(onGithubStatus).toHaveBeenCalledTimes(1)
    expect(onGithubRepos).toHaveBeenCalledTimes(1)
    fireEvent.change(select, { target: { value: 'octocat/hello' } })

    fireEvent.click(developButton())

    await waitFor(() => { expect(onDevelop).toHaveBeenCalledWith(story(), { kind: 'github', fullName: 'octocat/hello' }) })
  })

  it('shows the disconnected note when GitHub is not connected', async () => {
    mount({ githubStatus: async () => ({ ok: true, value: { connected: false, configured: true } }) })

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }))

    await waitFor(() => {
      expect(screen.getByText('GitHub is not connected; connect it in Settings first.')).toBeDefined()
    })
  })

  it('shows an empty note when the account has no accessible repos', async () => {
    mount({ githubRepos: async () => ({ ok: true, value: { repos: [] } }) })

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }))

    await waitFor(() => {
      expect(screen.getByText('No accessible repositories.')).toBeDefined()
    })
  })

  it('surfaces a GitHub facts failure inline in the picker', async () => {
    mount({ githubStatus: async () => ({ ok: false, error: { code: 'GITHUB_NOT_CONFIGURED', message: 'not configured', details: {} } }) })

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('not configured')
    })
  })
})
