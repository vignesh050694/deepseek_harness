// @vitest-environment jsdom
/**
 * ExplorerView behavior over the standard kit an outlet bakes: the view
 * resolves its Workspace from the session-list and workspace-list stores (not
 * from the conversation snapshot, which carries no `cwd`), lists the root on
 * mount, expands a directory into nested rows below its parent, and previews
 * a selected file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import type {
  SessionId, SessionListState, SessionSummary,
  WorkspaceExplorerEntry, WorkspaceId, WorkspaceListState, WorkspaceView,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { en, type ExplorerKey } from '../src/client/locales.ts'
import { ExplorerView, type ExplorerChangeset, type ExplorerViewInjected } from '../src/client/ExplorerView.tsx'

const SID = 's1' as SessionId
const WID = 'w1' as WorkspaceId
const CWD = '/repo'

afterEach(cleanup)

/** Root and `src/` listings of the fixture tree. */
const LISTINGS: Record<string, readonly WorkspaceExplorerEntry[]> = {
  '': [
    { name: 'src', path: 'src', kind: 'directory', hidden: false },
    { name: 'README.md', path: 'README.md', kind: 'file', hidden: false },
  ],
  src: [{ name: 'index.ts', path: 'src/index.ts', kind: 'file', hidden: false }],
}

function workspaceStore(workspace: WorkspaceView | undefined) {
  return bindSnapshotSelector(createSnapshotStore<WorkspaceListState>({
    items: workspace === undefined ? [] : [workspace],
    archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
    baselinesReady: true, recentWorkspaceId: undefined,
  }))
}

function sessionStore(summary: Partial<SessionSummary>) {
  const row: SessionSummary = {
    id: SID, displayTitle: 'session', running: false, blank: false, updatedAt: 0, ...summary,
  }
  return bindSnapshotSelector(createSnapshotStore<SessionListState>({
    ids: [SID], byId: { [SID]: row }, current: SID, phase: 'ready',
    subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined,
  }))
}

function workspaceView(overrides: Partial<WorkspaceView> = {}): WorkspaceView {
  return {
    workspaceId: WID, path: CWD, title: 'repo',
    source: { kind: 'local' }, executionTarget: { kind: 'local' },
    sessionIds: [SID], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

/** Standalone props: the session-scope standard kit plus the injected face. */
function props(opts: {
  workspace?: WorkspaceView | undefined
  summary?: Partial<SessionSummary>
  listEntries?: ExplorerViewInjected['listEntries']
  readFile?: ExplorerViewInjected['readFile']
  readChangeset?: ExplorerViewInjected['readChangeset']
} = {}) {
  const listEntries: ExplorerViewInjected['listEntries'] = opts.listEntries
    ?? (async (_workspaceId, path) => ({ entries: LISTINGS[path ?? ''] ?? [], truncated: false }))
  const readFile: ExplorerViewInjected['readFile'] = opts.readFile
    ?? (async () => ({ content: '# Title', encoding: 'utf8', mediaType: 'text/markdown', size: 7, truncated: false }))
  return {
    sessionId: SID,
    useSession: (() => undefined) as never,
    useSessions: sessionStore(opts.summary ?? { cwd: CWD }),
    useWorkspaces: workspaceStore('workspace' in opts ? opts.workspace : workspaceView()),
    useProjection: (() => undefined) as never,
    listEntries, readFile,
    readChangeset: opts.readChangeset ?? (async () => ({ ok: false as const, message: 'no changeset face' })),
    t: (key: ExplorerKey, params?: Record<string, string | number>) =>
      (en[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? '')),
  } as unknown as ConvViewProps & { t: (key: ExplorerKey) => string } & ExplorerViewInjected
}

/** Render and flush the mount-time root listing promise. */
async function mount(viewProps: ReturnType<typeof props>) {
  render(<ExplorerView {...viewProps} />)
  await act(async () => { await Promise.resolve() })
}

/** One `edit` result: a three-line-context hunk that replaces the middle line. */
const HUNK = {
  oldText: 'const a = 1\nconst b = 2\nconst c = 3\n',
  newText: 'const a = 1\nconst b = 20\nconst c = 3\n',
}

/** Changeset with one message that edited a file and created another. */
function changeset(): ExplorerChangeset {
  return {
    sessionId: SID,
    changesByMessage: [{
      messageId: 'msg-1',
      operations: [
        {
          filePath: 'src/index.ts', operationType: 'modified', timestamp: 1, tool: 'edit',
          triggerMessageId: 'msg-1', sessionId: SID, hunks: [HUNK], truncated: false,
        },
        {
          filePath: 'src/added.ts', operationType: 'created', timestamp: 2, tool: 'write',
          triggerMessageId: 'msg-1', sessionId: SID, hunks: [], truncated: false,
        },
      ],
    }],
    unattributed: [{
      filePath: 'README.md', operationType: 'deleted', timestamp: 3, tool: null,
      triggerMessageId: null, sessionId: SID, hunks: [], truncated: false,
    }],
    summary: { filesChanged: 3, operations: 3, functionsAdded: 0, functionsModified: 0 },
  }
}

/** Mount, then switch "Show Changes" on and flush the changeset read. */
async function mountWithChanges(viewProps: ReturnType<typeof props>) {
  await mount(viewProps)
  await act(async () => {
    fireEvent.click(screen.getByLabelText(en['explorer.changes.toggle']))
    await Promise.resolve()
  })
}

describe('ExplorerView', () => {
  it('lists the workspace root on mount', async () => {
    await mount(props())
    expect(screen.getByText('src')).toBeTruthy()
    expect(screen.getByText('README.md')).toBeTruthy()
    expect(screen.queryByText(en['explorer.empty'])).toBeNull()
  })

  it('resolves the workspace from accounted membership when the session carries no cwd', async () => {
    const listEntries = vi.fn(async () => ({ entries: LISTINGS[''] ?? [], truncated: false }))
    await mount(props({ summary: {}, listEntries }))
    expect(listEntries).toHaveBeenCalledWith(WID, undefined, expect.anything())
    expect(screen.getByText('src')).toBeTruthy()
  })

  it('resolves an unaccounted session by its cwd', async () => {
    await mount(props({ workspace: workspaceView({ sessionIds: [] }) }))
    expect(screen.getByText('README.md')).toBeTruthy()
  })

  it('shows the empty state only when the workspace lists nothing', async () => {
    await mount(props({ listEntries: async () => ({ entries: [], truncated: false }) }))
    expect(screen.getAllByText(en['explorer.empty']).length).toBeGreaterThan(0)
  })

  it('expands a directory into nested rows and collapses it again', async () => {
    await mount(props())
    expect(screen.queryByText('index.ts')).toBeNull()

    await act(async () => { fireEvent.click(screen.getByText('src')) })
    expect(screen.getByText('index.ts')).toBeTruthy()

    await act(async () => { fireEvent.click(screen.getByText('src')) })
    expect(screen.queryByText('index.ts')).toBeNull()
  })

  it('loads each directory level once across collapse and re-expand', async () => {
    const listEntries = vi.fn(async (_w: WorkspaceId, path?: string) => ({ entries: LISTINGS[path ?? ''] ?? [], truncated: false }))
    await mount(props({ listEntries }))
    for (const _ of [0, 1, 2]) {
      await act(async () => { fireEvent.click(screen.getByText('src')) })
    }
    expect(listEntries.mock.calls.filter(call => call[1] === 'src')).toHaveLength(1)
  })

  it('surfaces a failed listing as the level error', async () => {
    await mount(props({ listEntries: async () => { throw new Error('workspace-not-found') } }))
    expect(screen.getByText('workspace-not-found')).toBeTruthy()
  })

  it('previews a selected file', async () => {
    await mount(props())
    await act(async () => { fireEvent.click(screen.getByText('README.md')) })
    expect(screen.getByText(en['explorer.preview.readOnly'])).toBeTruthy()
    expect(screen.getByText('Title')).toBeTruthy()
  })

  it('renders the empty state while no workspace resolves', async () => {
    await mount(props({ workspace: undefined, summary: {} }))
    expect(screen.getByText(en['explorer.empty'])).toBeTruthy()
  })
})

describe('ExplorerView change review', () => {
  it('renders each hunk as unified-diff rows, with context lines kept once', async () => {
    await mountWithChanges(props({ readChangeset: async () => ({ ok: true, changeset: changeset() }) }))

    expect(screen.getByText('index.ts')).toBeTruthy()
    // The shared context lines are peeled off both sides, so only the changed
    // line renders as a removal plus an addition.
    expect(screen.getAllByText('const a = 1')).toHaveLength(1)
    expect(screen.getAllByText('const c = 3')).toHaveLength(1)
    expect(screen.getByText('const b = 2')).toBeTruthy()
    expect(screen.getByText('const b = 20')).toBeTruthy()
    // The one changed line is totalled on the file row, its message section, and the review header.
    expect(screen.getAllByText('+1')).toHaveLength(3)
    expect(screen.getAllByText('\u22121')).toHaveLength(3)
  })

  it('sections the review by the message that triggered each change', async () => {
    await mountWithChanges(props({ readChangeset: async () => ({ ok: true, changeset: changeset() }) }))

    expect(screen.getByText('Message #1')).toBeTruthy()
    expect(screen.getByText(en['explorer.changes.summary.unattributed'])).toBeTruthy()
    expect(screen.getByText(en['explorer.changes.review.unattributedNote'])).toBeTruthy()
  })

  it('reports a failed changeset read instead of an empty review', async () => {
    await mountWithChanges(props({
      readChangeset: async () => ({ ok: false, message: 'session-not-found: s1' }),
    }))
    expect(screen.getByText(/session-not-found: s1/)).toBeTruthy()
  })

  it('narrows the review to one message and restores every change', async () => {
    await mountWithChanges(props({ readChangeset: async () => ({ ok: true, changeset: changeset() }) }))

    await act(async () => { fireEvent.click(screen.getByText(en['explorer.changes.review.onlyThis'])) })
    expect(screen.getByText('Showing changes triggered by Message #1')).toBeTruthy()
    expect(screen.queryByText(en['explorer.changes.review.unattributedNote'])).toBeNull()

    await act(async () => { fireEvent.click(screen.getByText(en['explorer.changes.filter.showAll'])) })
    expect(screen.getByText(en['explorer.changes.review.unattributedNote'])).toBeTruthy()
  })

  it('drops the changeset when the toggle goes back off', async () => {
    const readChangeset = vi.fn(async () => ({ ok: true as const, changeset: changeset() }))
    await mountWithChanges(props({ readChangeset }))
    expect(screen.getByText('Message #1')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByLabelText(en['explorer.changes.toggle']))
      await Promise.resolve()
    })
    expect(screen.queryByText('Message #1')).toBeNull()
    expect(readChangeset).toHaveBeenCalledTimes(1)
  })
})
