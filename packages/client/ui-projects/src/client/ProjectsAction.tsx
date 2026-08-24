/**
 * ProjectsAction: sidebar trigger button for Projects management.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectsAction
 */

import clsx from 'clsx'
import { IconFolderOpen16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { createProjectsPageStore } from './page-store.ts'
import type { ProjectsInjected } from './slots.ts'
import css from './ProjectsAction.module.css'

type PageStore = ReturnType<typeof createProjectsPageStore>

export type ProjectsActionProps =
  PropsRuntime<'sidebar.footer.action'>
  & PropsStore<PageStore>
  & InjectFace<ProjectsInjected>
  & PropsLocale<'projects'>

export function ProjectsAction({ wide, useStore, actions, useProjects, t }: ProjectsActionProps) {
  const open = useStore(s => s.open)
  const count = useProjects(view => view.projects.length)
  const status = useProjects(view => view.status)

  return (
    <button
      type="button"
      className={clsx(css.trigger, !wide && css.rail, open && css.active)}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t('trigger.aria')}
      onClick={() => { actions.open() }}
    >
      <IconFolderOpen16 size={wide ? 16 : 18} />
      {wide && <span className={css.triggerLabel}>{t('trigger.label')}</span>}
      {wide && status === 'ready' && count > 0 && <span className={css.badge}>{count}</span>}
    </button>
  )
}
