/**
 * The user-story page store: whether the full-screen module surface is open.
 * One shared handle backs both the sidebar trigger (which opens it) and the
 * `shell.overlay` page (which renders and closes it), so the two entries stay
 * in lock-step without reaching into each other.
 * @module @deepseek-ai/dsh-client-ui-user-story/client/page-store
 */

import { defineStore } from '@deepseek-ai/dsh-client-runtime/client'

/** Open/closed state of the user-story page surface. */
export interface UserStoryPageState {
  open: boolean
}

/**
 * Create the shared page-store handle. Called once in the plugin body; the
 * handle is passed to both slot registrations so they share one instance.
 * @returns the page-store handle.
 */
export function createUserStoryPageStore() {
  return defineStore({
    init: (): UserStoryPageState => ({ open: false }),
    actions: {
      /** Open the page. */
      open(draft) {
        draft.open = true
      },
      /** Close the page. */
      close(draft) {
        draft.open = false
      },
    },
  })
}
