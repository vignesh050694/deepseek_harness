/**
 * The projects page store: whether the full-screen module surface and modal are open.
 * @module @deepseek-ai/dsh-client-ui-projects/client/page-store
 */

import { defineStore } from '@deepseek-ai/dsh-client-runtime/client'

/** Open/closed state of the projects page surface and creation modal. */
export interface ProjectsPageState {
  open: boolean
  modalOpen: boolean
}

/**
 * Create the shared page-store handle.
 * @returns the page-store handle.
 */
export function createProjectsPageStore() {
  return defineStore({
    init: (): ProjectsPageState => ({ open: false, modalOpen: false }),
    actions: {
      open(draft) {
        draft.open = true
      },
      close(draft) {
        draft.open = false
        draft.modalOpen = false
      },
      openModal(draft) {
        draft.modalOpen = true
      },
      closeModal(draft) {
        draft.modalOpen = false
      },
    },
  })
}
