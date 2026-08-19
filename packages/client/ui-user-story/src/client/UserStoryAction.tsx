/**
 * UserStoryAction: the user-story surface's sidebar trigger. A row (wide) or
 * rail icon (collapsed) carries a live count badge and opens the full-screen
 * module page through the shared page store. The page itself renders in
 * `shell.overlay` (see UserStoryPage.tsx). The story list arrives through the
 * inject `hooks` compartment's bound `useStories` selector hook — the store is
 * root-scoped (shared across every session), so this surface owns no session
 * binding and no projection.
 */

import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { IconListPenOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  CreateUserStoryRequest,
  UserStory,
} from '@deepseek-ai/dsh-user-story/client'
import type { GithubConnectionStatus, GithubRepo } from '@deepseek-ai/dsh-github/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { DevelopDestination, UserStoryInjected, UserStoryView } from './slots.ts'
import type { createUserStoryPageStore } from './page-store.ts'
import type { UserStoryKey } from './locales.ts'
import css from './UserStoryAction.module.css'

/** Selector hook over the published story view (the bound `stories` source). */
type UseStories = SnapshotSelectorHook<UserStoryView>

/** The shared page-store handle type. */
type PageStore = ReturnType<typeof createUserStoryPageStore>

type UserStoryActionProps =
  PropsRuntime<'sidebar.footer.action'>
  & PropsStore<PageStore>
  & InjectFace<UserStoryInjected>
  & PropsLocale<'userStory'>

const PRIORITIES = ['low', 'medium', 'high'] as const
const STATUSES = ['open', 'in_progress', 'done'] as const

const PRIORITY_KEYS = {
  low: 'priority.low',
  medium: 'priority.medium',
  high: 'priority.high',
} as const satisfies Record<UserStory['priority'], UserStoryKey>

const STATUS_KEYS = {
  open: 'status.open',
  in_progress: 'status.in_progress',
  done: 'status.done',
} as const satisfies Record<UserStory['status'], UserStoryKey>

/**
 * The registered footer-action entry: the trigger that opens the module page.
 * @param props - composed slot props (owner share + page store + injected face + locale).
 * @returns the trigger element.
 */
export function UserStoryAction({ wide, useStore, actions, useStories, t }: UserStoryActionProps) {
  const open = useStore(s => s.open)
  const count = useStories(view => view.stories.length)
  const status = useStories(view => view.status)

  return (
    <button
      type="button"
      className={clsx(css.trigger, !wide && css.rail)}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t('trigger.aria')}
      onClick={() => { actions.open() }}
    >
      <IconListPenOutline16 size={wide ? 16 : 18} />
      {wide && <span className={css.triggerLabel}>{t('trigger.label')}</span>}
      {wide && status === 'ready' && <span className={css.badge}>{count}</span>}
    </button>
  )
}

export interface UserStoryPageProps {
  onCreate: UserStoryInjected['onCreate']
  onLoad: UserStoryInjected['onLoad']
  onDevelop: UserStoryInjected['onDevelop']
  onGithubStatus: UserStoryInjected['onGithubStatus']
  onGithubRepos: UserStoryInjected['onGithubRepos']
  useStories: UseStories
  t: PropsLocale<'userStory'>['t']
}

/**
 * The page body: header copy plus the Add form above the recorded story list,
 * with a develop-destination picker (local workspace or a GitHub repository).
 * Rendered full-screen by UserStoryPage (UserStoryPage.tsx); it seeds the
 * shared list on mount.
 */
export function UserStoryPageBody({ onCreate, onLoad, onDevelop, onGithubStatus, onGithubRepos, useStories, t }: UserStoryPageProps) {
  // Seed the shared list on mount; a cold view shows the loading copy until
  // the read lands. onLoad is idempotent and collapses concurrent callers.
  useEffect(() => { onLoad() }, [onLoad])
  const view = useStories(v => v)
  const [destination, setDestination] = useState<DevelopDestination>({ kind: 'local' })
  return (
    <div className={css.pageBody}>
      <AddStoryForm onCreate={onCreate} t={t} />
      <DestinationPicker
        destination={destination}
        onChange={setDestination}
        onGithubStatus={onGithubStatus}
        onGithubRepos={onGithubRepos}
        t={t}
      />
      {view.status === 'loading' && <div className={css.notice}>{t('panel.loading')}</div>}
      {view.status === 'error' && <div className={css.error} role="alert">{t('panel.error', { message: view.error ?? '' })}</div>}
      <StoryList view={view} destination={destination} onDevelop={onDevelop} t={t} />
    </div>
  )
}

/**
 * The develop-destination picker: where the next Develop action runs — the
 * current/recent local workspace, or a connected GitHub repository
 * (provisioned as a working copy on demand). GitHub facts load from the
 * Remote once the GitHub option is chosen.
 */
function DestinationPicker({ destination, onChange, onGithubStatus, onGithubRepos, t }: {
  destination: DevelopDestination
  onChange: (destination: DevelopDestination) => void
  onGithubStatus: UserStoryInjected['onGithubStatus']
  onGithubRepos: UserStoryInjected['onGithubRepos']
  t: PropsLocale<'userStory'>['t']
}) {
  const [githubConnection, setGithubConnection] = useState<GithubConnectionStatus>({ connected: false, configured: true })
  const [githubRepos, setGithubRepos] = useState<readonly GithubRepo[]>([])
  const [githubError, setGithubError] = useState<string | null>(null)
  const [githubLoading, setGithubLoading] = useState(false)

  useEffect(() => {
    if (destination.kind !== 'github') return
    let cancelled = false
    setGithubLoading(true)
    void Promise.all([onGithubStatus(), onGithubRepos()]).then(([status, repos]) => {
      if (cancelled) return
      setGithubLoading(false)
      if (!status.ok) {
        setGithubError(status.error.message)
        return
      }
      setGithubConnection(status.value)
      if (!repos.ok) {
        setGithubError(repos.error.message)
        return
      }
      setGithubRepos(repos.value.repos)
    })
    return () => { cancelled = true }
  }, [destination.kind, onGithubStatus, onGithubRepos])

  return (
    <div className={css.destination} role="group" aria-label={t('destination.label')}>
      <button
        type="button"
        className={clsx(css.destinationButton, destination.kind === 'local' && css.destinationActive)}
        aria-pressed={destination.kind === 'local'}
        onClick={() => { onChange({ kind: 'local' }) }}
      >
        {t('destination.local')}
      </button>
      <button
        type="button"
        className={clsx(css.destinationButton, destination.kind === 'github' && css.destinationActive)}
        aria-pressed={destination.kind === 'github'}
        onClick={() => { onChange({ kind: 'github', fullName: '' }) }}
      >
        {t('destination.github')}
      </button>
      {destination.kind === 'github' && (
        <GithubDestination
          connection={githubConnection}
          repos={githubRepos}
          loading={githubLoading}
          error={githubError}
          onPick={(fullName) => { onChange({ kind: 'github', fullName }) }}
          t={t}
        />
      )}
    </div>
  )
}

/** The GitHub repo chooser shown when the GitHub destination is selected. */
function GithubDestination({ connection, repos, loading, error, onPick, t }: {
  connection: GithubConnectionStatus
  repos: readonly GithubRepo[]
  loading: boolean
  error: string | null
  onPick: (fullName: string) => void
  t: PropsLocale<'userStory'>['t']
}) {
  if (error !== null) {
    return <span className={css.error} role="alert">{error}</span>
  }
  if (loading) return <span className={css.notice}>{t('destination.loading')}</span>
  if (!connection.connected) {
    return <span className={css.notice}>{t('destination.github.disconnected')}</span>
  }
  return (
    <div className={css.destinationGithub}>
      {repos.length === 0 ? (
        <span className={css.notice}>{t('destination.github.empty')}</span>
      ) : (
        <select
          className={css.select}
          aria-label={t('destination.github.pick')}
          defaultValue=""
          onChange={(e) => { if (e.target.value !== '') onPick(e.target.value) }}
        >
          <option value="" disabled>{t('destination.github.pick')}</option>
          {repos.map(repo => (
            <option key={repo.fullName} value={repo.fullName}>{repo.fullName}</option>
          ))}
        </select>
      )}
    </div>
  )
}

/** The "Add user story" form; clears and stays open after each save. */
function AddStoryForm({ onCreate, t }: { onCreate: UserStoryInjected['onCreate']; t: PropsLocale<'userStory'>['t'] }) {
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('')
  const [priority, setPriority] = useState<UserStory['priority']>('medium')
  const [status, setStatus] = useState<UserStory['status']>('open')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = useCallback(async () => {
    const trimmed = title.trim()
    if (trimmed === '') {
      setError(t('error.emptyTitle'))
      return
    }
    const request: CreateUserStoryRequest = {
      title: trimmed,
      priority,
      status,
      ...description.trim() === '' ? {} : { description: description.trim() },
      ...acceptanceCriteria.trim() === '' ? {} : { acceptanceCriteria: acceptanceCriteria.trim() },
    }
    setPending(true)
    setError(null)
    const result = await onCreate(request)
    setPending(false)
    if (!result.ok) {
      setError(t('error.failed', { message: result.error.message }))
      return
    }
    setTitle('')
    setDescription('')
    setAcceptanceCriteria('')
    setPriority('medium')
    setStatus('open')
  }, [title, description, acceptanceCriteria, priority, status, onCreate, t])

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setAdding(false)
  }, [])

  if (!adding) {
    return (
      <button type="button" className={css.addButton} onClick={() => { setAdding(true) }} aria-label={t('add.aria')}>
        {t('add.button')}
      </button>
    )
  }

  return (
    <form
      className={css.form}
      onSubmit={(e) => { e.preventDefault(); void handleSubmit() }}
      onKeyDown={handleKeyDown}
    >
      <label className={css.field}>
        <span className={css.label}>{t('form.title')}</span>
        <input
          type="text"
          className={css.input}
          value={title}
          onChange={(e) =>{  setTitle(e.target.value) }}
          aria-label={t('form.title.aria')}
          autoFocus
        />
      </label>

      <label className={css.field}>
        <span className={css.label}>{t('form.description')}</span>
        <textarea
          className={css.textarea}
          value={description}
          onChange={(e) =>{  setDescription(e.target.value) }}
          aria-label={t('form.description.aria')}
        />
      </label>

      <label className={css.field}>
        <span className={css.label}>{t('form.acceptance')}</span>
        <textarea
          className={css.textarea}
          value={acceptanceCriteria}
          onChange={(e) =>{  setAcceptanceCriteria(e.target.value) }}
          aria-label={t('form.acceptance.aria')}
        />
      </label>

      <div className={css.row}>
        <label className={css.field}>
          <span className={css.label}>{t('form.priority')}</span>
          <select
            className={css.select}
            value={priority}
            onChange={(e) =>{  setPriority(e.target.value as UserStory['priority']) }}
            aria-label={t('form.priority.aria')}
          >
            {PRIORITIES.map(p => (
              <option key={p} value={p}>{t(PRIORITY_KEYS[p])}</option>
            ))}
          </select>
        </label>

        <label className={css.field}>
          <span className={css.label}>{t('form.status')}</span>
          <select
            className={css.select}
            value={status}
            onChange={(e) =>{  setStatus(e.target.value as UserStory['status']) }}
            aria-label={t('form.status.aria')}
          >
            {STATUSES.map(s => (
              <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>
            ))}
          </select>
        </label>
      </div>

      {error !== null && <span className={css.error} role="alert">{error}</span>}

      <div className={css.actions}>
        <button type="submit" className={css.submit} disabled={pending} aria-label={t('form.submit')}>
          {t('form.submit')}
        </button>
        <button type="button" className={css.cancel} disabled={pending} onClick={() => { setAdding(false) }}>
          {t('form.cancel')}
        </button>
      </div>
    </form>
  )
}

/** Read-only list of recorded stories, newest last. */
function StoryList({ view, destination, onDevelop, t }: {
  view: UserStoryView
  destination: DevelopDestination
  onDevelop: UserStoryInjected['onDevelop']
  t: PropsLocale<'userStory'>['t']
}) {
  if (view.status === 'ready' && view.stories.length === 0) {
    return <div className={css.notice}>{t('panel.empty')}</div>
  }
  if (view.stories.length === 0) return null
  return (
    <ul className={css.list}>
      {view.stories.map(story => (
        <StoryCard key={story.id} story={story} destination={destination} onDevelop={onDevelop} t={t} />
      ))}
    </ul>
  )
}

/** One recorded story card, with the Develop action that spins a fresh conversation. */
function StoryCard({ story, destination, onDevelop, t }: {
  story: UserStory
  destination: DevelopDestination
  onDevelop: UserStoryInjected['onDevelop']
  t: PropsLocale<'userStory'>['t']
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleDevelop = useCallback(async () => {
    setPending(true)
    setError(null)
    const result = await onDevelop(story, destination)
    setPending(false)
    // On success the page closes and the chat shows the fresh conversation, so
    // only the failure branch needs a visible state here.
    if (!result.ok) {
      setError(t('develop.failed', { message: result.error.message }))
    }
  }, [onDevelop, story, destination, t])

  return (
    <li className={css.card} data-story-id={story.id}>
      <div className={css.cardHeader}>
        <span className={css.cardTitle}>{story.title}</span>
        <span className={css.cardBadge} data-priority={story.priority}>{t(PRIORITY_KEYS[story.priority])}</span>
        <span className={css.cardBadge} data-status={story.status}>{t(STATUS_KEYS[story.status])}</span>
        <button
          type="button"
          className={css.developButton}
          disabled={pending}
          aria-label={t('develop.aria', { title: story.title })}
          onClick={() => { void handleDevelop() }}
        >
          {pending ? t('develop.pending') : t('develop.button')}
        </button>
      </div>
      {story.description !== undefined && <p className={css.cardText}>{story.description}</p>}
      {story.acceptanceCriteria !== undefined && (
        <p className={css.cardText}>
          <span className={css.cardLabel}>{t('form.acceptance')}: </span>
          {story.acceptanceCriteria}
        </p>
      )}
      {error !== null && <p className={css.error} role="alert">{error}</p>}
    </li>
  )
}
