/**
 * ProjectsAction: sidebar navigation items for Projects, Agents, Models, Usage, Runs, and Skills.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectsAction
 */

import clsx from 'clsx'
import {
  IconAgentPresetOutline16,
  IconCodeOutline16,
  IconFolderOpen16,
  IconGlobeOutline14,
  IconPlayOutline16,
  IconSettingsOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { CadenceTab, createProjectsPageStore } from './page-store.ts'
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
  const activeTab = useStore(s => s.activeTab)
  const count = useProjects(view => view.projects.length)
  const status = useProjects(view => view.status)

  const navItems: Array<{
    key: CadenceTab
    label: string
    icon: typeof IconFolderOpen16
    badge?: number | undefined
  }> = [
    {
      key: 'projects',
      label: t('trigger.label'),
      icon: IconFolderOpen16,
      badge: status === 'ready' && count > 0 ? count : undefined,
    },
    {
      key: 'agents',
      label: 'Agents',
      icon: IconAgentPresetOutline16,
    },
    {
      key: 'models',
      label: 'Model Catalogue',
      icon: IconSettingsOutline16,
    },
    {
      key: 'usage',
      label: 'Token consumption',
      icon: IconGlobeOutline14,
    },
    {
      key: 'runs',
      label: 'Runs',
      icon: IconPlayOutline16,
    },
    {
      key: 'skills',
      label: 'Manage Skills',
      icon: IconCodeOutline16,
    },
  ]

  return (
    <div className={css.container}>
      {navItems.map((item) => {
        const Icon = item.icon
        const isActive = open && activeTab === item.key

        return (
          <button
            key={item.key}
            type="button"
            className={clsx(css.trigger, !wide && css.rail, isActive && css.active)}
            aria-haspopup="dialog"
            aria-expanded={isActive}
            aria-label={item.label}
            onClick={() => {
              actions.setActiveTab(item.key)
              actions.open()
            }}
          >
            <Icon size={wide ? 16 : 18} />
            {wide && <span className={css.triggerLabel}>{item.label}</span>}
            {wide && item.badge !== undefined && (
              <span className={css.badge}>{item.badge}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
