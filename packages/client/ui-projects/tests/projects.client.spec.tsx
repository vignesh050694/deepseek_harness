// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import { en } from '../src/client/locales.ts'
import { ProjectCard } from '../src/client/ProjectCard.tsx'
import { ProjectsAction } from '../src/client/ProjectsAction.tsx'
import { ProjectsPage } from '../src/client/ProjectsPage.tsx'
import { ModelsPage } from '../src/client/ModelsPage.tsx'
import type { ProjectsPageState } from '../src/client/page-store.ts'
import type { ProjectView, StoryRunView } from '../src/client/slots.ts'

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
  stories: [
    {
      id: 'story-1',
      projectId: 'proj-1',
      title: 'Implement Auth Flow',
      description: 'Add JWT verification and auth middleware',
      priority: 'high',
      status: 'planning',
      branch: 'feature/auth',
      sources: [{ repository: 'scrapify/core-api', baseBranch: 'main' }],
      createdAt: 1714000000000,
      updatedAt: 1714000000000,
    },
  ],
  createdAt: 1714000000000,
  updatedAt: 1714000000000,
}

function mockStore(state: Partial<ProjectsPageState>) {
  const full: ProjectsPageState = {
    open: false,
    modalOpen: false,
    activeProjectId: null,
    activeStoryId: null,
    activeStoryTab: 'timeline',
    createStoryModalOpen: false,
    activeTab: 'projects',
    ...state,
  }
  return (selector: (s: ProjectsPageState) => unknown) => selector(full)
}

function mockActions() {
  return {
    open: vi.fn(),
    close: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    selectProject: vi.fn(),
    selectStory: vi.fn(),
    setActiveStoryTab: vi.fn(),
    openCreateStoryModal: vi.fn(),
    closeCreateStoryModal: vi.fn(),
    setActiveTab: vi.fn(),
  }
}

describe('ProjectCard', () => {
  it('renders project name, description, and repository badges', () => {
    const onOpen = vi.fn()
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    render(<ProjectCard project={sampleProject} onOpen={onOpen} onDelete={onDelete} t={t} />)

    expect(screen.getByText('Platform Core')).toBeDefined()
    expect(screen.getByText('Core microservices and api layer')).toBeDefined()
    expect(screen.getByText('scrapify/core-api')).toBeDefined()
    expect(screen.getByText('scrapify/core-worker')).toBeDefined()
    expect(screen.getByText(/Repositories/)).toBeDefined()
  })

  it('requires two clicks to confirm deletion', async () => {
    const onOpen = vi.fn()
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    render(<ProjectCard project={sampleProject} onOpen={onOpen} onDelete={onDelete} t={t} />)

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
    const useStore = mockStore({ open: false })
    const actions = mockActions()
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [sampleProject] })
    const useStoryRuns = (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} })
    const useStoryPreviews = (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({})
    const useSpecBundles = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ status: 'idle', packets: [], history: [] })
    const useStorySpec = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ documents: [], loading: false })
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onAnswerClarification = vi.fn(async () => ({ ok: true as const }))
    const onCancelStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onOpenStoryRuns = vi.fn()

    render(
      <ProjectsAction
        {...({
          wide: true,
          useStore,
          actions,
          useProjects,
          useStoryRuns,
          useStoryPreviews,
          useSpecBundles,
          useStorySpec,
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun,
          onAnswerClarification,
          onCancelStoryRun,
          onOpenStoryRuns,
          t,
        } as unknown as ComponentProps<typeof ProjectsAction>)}
      />,
    )

    expect(screen.getByText('Projects')).toBeDefined()
    expect(screen.getByText('1')).toBeDefined()
    expect(screen.getByText('Agents')).toBeDefined()
    expect(screen.getByText('Model Catalogue')).toBeDefined()
    expect(screen.getByText('Token consumption')).toBeDefined()
    expect(screen.getByText('Runs')).toBeDefined()
    expect(screen.getByText('Manage Skills')).toBeDefined()

    fireEvent.click(screen.getAllByRole('button')[0]!)
    expect(actions.open).toHaveBeenCalled()
  })
})

describe('ProjectsPage', () => {
  it('renders project cards grid and Add Project button when open', () => {
    const useStore = mockStore({ open: true })
    const actions = mockActions()
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [sampleProject] })
    const useStoryRuns = (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} })
    const useStoryPreviews = (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({})
    const useSpecBundles = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ status: 'idle', packets: [], history: [] })
    const useStorySpec = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ documents: [], loading: false })
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onAnswerClarification = vi.fn(async () => ({ ok: true as const }))
    const onCancelStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onOpenStoryRuns = vi.fn()

    const onCreate = vi.fn(async () => ({ ok: true as const, value: { project: sampleProject } }))
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    const onCreateStory = vi.fn()
    const onDeleteStory = vi.fn()
    const onLoad = vi.fn()
    const onGithubStatus = vi.fn(async () => ({
      ok: true as const,
      value: { connected: true as const, configured: true as const, account: { login: 'scrapify', htmlUrl: 'https://github.com/scrapify' } },
    }))
    const onGithubRepos = vi.fn(async () => ({ ok: true as const, value: { repos: [] } }))
    const onGithubBranches = vi.fn(async () => ({ ok: true as const, value: { branches: ['main', 'dev'] } }))

    render(
      <ProjectsPage
        {...({
          useStore,
          actions,
          onCreate,
          onDelete,
          onCreateStory,
          onDeleteStory,
          onLoad,
          onGithubStatus,
          onGithubRepos,
          onGithubBranches,
          useProjects,
          useStoryRuns,
          useStoryPreviews,
          useSpecBundles,
          useStorySpec,
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun,
          onAnswerClarification,
          onCancelStoryRun,
          onOpenStoryRuns,
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    expect(screen.getByText('Add Project')).toBeDefined()
    expect(screen.getByText('Platform Core')).toBeDefined()
    expect(onLoad).toHaveBeenCalled()
  })

  it('renders StoryWorkspace when activeStoryId is selected', () => {
    const useStore = mockStore({ open: true, activeProjectId: 'proj-1', activeStoryId: 'story-1', activeStoryTab: 'timeline' })
    const actions = mockActions()
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [sampleProject] })
    const useStoryRuns = (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} })
    const useStoryPreviews = (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({})
    const useSpecBundles = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ status: 'idle', packets: [], history: [] })
    const useStorySpec = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ documents: [], loading: false })
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onAnswerClarification = vi.fn(async () => ({ ok: true as const }))
    const onCancelStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onOpenStoryRuns = vi.fn()

    const onCreate = vi.fn()
    const onDelete = vi.fn()
    const onCreateStory = vi.fn()
    const onDeleteStory = vi.fn()
    const onLoad = vi.fn()
    const onGithubStatus = vi.fn()
    const onGithubRepos = vi.fn()
    const onGithubBranches = vi.fn()

    render(
      <ProjectsPage
        {...({
          useStore,
          actions,
          onCreate,
          onDelete,
          onCreateStory,
          onDeleteStory,
          onLoad,
          onGithubStatus,
          onGithubRepos,
          onGithubBranches,
          useProjects,
          useStoryRuns,
          useStoryPreviews,
          useSpecBundles,
          useStorySpec,
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun,
          onAnswerClarification,
          onCancelStoryRun,
          onOpenStoryRuns,
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    expect(screen.getByText('Implement Auth Flow')).toBeDefined()
    expect(screen.getByText('Timeline')).toBeDefined()
    expect(screen.getByText('Clarify')).toBeDefined()
    expect(screen.getByText('Plan')).toBeDefined()
    expect(screen.getByText('Terminal')).toBeDefined()
    expect(screen.getByText('Diff')).toBeDefined()
    expect(screen.getByText('Back to Board')).toBeDefined()
    // The requirement the person typed, shown back to them: every other tab is
    // judged against it, and it is the one text on this page they wrote.
    expect(screen.getByText('Add JWT verification and auth middleware')).toBeDefined()
  })

  it('renders empty state when no projects exist', () => {
    const useStore = mockStore({ open: true })
    const actions = mockActions()
    const useProjects = (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [] })
    const useStoryRuns = (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} })
    const useStoryPreviews = (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({})
    const useSpecBundles = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ status: 'idle', packets: [], history: [] })
    const useStorySpec = (selector: (v: Record<string, unknown>) => unknown) =>
      selector({ documents: [], loading: false })
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onAnswerClarification = vi.fn(async () => ({ ok: true as const }))
    const onCancelStoryRun = vi.fn(async () => ({ ok: true as const }))
    const onOpenStoryRuns = vi.fn()

    const onCreate = vi.fn(async () => ({ ok: true as const, value: { project: sampleProject } }))
    const onDelete = vi.fn(async () => ({ ok: true as const }))
    const onCreateStory = vi.fn()
    const onDeleteStory = vi.fn()
    const onLoad = vi.fn()
    const onGithubStatus = vi.fn(async () => ({
      ok: true as const,
      value: { connected: false as const, configured: true as const },
    }))
    const onGithubRepos = vi.fn(async () => ({ ok: true as const, value: { repos: [] } }))
    const onGithubBranches = vi.fn(async () => ({ ok: true as const, value: { branches: ['main'] } }))

    render(
      <ProjectsPage
        {...({
          useStore,
          actions,
          onCreate,
          onDelete,
          onCreateStory,
          onDeleteStory,
          onLoad,
          onGithubStatus,
          onGithubRepos,
          onGithubBranches,
          useProjects,
          useStoryRuns,
          useStoryPreviews,
          useSpecBundles,
          useStorySpec,
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun,
          onAnswerClarification,
          onCancelStoryRun,
          onOpenStoryRuns,
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    expect(screen.getByText('No projects created yet')).toBeDefined()
    expect(screen.getByText('Create First Project')).toBeDefined()
  })
})

describe('ProjectStoryBoard auto-start', () => {
  // Creating a story is the go-ahead to run it: the board starts the run for a
  // story with nothing to wait for, so nobody has to press Start afterwards.
  const renderBoard = (
    onCreateStory: ReturnType<typeof vi.fn>,
    onStartStoryRun: ReturnType<typeof vi.fn>,
    project: Project = sampleProject,
  ) => {
    render(
      <ProjectsPage
        {...({
          useStore: mockStore({ open: true, activeProjectId: 'proj-1', createStoryModalOpen: true }),
          actions: mockActions(),
          onCreate: vi.fn(),
          onDelete: vi.fn(),
          onCreateStory,
          onDeleteStory: vi.fn(),
          onLoad: vi.fn(),
          onGithubStatus: vi.fn(async () => ({ ok: true as const, value: { connected: false as const, configured: false as const } })),
          onGithubRepos: vi.fn(async () => ({ ok: true as const, value: { repos: [] } })),
          onGithubBranches: vi.fn(async () => ({ ok: true as const, value: { branches: ['main'] } })),
          useProjects: (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [project] }),
          useStoryRuns: (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} }),
          useStoryPreviews: (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({}),
          useSpecBundles: (selector: (v: Record<string, unknown>) => unknown) => selector({ status: 'idle', packets: [], history: [] }),
          useStorySpec: (selector: (v: Record<string, unknown>) => unknown) => selector({ documents: [], loading: false }),
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun,
          onAnswerClarification: vi.fn(async () => ({ ok: true as const })),
          onCancelStoryRun: vi.fn(async () => ({ ok: true as const })),
          onOpenStoryRuns: vi.fn(),
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )
  }

  const submitStoryForm = async () => {
    fireEvent.change(screen.getByPlaceholderText(en['story.title.placeholder']), { target: { value: 'Checkout flow' } })
    fireEvent.change(screen.getByPlaceholderText(en['story.desc.placeholder']), { target: { value: 'Build the checkout' } })
    fireEvent.click(screen.getByText(en['story.create.submit']))
    // Creation and the run start are two awaited hops off the submit handler.
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
  }

  const createdStory = (overrides: Record<string, unknown> = {}) => ({
    ok: true as const,
    value: {
      story: {
        id: 'story-new',
        projectId: 'proj-1',
        title: '[ST-100] Checkout flow',
        description: 'Build the checkout',
        priority: 'medium',
        status: 'backlog',
        createdAt: 1714000000000,
        updatedAt: 1714000000000,
        ...overrides,
      },
    },
  })

  it('starts the run for a story that names no prerequisite', async () => {
    const onCreateStory = vi.fn(async () => createdStory())
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    renderBoard(onCreateStory, onStartStoryRun)

    await submitStoryForm()

    expect(onCreateStory).toHaveBeenCalledTimes(1)
    expect(onStartStoryRun).toHaveBeenCalledWith('proj-1', 'story-new')
  })

  it('leaves a story blocked behind an unfinished prerequisite in Backlog', async () => {
    // 'story-1' is in planning, so a Sequential dependant is not eligible yet.
    const onCreateStory = vi.fn(async () => createdStory({
      dependsOn: ['story-1'],
      dependencyType: 'finish_to_start',
    }))
    const onStartStoryRun = vi.fn(async () => ({ ok: true as const }))
    renderBoard(onCreateStory, onStartStoryRun)

    await submitStoryForm()

    expect(onCreateStory).toHaveBeenCalledTimes(1)
    expect(onStartStoryRun).not.toHaveBeenCalled()
  })
})

describe('ModelsPage', () => {
  it('hosts the routing section it is handed', () => {
    render(<ModelsPage renderRoutingSection={() => <p>routing editor</p>} />)
    expect(screen.getByText('Story Run Models')).toBeDefined()
    expect(screen.getByText('routing editor')).toBeDefined()
    // The four phases are named on the page itself, so the choice is legible
    // before a dropdown is opened.
    for (const phase of ['Plan', 'Code', 'Review', 'Adversarial']) {
      expect(screen.getByText(phase)).toBeDefined()
    }
  })

  it('says so when no routing plugin is composed, rather than showing an empty frame', () => {
    render(<ModelsPage />)
    expect(screen.getByText(/composes no story-run routing plugin/)).toBeDefined()
  })
})

describe('Cadence Factory models tab', () => {
  it('fills its body from the Models-tab slot it declares', () => {
    const renderSlot = vi.fn(() => <p>section body</p>)
    render(
      <ProjectsPage
        {...({
          useStore: mockStore({ open: true, activeTab: 'models' }),
          actions: mockActions(),
          renderSlot,
          onCreate: vi.fn(),
          onDelete: vi.fn(),
          onCreateStory: vi.fn(),
          onDeleteStory: vi.fn(),
          onLoad: vi.fn(),
          onGithubStatus: vi.fn(),
          onGithubRepos: vi.fn(),
          onGithubBranches: vi.fn(),
          useProjects: (selector: (v: ProjectView) => unknown) => selector({ status: 'ready', projects: [] }),
          useStoryRuns: (selector: (v: StoryRunView) => unknown) => selector({ status: 'ready', runs: {}, all: [], pricing: {} }),
          useStoryPreviews: (selector: (v: Readonly<Record<string, unknown>>) => unknown) => selector({}),
          useSpecBundles: (selector: (v: Record<string, unknown>) => unknown) => selector({ status: 'idle', packets: [], history: [] }),
          useStorySpec: (selector: (v: Record<string, unknown>) => unknown) => selector({ documents: [], loading: false }),
          onOpenSpecBundles: () => {},
          onImportSpecBundle: async () => ({ ok: true as const }),
          onCreateSpecStories: async () => ({ ok: true as const }),
          onSelectSpecBundle: async () => ({ ok: true as const }),
          onClearSpecBundle: () => {},
          onOpenStorySpec: () => {},
          onOpenStoryPreview: () => {},
          onStartStoryPreview: async () => ({ ok: true as const }),
          onStopStoryPreview: async () => ({ ok: true as const }),
          onStartStoryRun: vi.fn(),
          onAnswerClarification: vi.fn(),
          onCancelStoryRun: vi.fn(),
          onOpenStoryRuns: vi.fn(),
          t,
        } as unknown as ComponentProps<typeof ProjectsPage>)}
      />,
    )

    // The slot key is the entire contract with whichever plugin owns routing:
    // this page declares it and renders what arrives, and the routing plugin
    // registers into it. A rename on either side leaves this tab empty, which
    // is what this assertion is here to catch.
    const [key, owner] = renderSlot.mock.calls[0] as unknown as [string, { close: unknown }]
    expect(key).toBe('cadence.models.page')
    expect(typeof owner.close).toBe('function')
    expect(screen.getByText('section body')).toBeDefined()
  })
})
