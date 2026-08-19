// @vitest-environment jsdom
/**
 * AddStoryForm driven through UserStoryPageBody: opening the form from the add
 * button, empty-title validation, a successful submit that sends the trimmed
 * title with priority/status while omitting blank optional fields and resets
 * the form fields, select changes, an inline save-failure error that keeps the
 * form open, and Escape closing adding mode.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { UserStoryPageBody } from '../src/client/UserStoryAction.tsx'
import type { CreateUserStoryRequest } from '@deepseek-ai/dsh-user-story/client'
import type { AddStoryResult, UserStoryView } from '../src/client/slots.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

/** A bound useStories stub over a fixed empty view (the framework-hook double). */
function useStoriesOf() {
  const view: UserStoryView = { status: 'ready', stories: [], error: null }
  return function select<S>(selector: (state: UserStoryView) => S): S { return selector(view) }
}

function mount(options: { create?: (request: CreateUserStoryRequest) => Promise<AddStoryResult> } = {}) {
  const onCreate = vi.fn(options.create ?? (async (_request: CreateUserStoryRequest) => ({ ok: true as const })))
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
      useStories={useStoriesOf()}
      t={t}
    />,
  )
  return { onCreate }
}

const addButton = () => screen.getByRole('button', { name: t('add.button') })
const titleInput = () => screen.getByRole('textbox', { name: t('form.title.aria') })
const descriptionInput = () => screen.getByRole('textbox', { name: t('form.description.aria') })
const acceptanceInput = () => screen.getByRole('textbox', { name: t('form.acceptance.aria') })
const prioritySelect = () => screen.getByRole('combobox', { name: t('form.priority.aria') })
const statusSelect = () => screen.getByRole('combobox', { name: t('form.status.aria') })
const submitButton = () => screen.getByRole('button', { name: t('form.submit') })

function openForm() {
  fireEvent.click(addButton())
}

describe('AddStoryForm via UserStoryPageBody', () => {
  it('opens the form when the add button is clicked', () => {
    mount()
    expect(screen.queryByRole('textbox', { name: t('form.title.aria') })).toBeNull()

    openForm()

    expect(titleInput()).toBeDefined()
    expect(submitButton()).toBeDefined()
    expect(screen.getByRole('button', { name: t('form.cancel') })).toBeDefined()
  })

  it('shows the empty-title error and does not call onCreate', async () => {
    const { onCreate } = mount()
    openForm()

    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(t('error.emptyTitle'))
    })
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('submits trimmed title with priority/status, omits blank optionals, and resets the fields', async () => {
    const { onCreate } = mount()
    openForm()

    fireEvent.change(titleInput(), { target: { value: '  写登录  ' } })
    fireEvent.change(descriptionInput(), { target: { value: '   ' } })
    fireEvent.change(acceptanceInput(), { target: { value: '' } })
    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({ title: '写登录', priority: 'medium', status: 'open' })
    })
    const request = onCreate.mock.calls[0]![0]
    expect(request).not.toHaveProperty('description')
    expect(request).not.toHaveProperty('acceptanceCriteria')
    // The form resets its fields after a successful save.
    await waitFor(() => {
      expect((titleInput() as HTMLInputElement).value).toBe('')
    })
    expect((submitButton() as HTMLButtonElement).disabled).toBe(false)
  })

  it('reflects priority and status select changes in the request', async () => {
    const { onCreate } = mount()
    openForm()

    fireEvent.change(titleInput(), { target: { value: '写登录' } })
    fireEvent.change(prioritySelect(), { target: { value: 'high' } })
    fireEvent.change(statusSelect(), { target: { value: 'done' } })
    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({ title: '写登录', priority: 'high', status: 'done' })
    })
  })

  it('shows the save failure inline and keeps the form open', async () => {
    const { onCreate } = mount({
      create: async () => ({ ok: false as const, error: { code: 'SAVE_FAILED', message: '磁盘已满' } }),
    })
    openForm()

    fireEvent.change(titleInput(), { target: { value: '写登录' } })
    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(t('error.failed', { message: '磁盘已满' }))
    })
    expect(onCreate).toHaveBeenCalledTimes(1)
    // The form stays open: the title field remains, the add button is hidden.
    expect(titleInput()).toBeDefined()
    expect(screen.queryByRole('button', { name: t('add.button') })).toBeNull()
  })

  it('closes adding mode when Escape is pressed inside the form', () => {
    mount()
    openForm()
    expect(titleInput()).toBeDefined()

    fireEvent.keyDown(titleInput(), { key: 'Escape' })

    expect(screen.getByRole('button', { name: t('add.button') })).toBeDefined()
    expect(screen.queryByRole('textbox', { name: t('form.title.aria') })).toBeNull()
  })
})
