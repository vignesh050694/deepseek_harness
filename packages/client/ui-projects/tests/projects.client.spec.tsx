// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import { en } from '../src/client/locales.ts'
import { ProjectCard } from '../src/client/ProjectCard.tsx'
import { ProjectsAction } from '../src/client/ProjectsAction.tsx'
import { ProjectsPage } from '../src/client/ProjectsPage.tsx'
import type { ProjectView } from '../src/client/slots.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)

const sampleProject: Project = {
  id: 'proj-1',
  name: 'Platform Core',
  description: 'Core microservices and api layer',
  repositories: [
    { fullName: 'scrapify/core-api', name: 'core-api' },
    { fullName: 'scrapify/core-worker', name: 'core-worker' },
  ],
  createdAt: 1714000000000,
  updatedAt: 1714000000000,
}

describe('ProjectCard', () => {
  it('renders project name, description, and repository badges', () => {
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    render(<ProjectCard project={sampleProject} onDelete={onDelete} t={t} />)

    expect(screen.getByText('Platform Core')).toBeDefined()
    expect(screen.getByText('Core microservices and api layer')).toBeDefined()
    expect(screen.getByText('scrapify/core-api')).toBeDefined()
    expect(screen.getByText('scrapify/core-worker')).toBeDefined()
    expect(screen.getByText(/Repositories/)).toBeDefined()
  })

  it('requires two clicks to confirm deletion', async () => {
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    render(<ProjectCard project={sampleProject} onDelete={onDelete} t={t} />)

    const btn = screen.getByTitle('Delete project')
    fireEvent.click(btn)

    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByText('Confirm?')).toBeDefined()

    fireEvent.click(btn)
    expect(onDelete).toHaveBeenCalledWith('proj-1')
  })
})

describe('ProjectsAction (Sidebar trigger)', () => {
  it('renders trigger button and badge', () => {
    const useStore = (selector: (s: { open: boolean; modalOpen: boolean }) => unknown) => selector({ open: false, modalOpen: false })
    const actions = { open: vi.fn(), close: vi.fn(), openModal: vi.fn(), closeModal: vi.fn() }
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [sampleProject] })

    render(
      <ProjectsAction
        {...({
          wide: true,
          useStore,
          actions,
          useProjects,
          t,
        } as unknown as ComponentProps<typeof ProjectsAction>)}
      />,
    )

    expect(screen.getByText('Projects')).toBeDefined()
    expect(screen.getByText('1')).toBeDefined()

    fireEvent.click(screen.getByRole('button'))
    expect(actions.open).toHaveBeenCalled()
  })
})

describe('ProjectsPage', () => {
  it('renders project cards grid and Add Project button when open', () => {
    const useStore = (selector: (s: { open: boolean; modalOpen: boolean }) => unknown) => selector({ open: true, modalOpen: false })
    const actions = { open: vi.fn(), close: vi.fn(), openModal: vi.fn(), closeModal: vi.fn() }
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [sampleProject] })

    const onCreate = vi.fn(async () => ({ ok: true as const, value: { project: sampleProject } }))
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    const onLoad = vi.fn()
    const onGithubStatus = vi.fn(async () => ({
      ok: true as const,
      value: { connected: true as const, configured: true as const, account: { login: 'scrapify', htmlUrl: 'https://github.com/scrapify' } },
    }))
    const onGithubRepos = vi.fn(async () => ({ ok: true as const, value: { repos: [] } }))

    render(
      <ProjectsPage
        {...({
          useStore,
          actions,
          onCreate,
          onDelete,
          onLoad,
          onGithubStatus,
          onGithubRepos,
          useProjects,
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    expect(screen.getByText('+ Add Project')).toBeDefined()
    expect(screen.getByText('Platform Core')).toBeDefined()
    expect(onLoad).toHaveBeenCalled()
  })

  it('renders empty state when no projects exist', () => {
    const useStore = (selector: (s: { open: boolean; modalOpen: boolean }) => unknown) => selector({ open: true, modalOpen: false })
    const actions = { open: vi.fn(), close: vi.fn(), openModal: vi.fn(), closeModal: vi.fn() }
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [] })

    const onCreate = vi.fn(async () => ({ ok: true as const, value: { project: sampleProject } }))
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    const onLoad = vi.fn()
    const onGithubStatus = vi.fn(async () => ({
      ok: true as const,
      value: { connected: false as const, configured: true as const },
    }))
    const onGithubRepos = vi.fn(async () => ({ ok: true as const, value: { repos: [] } }))

    render(
      <ProjectsPage
        {...({
          useStore,
          actions,
          onCreate,
          onDelete,
          onLoad,
          onGithubStatus,
          onGithubRepos,
          useProjects,
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    expect(screen.getByText('No projects created yet')).toBeDefined()
    expect(screen.getByText('Create First Project')).toBeDefined()
  })
})
