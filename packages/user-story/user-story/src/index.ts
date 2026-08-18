/**
 * Root-scoped user-story domain: one durable, cross-session story store behind
 * the Web "Add user story" surface. The store is a storage-domain global
 * singleton (a single shared list, not a per-session log), so the Remote
 * methods take no session identity — any client reads the whole list and
 * appends to it.
 * @module @deepseek-ai/dsh-user-story
 */

import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { DomainGlobal } from '@deepseek-ai/dsh-storage-domain'
// Type-only: resolves ctx.storageDomain for the service inject.
import type {} from '@deepseek-ai/dsh-storage-domain'
import { userStoryDomainSpec } from './spec.ts'
import { UserStoryError, UserStoryId } from './runtime.ts'
import type {
  CreateUserStoryRequest,
  CreateUserStoryResult,
  UserStory,
  UserStoryListResult,
  UserStoryListValue,
  UserStoryPriority,
  UserStoryStatus,
} from './types.ts'

// The pure payload outlet (./types.ts) re-exported onto the package root keeps
// the module edge in the emitted index.d.ts, so aggregate programs consuming
// the declarations still receive the request/result vocabulary.
export type * from './types.ts'
export { userStoryDomainSpec, userStoryListSchema, userStorySchema } from './spec.ts'
export { UserStoryError, UserStoryId } from './runtime.ts'
export type { UserStoryErrorCode } from './runtime.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    userStories: UserStoryService
  }
}

/** Deployment defaults for story creation. */
export interface Config {
  /** Priority used when a create request omits its own.
   * @default medium */
  defaultPriority?: UserStoryPriority
}

const PRIORITIES: ReadonlySet<UserStoryPriority> = new Set(['low', 'medium', 'high'])
const STATUSES: ReadonlySet<UserStoryStatus> = new Set(['open', 'in_progress', 'done'])

/** Validate and normalize one title at the domain boundary. */
function resolveTitle(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new UserStoryError('user story title must be a non-empty string', 'USER_STORY_INVALID_TITLE')
  }
  return value.trim()
}

/** Validate and normalize one optional free-form field. */
function resolveOptional(value: unknown): string | undefined {
  if (value === undefined) return undefined
  return resolveTitle(value)
}

/** Resolve and validate one optional priority. */
function resolvePriority(value: UserStoryPriority | undefined, fallback: UserStoryPriority): UserStoryPriority {
  const priority = value ?? fallback
  if (!PRIORITIES.has(priority)) {
    throw new UserStoryError('user story priority is invalid', 'USER_STORY_INVALID_PRIORITY')
  }
  return priority
}

/** Resolve and validate one optional status, defaulting new stories to `open`. */
function resolveStatus(value: UserStoryStatus | undefined): UserStoryStatus {
  const status = value ?? 'open'
  if (!STATUSES.has(status)) {
    throw new UserStoryError('user story status is invalid', 'USER_STORY_INVALID_STATUS')
  }
  return status
}

/** Copy and freeze one story before it crosses the service boundary. */
function snapshotStory(story: UserStory): UserStory {
  return Object.freeze({
    id: story.id,
    title: story.title,
    ...story.description === undefined ? {} : { description: story.description },
    ...story.acceptanceCriteria === undefined ? {} : { acceptanceCriteria: story.acceptanceCriteria },
    priority: story.priority,
    status: story.status,
    createdAt: story.createdAt,
  })
}

/** Copy and freeze the whole list response. */
function snapshotList(value: UserStoryListValue): UserStoryListResult {
  return Object.freeze({ stories: Object.freeze(value.stories.map(snapshotStory)) })
}

/**
 * User-story service (`ctx.userStories`): one durable, root-scoped store
 * shared across every session. It never touches a Session or Agent — the
 * store is global, so the Remote surface is session-less.
 */
export class UserStoryService extends TypertRemoteService {
  static inject = ['storageDomain']

  static Config: z<Config> = z.object({
    defaultPriority: z.union(['low', 'medium', 'high'] as const).default('medium'),
  })

  private readonly defaultPriority: UserStoryPriority
  private store?: DomainGlobal<UserStoryListValue>

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'userStories')
    this.defaultPriority = config.defaultPriority ?? 'medium'
  }

  /** Open and own the one root-scoped user-story domain global. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(userStoryDomainSpec)
    this.ctx.effect(() => async () => {
      await domain.close()
    }, 'user-story.domainClose')
    this.store = domain.global
  }

  /**
   * Read the whole shared story list.
   * @returns every recorded story, in creation order.
   */
  @Remote('list')
  list(): Promise<UserStoryListResult> {
    return Promise.resolve(snapshotList(this.requireStore().get()))
  }

  /**
   * Create one user story in the shared store.
   * @param request - validated story fields; priority and status are optional
   *   and default to `medium` / `open`.
   * @returns the durable story identity.
   */
  @Remote('create')
  async create(request: CreateUserStoryRequest): Promise<CreateUserStoryResult> {
    const description = resolveOptional(request.description)
    const acceptanceCriteria = resolveOptional(request.acceptanceCriteria)
    const story: UserStory = Object.freeze({
      id: UserStoryId(`story-${randomUUID()}`),
      title: resolveTitle(request.title),
      priority: resolvePriority(request.priority, this.defaultPriority),
      status: resolveStatus(request.status),
      createdAt: Date.now(),
      ...description === undefined ? {} : { description },
      ...acceptanceCriteria === undefined ? {} : { acceptanceCriteria },
    })
    const store = this.requireStore()
    await store.set(Object.freeze({ stories: Object.freeze([...store.get().stories, story]) }))
    return { id: story.id }
  }

  /** Resolve the initialized store or fail a broken service lifecycle. */
  private requireStore(): DomainGlobal<UserStoryListValue> {
    if (this.store === undefined) {
      throw new Error('user-story: durable domain is not initialized')
    }
    return this.store
  }
}

export default UserStoryService
