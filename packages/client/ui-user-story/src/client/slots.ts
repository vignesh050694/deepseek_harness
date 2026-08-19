/**
 * The user-story sidebar contract: the injected face of the
 * `sidebar.footer.action` entry this package registers, plus the object-layer
 * vocabulary the entry's controller publishes. The target slot is declared
 * (children table) and typed by ui-sidebar; this package only contributes the
 * entry, so no SlotMap merge lives here. The story list is NOT an owner prop
 * or a projection — it arrives through the inject `hooks` compartment (the
 * reserved `stories` observable the renderer binds to `useStories`).
 */

import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  GithubConnectionStatus,
  GithubListReposResult,
} from '@deepseek-ai/dsh-github/client'
import type {
  CreateUserStoryRequest,
  CreateUserStoryResult,
  UserStory,
  UserStoryListResult,
} from '@deepseek-ai/dsh-user-story/client'

/** The two Remote calls the user-story controller needs (session-less: the store is global). */
export interface UserStoryRemote {
  /** Read the whole shared story list. */
  list: () => Promise<RemoteResult<UserStoryListResult>>
  /** Append one story to the shared store. */
  create: (request: CreateUserStoryRequest) => Promise<RemoteResult<CreateUserStoryResult>>
}

/** Load state of the one list read that seeds the surface. */
export type UserStoryStatus = 'cold' | 'loading' | 'ready' | 'error'

/** Immutable view published to the trigger badge and the panel list. */
export interface UserStoryView {
  status: UserStoryStatus
  /** Every recorded story, in creation order. */
  stories: readonly UserStory[]
  /** Reason the last load or create failed, cleared by the next success. */
  error: string | null
}

/** Settled outcome of one story-create call surfaced to the form. */
export type AddStoryResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

/**
 * Settled outcome of one story-develop call surfaced on the story card. On
 * success the chat already shows the fresh development conversation, so the
 * failure branch is the only one the UI needs to act on.
 */
export type DevelopStoryResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

/**
 * Where one story-develop runs: the current/recent local workspace, or a
 * GitHub repository provisioned as a fresh working copy first.
 */
export type DevelopDestination =
  | { readonly kind: 'local' }
  | { readonly kind: 'github'; readonly fullName: string }

/**
 * Injected business face of the user-story footer entry: the create verb plus
 * the reserved `hooks` compartment carrying the live story list. The renderer
 * binds `stories` to a `useStories` selector hook on the component.
 */
export interface UserStoryInjected {
  /**
   * Record one user story through the global userStory Remote.
   * @param request - validated story fields.
   */
  onCreate: (request: CreateUserStoryRequest) => Promise<AddStoryResult>
  /**
   * Seed the shared story list (idempotent; collapses concurrent callers).
   * The panel calls it on mount so a cold view fills in.
   */
  onLoad: () => void
  /**
   * Spin a fresh development conversation out of one story: connect the
   * owning workspace's blank session, reveal it in the chat, and send the
   * story as the opening prompt. The page closes on success.
   * @param story - the recorded story to develop.
   * @param destination - where to run the story; omitted develops in the
   *   current/recent local workspace.
   */
  onDevelop: (story: UserStory, destination?: DevelopDestination) => Promise<DevelopStoryResult>
  /** Read the GitHub connection facts for the destination picker. */
  onGithubStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  /** List the connected account's repos for the destination picker. */
  onGithubRepos: () => Promise<RemoteResult<GithubListReposResult>>
  /** Reserved hooks compartment: the registrant-private reactive facts. */
  hooks: {
    /** The live root-scoped story list (bound to `useStories`). */
    stories: HostObservable<UserStoryView>
  }
}

/**
 * Injected business face of the `shell.overlay` page entry: the same read
 * surface as the trigger face. Page open/closed state lives in the shared page
 * store, surfaced as the entries' `useStore`/`actions` share (not here).
 */
export interface UserStoryPageInjected {
  /**
   * Record one user story through the global userStory Remote.
   * @param request - validated story fields.
   */
  onCreate: (request: CreateUserStoryRequest) => Promise<AddStoryResult>
  /** Seed the shared story list (idempotent). The page calls it on open. */
  onLoad: () => void
  /**
   * Spin a fresh development conversation out of one story: connect the
   * owning workspace's blank session, reveal it in the chat, and send the
   * story as the opening prompt. The page closes on success.
   * @param story - the recorded story to develop.
   * @param destination - where to run the story; omitted develops in the
   *   current/recent local workspace.
   */
  onDevelop: (story: UserStory, destination?: DevelopDestination) => Promise<DevelopStoryResult>
  /** Read the GitHub connection facts for the destination picker. */
  onGithubStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  /** List the connected account's repos for the destination picker. */
  onGithubRepos: () => Promise<RemoteResult<GithubListReposResult>>
  /** Reserved hooks compartment: the live story list, bound to `useStories`. */
  hooks: {
    stories: HostObservable<UserStoryView>
  }
}
