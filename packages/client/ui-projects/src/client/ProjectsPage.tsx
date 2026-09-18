/**
 * ProjectsPage: Full-screen Cadence Factory overlay routing Projects, Agents,
 * Model Catalogue, Token consumption, Runs, and Manage Skills views.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectsPage
 */

import { useEffect } from 'react'
import clsx from 'clsx'
import { IconFolderOpen16, IconPlusOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
import './slot-contract.ts'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import type { createProjectsPageStore, ProjectsPageState } from './page-store.ts'
import type { ProjectsPageInjected, ProjectView, StoryRunView } from './slots.ts'
import { ProjectCard } from './ProjectCard.tsx'
import { CreateProjectModal } from './CreateProjectModal.tsx'
import { ProjectStoryBoard } from './ProjectStoryBoard.tsx'
import { AgentsPage } from './AgentsPage.tsx'
import { ModelsPage } from './ModelsPage.tsx'
import { UsagePage } from './UsagePage.tsx'
import { RunsPage } from './RunsPage.tsx'
import { SkillsPage } from './SkillsPage.tsx'
import { StoryWorkspace } from './StoryWorkspace.tsx'
import css from './ProjectsPage.module.css'

type PageStore = ReturnType<typeof createProjectsPageStore>

export type ProjectsPageProps =
  PropsRuntime<'shell.overlay'>
  & PropsRenderSlots<'cadence.models.page'>
  & PropsStore<PageStore>
  & InjectFace<ProjectsPageInjected>
  & PropsLocale<'projects'>
  & {
    useProjects: <T>(selector: (view: ProjectView) => T) => T
    useStoryRuns: <T>(selector: (view: StoryRunView) => T) => T
  }

export function ProjectsPage({
  useStore,
  actions,
  renderSlot,
  onCreate,
  onDelete,
  onCreateStory,
  onDeleteStory,
  onLoad,
  onGithubStatus,
  onGithubRepos,
  onGithubBranches,
  onGithubConnectToken,
  onGithubStartDeviceFlow,
  onGithubPollDeviceFlow,
  onGithubDisconnect,
  onStartStoryRun,
  onAnswerClarification,
  onCancelStoryRun,
  onOpenStoryRuns,
  onOpenStoryPreview,
  onStartStoryPreview,
  onStopStoryPreview,
  onOpenSpecBundles,
  onImportSpecBundle,
  onCreateSpecStories,
  onSelectSpecBundle,
  onClearSpecBundle,
  useProjects,
  useStoryRuns,
  useStoryPreviews,
  useSpecBundles,
  useStorySpec,
  onOpenStorySpec,
  t,
}: ProjectsPageProps) {
  const modalOpen = useStore((s: ProjectsPageState) => s.modalOpen)
  const activeProjectId = useStore((s: ProjectsPageState) => s.activeProjectId)
  const activeStoryId = useStore((s: ProjectsPageState) => s.activeStoryId)
  const activeStoryTab = useStore((s: ProjectsPageState) => s.activeStoryTab)
  const createStoryModalOpen = useStore((s: ProjectsPageState) => s.createStoryModalOpen)
  const activeTab = useStore((s: ProjectsPageState) => s.activeTab)
  const view = useProjects(v => v)
  const runView = useStoryRuns(v => v)
  const previewViews = useStoryPreviews(v => v)
  const specView = useSpecBundles(v => v)
  const storySpec = useStorySpec(v => v)

  // Seed list on mount
  useEffect(() => {
    onLoad()
  }, [onLoad])

  // Follow the open project's runs. The controller polls only while a run is
  // advancing, so pointing it at a project is not a standing cost.
  useEffect(() => {
    if (activeProjectId === null) return
    onOpenStoryRuns(activeProjectId)
  }, [activeProjectId, onOpenStoryRuns])

  // Point the bundle controller at the open project, and clear on the way out:
  // a preview staged for one project must never offer to schedule into another.
  useEffect(() => {
    onOpenSpecBundles(activeProjectId ?? undefined)
  }, [activeProjectId, onOpenSpecBundles])

  // Point the preview controller at the open story's run. Passing `undefined`
  // on the way out stops its polling: a preview left starting on a story
  // nobody is looking at is a timer nobody asked for.
  const openRunId = activeStoryId === null ? undefined : runView.runs[activeStoryId]?.id
  useEffect(() => {
    onOpenStoryPreview(openRunId)
  }, [openRunId, onOpenStoryPreview])

  // Read the open story's packet. Keyed on the story rather than the project so
  // a board of sixteen packets never pulls a megabyte of prose to draw cards.
  const openStory = activeStoryId === null
    ? undefined
    : view.projects.flatMap((p: Project) => p.stories ?? []).find(s => s.id === activeStoryId)
  const openBundleId = openStory?.specBundleId
  const openPacketId = openStory?.specPacketId
  useEffect(() => {
    onOpenStorySpec(openBundleId, openPacketId)
  }, [openBundleId, openPacketId, onOpenStorySpec])

  // Route other Cadence Factory sections
  if (activeTab === 'agents') {
    return <AgentsPage />
  }
  if (activeTab === 'models') {
    // Every contribution, not one picked by id: the slot exists to be filled,
    // and a deployment that mounts a different routing plugin should reach this
    // tab without this page naming it.
    return (
      <ModelsPage
        renderRoutingSection={() =>
          renderSlot('cadence.models.page', { close: () => { actions.close() } })}
      />
    )
  }
  if (activeTab === 'usage') {
    return (
      <UsagePage
        projects={view.projects}
        runView={runView}
        onLoadRuns={() => { onOpenStoryRuns() }}
      />
    )
  }
  if (activeTab === 'runs') {
    return (
      <RunsPage
        projects={view.projects}
        onOpenProject={(id) => {
          actions.setActiveTab('projects')
          actions.selectProject(id)
        }}
      />
    )
  }
  if (activeTab === 'skills') {
    return <SkillsPage />
  }

  const activeProject = view.projects.find((p: Project) => p.id === activeProjectId)

  // If a story within the active project is selected, render the full Story Execution Workspace
  const activeStory = (activeProject?.stories ?? []).find(s => s.id === activeStoryId)
  const activeRunPreview = activeStory === undefined
    ? { busy: false }
    : previewViews[runView.runs[activeStory.id]?.id ?? ''] ?? { busy: false }
  if (activeProject !== undefined && activeStory !== undefined) {
    return (
      <StoryWorkspace
        project={activeProject}
        story={activeStory}
        run={runView.runs[activeStory.id]}
        activeTab={activeStoryTab}
        onSelectTab={(tab) => { actions.setActiveStoryTab(tab) }}
        onBack={() => { actions.selectStory(null) }}
        onStartRun={async () => await onStartStoryRun(activeProject.id, activeStory.id)}
        onCancelRun={async runId => await onCancelStoryRun(runId)}
        preview={activeRunPreview.preview}
        previewProposal={activeRunPreview.proposal}
        previewBusy={activeRunPreview.busy}
        onStartPreview={async (command) => {
          const run = runView.runs[activeStory.id]
          if (run === undefined) {
            return { ok: false, error: { code: 'NO_RUN', message: 'This story has no run to preview' } }
          }
          return await onStartStoryPreview(run.id, command)
        }}
        spec={storySpec}
        onStopPreview={async () => {
          const run = runView.runs[activeStory.id]
          if (run === undefined) {
            return { ok: false, error: { code: 'NO_RUN', message: 'This story has no run to preview' } }
          }
          return await onStopStoryPreview(run.id)
        }}
        onAnswer={async (round, answers) => {
          const run = runView.runs[activeStory.id]
          if (run === undefined) {
            return { ok: false, error: { code: 'NO_RUN', message: 'This story has no run to answer' } }
          }
          return await onAnswerClarification({ runId: run.id, round, answers })
        }}
      />
    )
  }

  // If a project is selected, render its Kanban Story Board
  if (activeProject !== undefined) {
    return (
      <ProjectStoryBoard
        project={activeProject}
        onBack={() => { actions.selectProject(null) }}
        onSelectStory={(id) => { actions.selectStory(id) }}
        modalOpen={createStoryModalOpen}
        onOpenModal={() => { actions.openCreateStoryModal() }}
        onCloseModal={() => { actions.closeCreateStoryModal() }}
        onCreateStory={onCreateStory}
        onDeleteStory={onDeleteStory}
        onGithubBranches={onGithubBranches}
        runs={runView.runs}
        specView={specView}
        onImportSpec={onImportSpecBundle}
        onCreateSpecStories={onCreateSpecStories}
        onSelectSpec={onSelectSpecBundle}
        onClearSpec={onClearSpecBundle}
        onStartRun={async storyId => await onStartStoryRun(activeProject.id, storyId)}
        t={t}
      />
    )
  }

  return (
    <div className={clsx(css.page)} role="dialog" aria-modal="true" aria-label={t('page.title')}>
      <header className={css.header}>
        <div className={css.headerLeft}>
          <div className={css.titleBlock}>
            <div className={css.titleRow}>
              <IconFolderOpen16 size={22} className={css.titleIcon} />
              <h1 className={css.title}>{t('page.title')}</h1>
              {view.projects.length > 0 && (
                <span className={css.countBadge}>{view.projects.length}</span>
              )}
            </div>
            <p className={css.subtitle}>{t('page.subtitle')}</p>
          </div>
        </div>

        <div className={css.headerRight}>
          <button
            type="button"
            className={css.addBtn}
            onClick={() => { actions.openModal() }}
          >
            <IconPlusOutline16 size={15} />
            <span>{t('page.add')}</span>
          </button>
        </div>
      </header>

      <div className={css.content}>
        {view.status === 'loading' && (
          <div className={css.loadingState}>
            <span>Loading projects…</span>
          </div>
        )}

        {view.status === 'ready' && view.projects.length === 0 && (
          <div className={css.emptyState}>
            <IconFolderOpen16 size={48} className={css.emptyIcon} />
            <h2 className={css.emptyTitle}>{t('page.empty.title')}</h2>
            <p className={css.emptyDesc}>{t('page.empty.desc')}</p>
            <button
              type="button"
              className={css.emptyAction}
              onClick={() => { actions.openModal() }}
            >
              <IconPlusOutline16 size={16} />
              <span>{t('page.empty.action')}</span>
            </button>
          </div>
        )}

        {view.status === 'ready' && view.projects.length > 0 && (
          <div className={css.grid}>
            {view.projects.map((project: Project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onOpen={() => { actions.selectProject(project.id) }}
                onDelete={async id => await onDelete(id)}
                t={t}
              />
            ))}
          </div>
        )}
      </div>

      <CreateProjectModal
        open={modalOpen}
        onClose={() => { actions.closeModal() }}
        onCreate={onCreate}
        onGithubStatus={onGithubStatus}
        onGithubRepos={onGithubRepos}
        onGithubConnectToken={onGithubConnectToken}
        onGithubStartDeviceFlow={onGithubStartDeviceFlow}
        onGithubPollDeviceFlow={onGithubPollDeviceFlow}
        onGithubDisconnect={onGithubDisconnect}
        t={t}
      />
    </div>
  )
}
