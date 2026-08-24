/** English localization dictionary for Projects management surface. */

export const NS = 'projects' as const

export type ProjectsKey = keyof typeof en

export const en = {
  'trigger.label': 'Projects',
  'trigger.aria': 'Open projects manager',
  'page.title': 'Projects',
  'page.subtitle': 'Organize multi-repository software projects and workspaces',
  'page.close': 'Close projects',
  'page.add': '+ Add Project',
  'page.empty.title': 'No projects created yet',
  'page.empty.desc': 'Create your first project to bundle and manage multiple repositories together.',
  'page.empty.action': 'Create First Project',
  'page.loading': 'Loading projects…',
  'page.error': 'Failed to load projects: {{message}}',
  'modal.title': 'Create New Project',
  'modal.desc': 'Define your project and select one or more repositories to attach.',
  'modal.name': 'Project Name',
  'modal.name.placeholder': 'e.g. Core Banking Platform, E-Commerce Suite',
  'modal.desc.label': 'Description (Optional)',
  'modal.desc.placeholder': 'Brief description of the project...',
  'modal.repos.title': 'Select Repositories',
  'modal.repos.search': 'Search repositories…',
  'modal.repos.empty': 'No repositories found. Connect to GitHub in Settings or add manually.',
  'modal.repos.loading': 'Loading GitHub repositories…',
  'modal.repos.custom': '+ Add Custom Repository (e.g. owner/repo)',
  'modal.repos.selected': '{{count}} selected',
  'modal.cancel': 'Cancel',
  'modal.submit': 'Create Project',
  'modal.creating': 'Creating…',
  'card.repositories': '{{count}} Repositories',
  'card.repository': '1 Repository',
  'card.noRepos': 'No repositories attached',
  'card.delete': 'Delete project',
  'card.open': 'Open Project',
  'card.created': 'Created {{date}}',
  'error.emptyName': 'Project name is required',
  'error.failed': 'Failed to create project: {{message}}',
} satisfies Record<string, string>
