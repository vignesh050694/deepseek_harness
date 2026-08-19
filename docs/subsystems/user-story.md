# User Stories

[dsh-user-story](../../packages/user-story/user-story) (`ctx.userStories`) owns one durable list of user stories shared by every session. A story is a small written intent — title, optional background and acceptance conditions, a priority and a lifecycle status — that a person adds in the Web surface and later hands to an agent to develop. The store is a [storage domain](storage.md) global singleton, not a session log, so the Remote surface takes no session identity: any client reads the whole list and appends to it. The domain is model-free; creating a story performs no model request.

Source: [`packages/user-story/user-story/src/types.ts`](../../packages/user-story/user-story/src/types.ts)

## Public types

```ts type-equiv
/** Identifies one user story across its durable history. */
type UserStoryId = Branded<'UserStoryId'>
```

```ts type-equiv
/** The three business priority levels a story may carry. */
type UserStoryPriority = 'low' | 'medium' | 'high'
```

```ts type-equiv
/** The durable lifecycle status of one story; every newly created story opens at `'open'`. */
type UserStoryStatus = 'open' | 'in_progress' | 'done'
```

```ts type-equiv
/** The fields a person supplies when adding one story. */
interface CreateUserStoryRequest {
  /** Human-visible story title; non-empty and normalized. */
  readonly title: string
  /** Free-form background or intent. */
  readonly description?: string
  /** Free-form conditions the finished story must satisfy. */
  readonly acceptanceCriteria?: string
  /** Business priority; defaults to `'medium'` when omitted. */
  readonly priority?: UserStoryPriority
  /** Lifecycle status; defaults to `'open'` when omitted. */
  readonly status?: UserStoryStatus
}
```

```ts type-equiv
/** Full durable state of one user story. */
interface UserStory {
  /** Stable identity. */
  readonly id: UserStoryId
  /** Story title (non-empty, normalized). */
  readonly title: string
  /** Story background or intent, absent when none was supplied. */
  readonly description?: string
  /** Acceptance conditions, absent when none were supplied. */
  readonly acceptanceCriteria?: string
  /** Business priority. */
  readonly priority: UserStoryPriority
  /** Lifecycle status. */
  readonly status: UserStoryStatus
  /** Epoch milliseconds of the create mutation. */
  readonly createdAt: number
}
```

```ts type-equiv
/** Wire-safe acknowledgement of one created story. */
interface CreateUserStoryResult {
  /** The durable story identity. */
  readonly id: UserStoryId
}
```

```ts type-equiv
/** The whole root-scoped story list, in creation order. */
interface UserStoryListValue {
  /** Every story recorded so far, in creation order. */
  readonly stories: readonly UserStory[]
}
```

```ts type-equiv
/** Result of the session-less `list` Remote: the whole shared story list. */
type UserStoryListResult = UserStoryListValue

```

## The store

The `user_story` domain declares one `global` slot holding `{ stories: [] }` and no keyed tables, because the whole subsystem is one shared list. `list()` returns a frozen snapshot in creation order; `create()` appends a frozen story carrying a fresh `UserStoryId`, the normalized title, the resolved priority and status, and the host's creation time. Stories are append-only: there is no edit, delete, or status-transition verb, so a snapshot only ever grows.

Creation validates at the domain boundary and fails loud rather than storing a normalized guess: a blank or non-string title is `USER_STORY_INVALID_TITLE`, and a priority or status outside its literal set is rejected. An omitted priority takes the deployment's `defaultPriority` (`medium` unless configured); an omitted status opens the story at `open`.

## Developing a story

Developing is a client flow, not a domain operation. [dsh-client-ui-user-story](../../packages/client/ui-user-story) resolves a destination — a local [workspace](workspace.md), or a GitHub repository provisioned through [`ctx.github`](github.md) — connects that workspace's blank session, reveals it, and submits the story as the opening prompt. The domain records nothing about that run: a developed story is indistinguishable in the store from one never developed.

## Web surface

The browser half contributes a sidebar footer action with a live count and a full-screen page (`shell.overlay`) for creating stories and starting the Develop flow. `@deepseek-ai/dsh-api-remotes` mounts the generated `userStories` contribution, so the plugin calls `ctx.remote.userStories` and never touches the transport. One controller backs both surfaces, so a story created on the page appears in the footer badge without a second read.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxuserstories--userstoryservice"></a>

### `ctx.userStories` — `UserStoryService`

User-story service (`ctx.userStories`): one durable, root-scoped store shared across every session. It never touches a Session or Agent — the store is global, so the Remote surface is session-less.

```ts cordis-catalog
/**
 * Read the whole shared story list.
 * @returns every recorded story, in creation order.
 */
@Remote('list') list(): Promise<UserStoryListResult>

/**
 * Create one user story in the shared store.
 * @param request - validated story fields; priority and status are optional
 *   and default to `medium` / `open`.
 * @returns the durable story identity.
 */
@Remote('create') async create(request: CreateUserStoryRequest): Promise<CreateUserStoryResult>
```

Source: [`packages/user-story/user-story/src/index.ts:108`](../../packages/user-story/user-story/src/index.ts)
<!-- END GENERATED cordis-surface -->
