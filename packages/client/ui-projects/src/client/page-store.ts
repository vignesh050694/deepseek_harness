/**
 * The projects & Cadence Factory page store: manages active sidebar tab and modal states.
 * @module @deepseek-ai/dsh-client-ui-projects/client/page-store
 */

import { defineStore } from '@deepseek-ai/dsh-client-runtime/client'

export type CadenceTab =
  | 'projects'
  | 'agents'
  | 'models'
  | 'usage'
  | 'runs'
  | 'skills'

export type StoryTab =
  | 'timeline'
  | 'clarify'
  | 'plan'
  | 'reviews'
  | 'terminal'
  | 'diff'
  | 'preview'
  | 'spec'

/** Open/closed state of the Cadence surface, active tab, active project, and modals. */
export interface ProjectsPageState {
  open: boolean
  activeTab: CadenceTab
  modalOpen: boolean
  activeProjectId: string | null
  activeStoryId: string | null
  activeStoryTab: StoryTab
  createStoryModalOpen: boolean
}

/**
 * Create the shared page-store handle.
 * @returns the page-store handle.
 */
export function createProjectsPageStore() {
  return defineStore({
    init: (): ProjectsPageState => ({
      open: true,
      activeTab: 'projects',
      modalOpen: false,
      activeProjectId: null,
      activeStoryId: null,
      activeStoryTab: 'timeline',
      createStoryModalOpen: false,
    }),
    actions: {
      open(draft) {
        draft.open = true
      },
      close(draft) {
        draft.open = false
        draft.modalOpen = false
        draft.createStoryModalOpen = false
      },
      setActiveTab(draft, tab: CadenceTab) {
        draft.activeTab = tab
        draft.open = true
      },
      openModal(draft) {
        draft.modalOpen = true
      },
      closeModal(draft) {
        draft.modalOpen = false
      },
      selectProject(draft, id: string | null) {
        draft.activeProjectId = id
        draft.activeStoryId = null
      },
      selectStory(draft, id: string | null) {
        draft.activeStoryId = id
        draft.activeStoryTab = 'timeline'
      },
      setActiveStoryTab(draft, tab: StoryTab) {
        draft.activeStoryTab = tab
      },
      openCreateStoryModal(draft) {
        draft.createStoryModalOpen = true
      },
      closeCreateStoryModal(draft) {
        draft.createStoryModalOpen = false
      },
    },
  })
}
