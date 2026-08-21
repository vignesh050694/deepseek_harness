// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type {
  SessionListState, WorkspaceId, WorkspaceListState, WorkspaceView,
} from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type {
  DirectoryFlowOwnerProps, ExecutionTargetFlowOwnerProps, RepoFlowOwnerProps, WorkspacePickerProps,
} from '../src/client/contract/slots.ts'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import { WorkspacePicker } from '../src/client/WorkspacePicker.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

// The seat's key domain is workspace ∪ common; the stub mirrors the real
// lookup chain (namespace, then common vocabulary, then the key).
const t: WorkspacePickerProps['t'] = makeTranslate(en, commonEn)

const wid = (id: string) => id as WorkspaceId
function workspace(id: string, title = id): WorkspaceView {
  return {
    workspaceId: wid(id), path: `/projects/${id}`, title, source: { kind: 'local' },
    executionTarget: { kind: 'local' }, sessionIds: [],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }
}
function hook<T>(snapshot: T) {
  return function select<S>(selector: (state: T) => S): S { return selector(snapshot) }
}
const sessions: SessionListState = {
  ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined,
}
const workspaceState = (items: readonly WorkspaceView[]): WorkspaceListState => ({
  items, archivedSessionIds: [], state: 'idle', phase: 'ready', error: null, baselinesReady: true,
  recentWorkspaceId: items[0]?.workspaceId,
})
function anchor(): { current: HTMLElement } {
  const element = document.createElement('button')
  element.getBoundingClientRect = () => ({
    top: 10, left: 20, width: 30, height: 40, right: 50, bottom: 50,
    x: 20, y: 10, toJSON: () => ({}),
  })
  return { current: element }
}

/**
 * Probe occupant of the directory-flow hole: records the latest owner
 * conversation so tests drive onPicked/onCancel/onError like a composed flow
 * package would, and renders a marker element while the flow is open.
 */
function flowProbe() {
  const probe: {
    owner: DirectoryFlowOwnerProps | undefined
    repo: RepoFlowOwnerProps | undefined
    target: ExecutionTargetFlowOwnerProps | undefined
  } = { owner: undefined, repo: undefined, target: undefined }
  const renderSlot = ((
    name: string,
    owner: DirectoryFlowOwnerProps | RepoFlowOwnerProps | ExecutionTargetFlowOwnerProps,
  ) => {
    if (name.endsWith('githubFlow')) {
      probe.repo = owner as RepoFlowOwnerProps
      return owner.open ? <div data-testid="github-flow" data-busy={owner.busy} /> : null
    }
    if (name.endsWith('executionTarget')) {
      probe.target = owner as ExecutionTargetFlowOwnerProps
      return owner.open ? <div data-testid="execution-target-flow" data-busy={owner.busy} /> : null
    }
    probe.owner = owner as DirectoryFlowOwnerProps
    return owner.open ? <div data-testid="directory-flow" data-busy={owner.busy} /> : null
  }) as never
  return { probe, renderSlot }
}

/** One manual occupancy source bound like the renderer would: flip() drives the hook like a real registration change. */
function oneSource(initial: boolean) {
  let occupied = initial
  const listeners = new Set<() => void>()
  return {
    hook: bindSnapshotSelector({
      getSnapshot: () => occupied,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }),
    flip: (next: boolean) => {
      occupied = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/**
 * Per-surface occupancy of every flow hole. A composition without the GitHub
 * package and without remote execution is the default, so the add action keeps
 * raising the one composed flow directly and adopts what it hands back;
 * `flipGithub(true)` composes the second source and `flipTarget(true)` the
 * execution-target step.
 */
function occupancySource(initial = true, github = false, executionTarget = false) {
  const directory = oneSource(initial)
  const repo = oneSource(github)
  const target = oneSource(executionTarget)
  return {
    useDirectoryFlow: directory.hook,
    useGithubFlow: repo.hook,
    useExecutionTargetFlow: target.hook,
    flip: directory.flip,
    flipGithub: repo.flip,
    flipTarget: target.flip,
  }
}

/** Every occupancy hook of a fresh source, for the inline renders that never flip them. */
function occupancyProps() {
  const source = occupancySource()
  return {
    useDirectoryFlow: source.useDirectoryFlow,
    useGithubFlow: source.useGithubFlow,
    useExecutionTargetFlow: source.useExecutionTargetFlow,
  }
}

function mount(
  items: readonly WorkspaceView[] = [workspace('alpha', 'Alpha')],
  createWorkspace = vi.fn(),
  occupancy = occupancySource(),
) {
  const onPick = vi.fn()
  const onClose = vi.fn()
  const anchorRef = anchor()
  const { probe, renderSlot } = flowProbe()
  const renderPicker = (nextItems: readonly WorkspaceView[]) => (
    <WorkspacePicker
      open
      anchorRef={anchorRef}
      useSessions={hook(sessions)}
      useWorkspaces={hook(workspaceState(nextItems))}
      onPick={onPick}
      onClose={onClose}
      createWorkspace={createWorkspace}
      useDirectoryFlow={occupancy.useDirectoryFlow}
      useGithubFlow={occupancy.useGithubFlow}
      useExecutionTargetFlow={occupancy.useExecutionTargetFlow}
      renderSlot={renderSlot}
      t={t}
    />
  )
  const view = render(
    renderPicker(items),
  )
  return {
    view, onPick, onClose, createWorkspace, probe, occupancy,
    rerenderItems: (nextItems: readonly WorkspaceView[]) => { view.rerender(renderPicker(nextItems)) },
  }
}

function chooseAdd(): void {
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add workspace…' }))
}

describe('WorkspacePicker source choice', () => {
  it('asks which source to add from when both are composed, then raises the chosen one', () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(true, true))
    chooseAdd()

    // Two composed sources are a choice to make, so neither flow opens yet.
    const dialog = screen.getByRole('dialog', { name: 'Setup Workspace Source' })
    expect(dialog).toBeTruthy()
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    expect(screen.queryByTestId('github-flow')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /本地/ }))
    expect(screen.getByTestId('directory-flow')).toBeTruthy()
    act(() => { b.probe.owner!.onCancel() })

    chooseAdd()
    fireEvent.click(screen.getByRole('button', { name: /GitHub/ }))
    expect(screen.getByTestId('github-flow')).toBeTruthy()
    expect(screen.queryByTestId('directory-flow')).toBeNull()
  })

  it('raises the one composed source directly, with no choice to make', () => {
    // GitHub alone: the add action is the GitHub flow, exactly as it is the
    // directory flow when that is the only occupant.
    mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(false, true))
    chooseAdd()
    expect(screen.queryByRole('dialog', { name: 'Setup Workspace Source' })).toBeNull()
    expect(screen.getByTestId('github-flow')).toBeTruthy()
  })

  it('adopts a provisioned working copy with the origin to record for it', async () => {
    const created = { ...workspace('cloned'), path: '/repos/octocat/hello', title: 'hello' }
    const createWorkspace = vi.fn(async () => created)
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace, occupancySource(false, true))
    chooseAdd()
    await act(async () => {
      b.probe.repo!.onProvisioned({
        path: '/repos/octocat/hello',
        fullName: 'octocat/hello',
        remoteUrl: 'https://github.com/octocat/hello.git',
        defaultBranch: 'main',
      })
    })

    expect(createWorkspace).toHaveBeenCalledWith({
      path: '/repos/octocat/hello',
      source: {
        kind: 'github',
        fullName: 'octocat/hello',
        remoteUrl: 'https://github.com/octocat/hello.git',
        defaultBranch: 'main',
      },
    })
    await waitFor(() => { expect(b.onPick).toHaveBeenCalledWith(created.workspaceId) })
    expect(screen.queryByTestId('github-flow')).toBeNull()
  })

  it('retries the source that failed, not the other one', async () => {
    const b = mount(
      [workspace('alpha', 'Alpha')],
      vi.fn(async () => { throw new Error('workspace path is not a directory') }),
      occupancySource(true, true),
    )
    chooseAdd()
    fireEvent.click(screen.getByRole('button', { name: /GitHub/ }))
    await act(async () => {
      b.probe.repo!.onProvisioned({
        path: '/repos/octocat/hello',
        fullName: 'octocat/hello',
        remoteUrl: 'https://github.com/octocat/hello.git',
        defaultBranch: 'main',
      })
    })
    await waitFor(() => { expect(screen.getByRole('dialog', { name: 'Couldn’t open folder' })).toBeTruthy() })

    fireEvent.click(screen.getByRole('button', { name: 'Choose again' }))
    // The GitHub arm failed, so choosing again returns there rather than to a
    // directory chooser the operator never used.
    expect(screen.getByTestId('github-flow')).toBeTruthy()
    expect(screen.queryByTestId('directory-flow')).toBeNull()
  })

  it('reports a repository interaction that failed before any working copy existed', () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(false, true))
    chooseAdd()
    act(() => { b.probe.repo!.onError('GitHub is not connected') })
    expect(screen.getByRole('alert').textContent).toBe('GitHub is not connected')
    expect(screen.queryByTestId('github-flow')).toBeNull()
  })

  it('withdraws a request whose occupant unloaded, and closes a choice with nothing left in it', () => {
    const occupancy = occupancySource(true, true)
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(), occupancy)
    chooseAdd()
    fireEvent.click(screen.getByRole('button', { name: /GitHub/ }))
    expect(b.probe.repo!.open).toBe(true)
    act(() => { occupancy.flipGithub(false) })
    // Nobody is left to answer or cancel the request.
    expect(b.probe.repo!.open).toBe(false)

    act(() => { occupancy.flipGithub(true) })
    chooseAdd()
    expect(screen.getByRole('dialog', { name: 'Setup Workspace Source' })).toBeTruthy()
    // One source lost: the choice narrows to what remains.
    act(() => { occupancy.flip(false) })
    expect(screen.queryByRole('button', { name: /本地/ })).toBeNull()
    expect(screen.getByRole('button', { name: /GitHub/ })).toBeTruthy()
    // Both lost: there is no longer a choice to render at all.
    act(() => { occupancy.flipGithub(false) })
    expect(screen.queryByRole('dialog', { name: 'Setup Workspace Source' })).toBeNull()
  })

  it('closes the source choice on cancel without touching either flow', () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(true, true))
    chooseAdd()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Setup Workspace Source' })).toBeNull()
    expect(b.probe.owner!.open).toBe(false)
    expect(b.probe.repo!.open).toBe(false)
    expect(b.createWorkspace).not.toHaveBeenCalled()
  })
})

describe('WorkspacePicker', () => {
  it('lists same-title Workspaces separately and forwards the selected id', () => {
    const b = mount([workspace('alpha', 'Shared'), workspace('beta', 'Shared')])
    const entries = screen.getAllByRole('menuitem', { name: 'Shared' })
    expect(entries).toHaveLength(2)
    fireEvent.click(entries[1]!)
    expect(b.onPick).toHaveBeenCalledWith(wid('beta'))
  })

  it('opens the composed directory flow, adopts its picked path, and selects the returned Workspace', async () => {
    const created = { ...workspace('adopted'), path: '/tmp/project', title: 'project' }
    const createWorkspace = vi.fn(async () => created)
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace)
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    chooseAdd()
    expect(b.onClose).toHaveBeenCalled()
    expect(screen.getByTestId('directory-flow')).toBeTruthy()
    await act(async () => { b.probe.owner!.onPicked('/tmp/project') })
    expect(createWorkspace).toHaveBeenCalledWith({ path: '/tmp/project' })
    await waitFor(() => { expect(b.onPick).toHaveBeenCalledWith(created.workspaceId) })
    // Successful adoption withdraws the flow request.
    expect(screen.queryByTestId('directory-flow')).toBeNull()
  })

  it('raises the flow straight from the anchor gesture when adding is the only entry', () => {
    // Nothing to list and one action left: a one-row menu would offer no
    // choice, so the owner's open request lands in the flow itself.
    const b = mount([])
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Add workspace…' })).toBeNull()
    expect(b.onClose).toHaveBeenCalled()
    expect(screen.getByTestId('directory-flow')).toBeTruthy()
  })

  it('treats flow cancellation as a silent no-op', () => {
    const b = mount([workspace('alpha', 'Alpha')])
    chooseAdd()
    act(() => { b.probe.owner!.onCancel() })
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    expect(b.createWorkspace).not.toHaveBeenCalled()
    expect(b.onPick).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports a non-Error adoption failure in the folder-error surface', async () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(async () => { throw 'permission denied' }))
    chooseAdd()
    await act(async () => { b.probe.owner!.onPicked('/one/project') })
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Couldn’t open folder' })).toBeTruthy()
    })
    expect(screen.getByRole('alert').textContent).toBe('permission denied')
    expect(b.probe.owner!.open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Choose again' }))
    expect(b.probe.owner!.open).toBe(true)
    expect(b.onPick).not.toHaveBeenCalled()
  })

  it('disables every menu action from flow open through adoption, and reports busy to the flow', async () => {
    let resolve!: (workspace: WorkspaceView) => void
    const pending = new Promise<WorkspaceView>((settle) => { resolve = settle })
    const created = workspace('adopted')
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(() => pending))
    chooseAdd()
    // The flow is open but nothing is picked yet: a chooser pending on the
    // host display must already block concurrent workspace actions.
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Alpha' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Add workspace…' }).disabled).toBe(true)
    act(() => { b.probe.owner!.onPicked('/tmp/project') })
    expect(b.probe.owner!.busy).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Alpha' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Add workspace…' }).disabled).toBe(true)
    await act(async () => { resolve(created); await pending })
    expect(b.probe.owner!.busy).toBe(false)
  })

  it('shows the flow-reported failure in the folder-error surface', () => {
    const b = mount([workspace('alpha', 'Alpha')])
    chooseAdd()
    act(() => { b.probe.owner!.onError('no chooser installed') })
    expect(screen.getByRole('alert').textContent).toBe('no chooser installed')
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    expect(b.createWorkspace).not.toHaveBeenCalled()
  })

  it('closes the folder-error surface when the user cancels', () => {
    const b = mount([workspace('alpha', 'Alpha')])
    chooseAdd()
    act(() => { b.probe.owner!.onError('no chooser installed') })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('waits to show its menu until an optional anchor is available', () => {
    const { renderSlot } = flowProbe()
    render(
      <WorkspacePicker
        open useSessions={hook(sessions)} useWorkspaces={hook(workspaceState([workspace('alpha', 'Alpha')]))}
        onPick={vi.fn()} onClose={vi.fn()} createWorkspace={vi.fn()}
        {...occupancyProps()} renderSlot={renderSlot} t={t}
      />,
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('keeps the menu up while the list baseline is still in flight', () => {
    const state: WorkspaceListState = {
      ...workspaceState([]), phase: 'pending', state: 'loading', baselinesReady: false,
    }
    const { renderSlot } = flowProbe()
    render(
      <WorkspacePicker
        open anchorRef={anchor()} useSessions={hook(sessions)} useWorkspaces={hook(state)}
        onPick={vi.fn()} onClose={vi.fn()} createWorkspace={vi.fn()}
        {...occupancyProps()} renderSlot={renderSlot} t={t}
      />,
    )
    // An empty list is not final yet: jumping into the directory flow here
    // would pre-empt the workspaces about to arrive.
    expect(screen.getByRole('status').textContent).toBe('Loading workspaces…')
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Add workspace…' })).toBeTruthy()
  })

  it('shows no popover at all when nothing is listed and nothing can be added', () => {
    // A composition mounting this package without any directory-picker: the
    // hero anchor has neither a Workspace to pick nor a way to add one, so it
    // must not claim a choice with an empty menu.
    const b = mount([], vi.fn(), occupancySource(false))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByTestId('directory-flow')).toBeNull()
    expect(b.createWorkspace).not.toHaveBeenCalled()
  })

  it('holds the anchor gesture while an adoption is still settling', async () => {
    // The auto-open path obeys the same busy rule as the disabled menu entry:
    // an occupant that re-registers mid-adoption must not raise a second flow.
    let resolve!: (workspace: WorkspaceView) => void
    const pending = new Promise<WorkspaceView>((settle) => { resolve = settle })
    const created = workspace('adopted')
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(() => pending))
    chooseAdd()
    act(() => { b.probe.owner!.onPicked('/tmp/project') })
    expect(b.probe.owner!.busy).toBe(true)
    // The list empties under the still-settling adoption (the workspace was
    // deleted elsewhere), which would otherwise make add the only entry.
    act(() => { b.rerenderItems([]) })
    expect(b.createWorkspace).toHaveBeenCalledTimes(1)
    await act(async () => { resolve(created); await pending })
    expect(b.probe.owner!.busy).toBe(false)
  })

  it('hides the add entry while the directory-flow hole is empty', () => {
    mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(false))
    expect(screen.getByRole('menuitem', { name: 'Alpha' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Add workspace…' })).toBeNull()
  })

  it('shows the add entry when a flow package activates after the first paint', () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(), occupancySource(false))
    expect(screen.queryByRole('menuitem', { name: 'Add workspace…' })).toBeNull()
    // Registration changes flow through the subscription, no re-render needed.
    act(() => { b.occupancy.flip(true) })
    expect(screen.getByRole('menuitem', { name: 'Add workspace…' })).toBeTruthy()
  })

  it('keeps Choose again inert while the flow occupant is gone, and snaps back a flow opened over an empty hole', async () => {
    const b = mount([workspace('alpha', 'Alpha')], vi.fn(async () => { throw new Error('adoption failed') }))
    chooseAdd()
    await act(async () => { b.probe.owner!.onPicked('/one/project') })
    await waitFor(() => { expect(screen.getByRole('dialog', { name: 'Couldn’t open folder' })).toBeTruthy() })
    // The occupant unloads while the error dialog is up: retrying would open
    // a flow nobody can serve or cancel, so the button goes inert.
    act(() => { b.occupancy.flip(false) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Choose again' }).disabled).toBe(true)
    // Cancel stays the way out, and the menu actions are usable again.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Alpha' }).disabled).toBe(false)
  })

  it('withdraws an open flow when its occupant unloads, re-enabling the menu actions', () => {
    const b = mount([workspace('alpha', 'Alpha')])
    chooseAdd()
    expect(screen.getByTestId('directory-flow')).toBeTruthy()
    // The flow plugin unloads mid-interaction (HMR): nobody is left to
    // cancel, so the owner withdraws and the actions come back.
    act(() => { b.occupancy.flip(false) })
    expect(b.probe.owner!.open).toBe(false)
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Alpha' }).disabled).toBe(false)
    expect(screen.queryByRole('menuitem', { name: 'Add workspace…' })).toBeNull()
  })
})

describe('WorkspacePicker execution-target step', () => {
  it('adopts a picked directory straight away when no execution-target occupant is composed', async () => {
    const createWorkspace = vi.fn(async () => workspace('new', 'New'))
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace)
    chooseAdd()
    await act(async () => { b.probe.owner!.onPicked('/home/dev/new') })
    expect(createWorkspace).toHaveBeenCalledWith({ path: '/home/dev/new' })
    expect(b.probe.target?.open ?? false).toBe(false)
  })

  it('asks where the workspace runs before adopting, then stamps the answer on it', async () => {
    const createWorkspace = vi.fn(async () => workspace('new', 'New'))
    const occupancy = occupancySource(true, false, true)
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace, occupancy)
    chooseAdd()
    act(() => { b.probe.owner!.onPicked('/home/dev/new') })
    expect(createWorkspace).not.toHaveBeenCalled()
    expect(screen.getByTestId('execution-target-flow')).toBeTruthy()

    await act(async () => {
      b.probe.target!.onChosen({ kind: 'sandbox', sandboxId: 'rh1', sandboxName: 'Dev EC2' })
    })
    expect(createWorkspace).toHaveBeenCalledWith({
      path: '/home/dev/new',
      executionTarget: { kind: 'sandbox', sandboxId: 'rh1', sandboxName: 'Dev EC2' },
    })
  })

  it('abandons the add when the step is dismissed, adopting nothing', () => {
    const createWorkspace = vi.fn(async () => workspace('new', 'New'))
    const occupancy = occupancySource(true, false, true)
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace, occupancy)
    chooseAdd()
    act(() => { b.probe.owner!.onPicked('/home/dev/new') })
    act(() => { b.probe.target!.onCancel() })
    expect(createWorkspace).not.toHaveBeenCalled()
    expect(screen.queryByTestId('execution-target-flow')).toBeNull()
  })

  it('withdraws a pending step whose occupant unloaded, rather than inventing a target', () => {
    const createWorkspace = vi.fn(async () => workspace('new', 'New'))
    const occupancy = occupancySource(true, false, true)
    const b = mount([workspace('alpha', 'Alpha')], createWorkspace, occupancy)
    chooseAdd()
    act(() => { b.probe.owner!.onPicked('/home/dev/new') })
    act(() => { occupancy.flipTarget(false) })
    expect(createWorkspace).not.toHaveBeenCalled()
    expect(screen.queryByTestId('execution-target-flow')).toBeNull()
  })
})
