/**
 * ProjectsPage: Full-screen overlay page managing and displaying projects in a card grid.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectsPage
 */

import { useEffect } from 'react'
import clsx from 'clsx'
import {
  Button, IconFolderOpen16, IconLoadingOutline16, IconPlusOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { createProjectsPageStore } from './page-store.ts'
import type { ProjectsPageInjected } from './slots.ts'
import { ProjectCard } from './ProjectCard.tsx'
import { CreateProjectModal } from './CreateProjectModal.tsx'
import css from './ProjectsPage.module.css'

type PageStore = ReturnType<typeof createProjectsPageStore>

export type ProjectsPageProps =
  PropsRuntime<'shell.overlay'>
  & PropsStore<PageStore>
  & InjectFace<ProjectsPageInjected>
  & PropsLocale<'projects'>

export function ProjectsPage({
  useStore,
  actions,
  onCreate,
  onDelete,
  onLoad,
  onGithubStatus,
  onGithubRepos,
  useProjects,
  t,
}: ProjectsPageProps) {
  const open = useStore(s => s.open)

  // Escape key closes page
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        actions.close()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, actions])

  if (!open) return null

  return (
    <ProjectsPageBody
      useStore={useStore}
      actions={actions}
      onCreate={onCreate}
      onDelete={onDelete}
      onLoad={onLoad}
      onGithubStatus={onGithubStatus}
      onGithubRepos={onGithubRepos}
      useProjects={useProjects}
      t={t}
    />
  )
}

interface ProjectsPageBodyProps {
  useStore: ProjectsPageProps['useStore']
  actions: ProjectsPageProps['actions']
  onCreate: ProjectsPageProps['onCreate']
  onDelete: ProjectsPageProps['onDelete']
  onLoad: ProjectsPageProps['onLoad']
  onGithubStatus: ProjectsPageProps['onGithubStatus']
  onGithubRepos: ProjectsPageProps['onGithubRepos']
  useProjects: ProjectsPageProps['useProjects']
  t: ProjectsPageProps['t']
}

function ProjectsPageBody({
  useStore,
  actions,
  onCreate,
  onDelete,
  onLoad,
  onGithubStatus,
  onGithubRepos,
  useProjects,
  t,
}: ProjectsPageBodyProps) {
  const modalOpen = useStore(s => s.modalOpen)
  const view = useProjects(v => v)

  // Seed list on mount
  useEffect(() => {
    onLoad()
  }, [onLoad])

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
          <Button
            variant="primary"
            size="md"
            icon={<IconPlusOutline16 size={16} />}
            onClick={() => { actions.openModal() }}
          >
            {t('page.add')}
          </Button>
        </div>
      </header>

      <main className={css.content}>
        {view.status === 'loading' && (
          <div className={css.loadingContainer}>
            <IconLoadingOutline16 size={24} className={css.spinner} />
            <span>{t('page.loading')}</span>
          </div>
        )}

        {view.status === 'error' && (
          <div className={css.errorBanner} role="alert">
            {t('page.error', { message: view.error ?? '' })}
          </div>
        )}

        {view.status === 'ready' && view.projects.length === 0 && (
          <div className={css.emptyState}>
            <div className={css.emptyIconWrapper}>
              <IconFolderOpen16 size={48} className={css.emptyIcon} />
            </div>
            <h2 className={css.emptyTitle}>{t('page.empty.title')}</h2>
            <p className={css.emptyDesc}>{t('page.empty.desc')}</p>
            <Button
              variant="primary"
              size="md"
              icon={<IconPlusOutline16 size={16} />}
              onClick={() => { actions.openModal() }}
            >
              {t('page.empty.action')}
            </Button>
          </div>
        )}

        {view.projects.length > 0 && (
          <div className={css.grid}>
            {view.projects.map(project => (
              <ProjectCard
                key={project.id}
                project={project}
                onDelete={onDelete}
                t={t}
              />
            ))}
          </div>
        )}
      </main>

      <CreateProjectModal
        open={modalOpen}
        onClose={() => { actions.closeModal() }}
        onCreate={onCreate}
        onGithubStatus={onGithubStatus}
        onGithubRepos={onGithubRepos}
        t={t}
      />
    </div>
  )
}
