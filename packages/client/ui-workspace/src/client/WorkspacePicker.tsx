/**
 * Workspace pick/add flow. WorkspacePickFlow is the reusable core (menu +
 * source choice + path error dialog) consumed directly by WorkspaceBrowser
 * (same package) and wrapped by WorkspacePicker for the conversation
 * empty-state slot registration. The interactions themselves live in the
 * composed flow packages' slot occupants (see the contract module doc): this
 * core only opens a flow, adopts what it hands back, and owns the error
 * surface.
 *
 * Adding a workspace begins by choosing a source. That choice renders only
 * where there is one to make: with both holes occupied the add action raises
 * the source dialog, with one occupied it raises that flow directly, and with
 * neither there is no add affordance at all. Each source keeps exactly one
 * route into it — the directory occupant's own create-folder affordance
 * already covers a brand-new local directory, and the GitHub occupant owns
 * everything from connecting an account to cloning.
 *
 * Adding a workspace ENDS with where it will run. Once a source hands back a
 * directory, the execution-target occupant answers that question and the
 * result is stamped on the Workspace this flow creates. The step is the
 * occupant's entirely: a composition with no remote execution composed leaves
 * the hole empty and the directory is adopted the moment it arrives, and an
 * occupant with nothing to offer answers `local` without rendering anything.
 */
import type { ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useState } from 'react'
import {
  Button, IconFolderClose16, IconPlusOutline16, Menu, Modal, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  WorkspaceId, WorkspaceListState, WorkspaceView,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  DirectoryFlowOwnerProps, ExecutionTargetFlowOwnerProps, ProvisionedRepo, RepoFlowOwnerProps,
  WorkspacePickerProps,
} from './contract/slots.ts'
import type { WorkspaceExecutionTargetView, WorkspaceSourceView } from '@deepseek-ai/dsh-client-runtime/client'
import css from './WorkspacePicker.module.css'

const ADD_WORKSPACE = '::add-workspace'

/** Which source one add route or failure belongs to. */
type WorkspaceSourceKind = WorkspaceSourceView['kind']

/** Core flow props: the owner supplies popover control and pick semantics. */
export interface WorkspacePickFlowProps {
  /** The standard locale seat, forwarded by whichever slot entry hosts the flow. */
  t: WorkspacePickerProps['t']
  /** Popover visibility (anchor button toggle state, owner-local). */
  open: boolean
  /** The anchor button element — the popover's placement anchor. */
  anchorRef?: RefObject<HTMLElement | null> | undefined
  /** Selector hook over the workspace list (framework standard hook). */
  useWorkspaces: <S>(selector: (state: WorkspaceListState) => S) => S
  /** Adopt a host directory as a real Workspace, carrying a provisioned working copy's origin. */
  createWorkspace: (input: {
    path: string
    source?: WorkspaceSourceView
    executionTarget?: WorkspaceExecutionTargetView
  }) => Promise<WorkspaceView>
  /** Bound occupancy selector hook for this surface's directory-flow hole. */
  useDirectoryFlow: SnapshotSelectorHook<boolean>
  /** Bound occupancy selector hook for this surface's GitHub-flow hole. */
  useGithubFlow: SnapshotSelectorHook<boolean>
  /** Bound occupancy selector hook for this surface's execution-target hole. */
  useExecutionTargetFlow: SnapshotSelectorHook<boolean>
  /** Render this surface's directory-flow hole with the owner conversation (the entry's narrowed renderSlot). */
  renderDirectoryFlow: (owner: DirectoryFlowOwnerProps) => ReactNode
  /** Render this surface's GitHub-flow hole with the owner conversation. */
  renderGithubFlow: (owner: RepoFlowOwnerProps) => ReactNode
  /** Render this surface's execution-target hole with the owner conversation. */
  renderExecutionTargetFlow: (owner: ExecutionTargetFlowOwnerProps) => ReactNode
  /**
   * Pull requests raised outside this flow (the browsing region's Workspace row
   * menu). Omitted on a surface that has no row menu to raise one.
   */
  pull?: {
    /** The working copy to fast-forward, or null when nothing is requested. */
    request: { fullName: string; path: string } | null
    /** The occupant settled the request; the owner drops it. */
    onSettled: () => void
  }
  /** A real Workspace was picked or created. */
  onPick: (workspaceId: WorkspaceId) => void
  /** Close the popover (outside click / Escape / post-pick). */
  onClose: () => void
  /** Only offer the add action, hide existing workspaces. */
  addOnly?: boolean
  /** Menu opening direction relative to the anchor. */
  side?: 'bottom' | 'top' | 'right'
  /** Currently active workspace (trailing check in the picker list). */
  selectedId?: WorkspaceId | undefined
}

/**
 * Render the pick menu plus the adoption error dialog.
 * @param props - owner-controlled flow props.
 * @returns menu + dialog elements.
 */
export function WorkspacePickFlow({
  t,
  open,
  anchorRef,
  useWorkspaces,
  createWorkspace,
  useDirectoryFlow,
  useGithubFlow,
  useExecutionTargetFlow,
  renderDirectoryFlow,
  renderGithubFlow,
  renderExecutionTargetFlow,
  pull,
  onPick,
  onClose,
  addOnly = false,
  side = 'bottom',
  selectedId,
}: WorkspacePickFlowProps) {
  const workspaceSnapshot = useWorkspaces(state => state)
  const workspaces = workspaceSnapshot.items
  const getAnchorRect = useCallback(
    () => anchorRef?.current?.getBoundingClientRect() ?? null,
    [anchorRef],
  )
  const [errorOpen, setErrorOpen] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [errorSource, setErrorSource] = useState<WorkspaceSourceKind>('local')
  const [sourceOpen, setSourceOpen] = useState(false)
  const [flowOpen, setFlowOpen] = useState(false)
  const [githubOpen, setGithubOpen] = useState(false)
  const [adopting, setAdopting] = useState(false)
  // The directory a source handed back, held while the execution-target
  // occupant answers where it should run. Non-null IS the open state of that
  // step: there is nothing to ask about without a directory to ask about.
  const [pendingAdoption, setPendingAdoption] = useState<
    { source: WorkspaceSourceKind; input: { path: string; source?: WorkspaceSourceView } } | null
  >(null)
  // One interaction at a time: while a source is being chosen, a flow is open
  // (native chooser pending, browse or repository dialog up), or its outcome is
  // being adopted, every other menu action stays disabled — a late outcome must
  // not race a concurrent selection or adoption.
  const flowBusy = sourceOpen || flowOpen || githubOpen || pendingAdoption !== null || adopting

  // The occupied holes gate the add affordance: with no composed flow at all
  // the entry simply is not there (the seam's documented no-flow default), and
  // with one the choice between sources does not arise. The framework-bound
  // hooks keep occupancy live: flow plugins activate (and HMR-reload)
  // independently of this menu's renders.
  const directoryAvailable = useDirectoryFlow(occupied => occupied)
  const githubAvailable = useGithubFlow(occupied => occupied)
  const executionTargetAvailable = useExecutionTargetFlow(occupied => occupied)
  const flowAvailable = directoryAvailable || githubAvailable
  // An occupant that unloads mid-interaction leaves nobody to answer or
  // cancel: a request over an empty hole withdraws so the menu actions come
  // back. The open flags are dependencies because a flow can also OPEN over an
  // already empty hole (Choose again after the occupant unloaded with the
  // error dialog up) — that transition must snap back too, not just occupancy
  // loss. The source choice survives losing one option; it renders whatever
  // remains and closes only when nothing is left to choose.
  useEffect(() => {
    if (flowOpen && !directoryAvailable) setFlowOpen(false)
    if (githubOpen && !githubAvailable) setGithubOpen(false)
    if (sourceOpen && !directoryAvailable && !githubAvailable) setSourceOpen(false)
    // A directory waiting on an occupant that unloaded has nobody left to
    // answer or cancel; abandoning the add is the only outcome that does not
    // invent a target the operator never chose.
    if (pendingAdoption !== null && !executionTargetAvailable) setPendingAdoption(null)
  }, [flowOpen, githubOpen, sourceOpen, directoryAvailable, githubAvailable, pendingAdoption, executionTargetAvailable])
  const addEntries: MenuEntry[] = flowAvailable
    ? [{ id: ADD_WORKSPACE, label: t('menu.addWorkspace'), icon: <IconPlusOutline16 size={16} />, disabled: flowBusy }]
    : []
  // With workspaces listed, the add action pins below the scroll region
  // (divider + always visible); otherwise it IS the menu.
  const pinAdd = !addOnly && workspaces.length > 0
  const items: MenuEntry[] = pinAdd
    ? workspaces.map(workspace => ({
      id: workspace.workspaceId,
      label: workspace.title,
      icon: <IconFolderClose16 size={16} />,
      disabled: flowBusy,
    }))
    : addEntries
  // Nothing listed and nothing to add with (a composition that mounts this
  // package without any flow package): an empty popover would claim a
  // choice that does not exist, so the anchor gesture shows nothing at all.
  const menuIsEmpty = items.length === 0

  const closeModal = (): void => {
    setErrorOpen(false)
    setModalError(null)
  }

  /** Report a failure of one source in the retryable dialog, closing its flow. */
  const failed = (source: WorkspaceSourceKind, message: string): void => {
    setFlowOpen(false)
    setGithubOpen(false)
    setPendingAdoption(null)
    setErrorSource(source)
    setModalError(message)
    setErrorOpen(true)
  }

  /** Adopt a directory the flow handed back; failures land in the retryable dialog. */
  const adopt = (
    source: WorkspaceSourceKind,
    input: { path: string; source?: WorkspaceSourceView; executionTarget?: WorkspaceExecutionTargetView },
  ): Promise<void> =>
    createWorkspace(input).then((workspace) => {
      setFlowOpen(false)
      setGithubOpen(false)
      setPendingAdoption(null)
      onPick(workspace.workspaceId)
    }).catch((reason: unknown) => {
      failed(source, reason instanceof Error ? reason.message : String(reason))
    })

  /**
   * Take the outcome of one source. With an execution-target occupant composed
   * the directory waits for its answer; without one it is adopted straight
   * away, which is the behavior every composition had before the step existed.
   */
  const sourceSettled = (
    source: WorkspaceSourceKind,
    input: { path: string; source?: WorkspaceSourceView },
  ): void => {
    if (executionTargetAvailable) {
      setPendingAdoption({ source, input })
      return
    }
    setAdopting(true)
    void adopt(source, input).finally(() => { setAdopting(false) })
  }

  const openDirectoryFlow = useCallback((): void => {
    setSourceOpen(false)
    setErrorOpen(false)
    setModalError(null)
    setFlowOpen(true)
  }, [])

  const openGithubFlow = useCallback((): void => {
    setSourceOpen(false)
    setErrorOpen(false)
    setModalError(null)
    setGithubOpen(true)
  }, [])

  /**
   * Raise the add route: the source choice where there is one to make,
   * otherwise the one composed flow directly. A dialog listing a single option
   * costs a click and offers nothing to choose between, exactly as a one-row
   * popover would.
   */
  const openAddFlow = useCallback((): void => {
    onClose()
    setErrorOpen(false)
    setModalError(null)
    if (directoryAvailable && githubAvailable) {
      setSourceOpen(true)
      return
    }
    if (githubAvailable) {
      setGithubOpen(true)
      return
    }
    setFlowOpen(true)
  }, [onClose, directoryAvailable, githubAvailable])

  // A menu exists to disambiguate between targets. With no workspaces listed
  // and the add action the only entry left, the anchor gesture IS that action:
  // a one-row popover would cost a click and offer nothing to choose between.
  // The owner's open request is consumed the same way selecting the entry
  // would consume it (close the popover, raise the add route). An empty list is
  // only final once the baseline lands — until then the menu stays up with its
  // loading status instead of jumping into a flow the arriving list would have
  // made unnecessary; the add-only surface lists nothing and never waits.
  const listSettled = addOnly || workspaceSnapshot.phase === 'ready'
  const addIsTheOnlyEntry = !pinAdd && listSettled && addEntries.length === 1
  // `flowBusy` gates this exactly as it disables the equivalent menu entry: a
  // pick still being adopted owns the surface until it settles.
  useEffect(() => {
    if (open && addIsTheOnlyEntry && !flowBusy) openAddFlow()
  }, [open, addIsTheOnlyEntry, flowBusy, openAddFlow])

  /** Owner side of the directory conversation: adopt keeps the flow open (busy) until the Host answers. */
  const directoryOwner: DirectoryFlowOwnerProps = {
    open: flowOpen,
    busy: adopting,
    onPicked: (path) => { sourceSettled('local', { path }) },
    onCancel: () => { setFlowOpen(false) },
    onError: (message) => { failed('local', message) },
  }

  /**
   * Owner side of the repository conversation. The occupant provisions the
   * working copy, so what arrives here is a directory plus the origin to record
   * with it; the pull arm carries its own progress inside the occupant.
   */
  const githubOwner: RepoFlowOwnerProps = {
    open: githubOpen,
    busy: adopting,
    pull: pull?.request ?? null,
    onProvisioned: (repo: ProvisionedRepo) => {
      sourceSettled('github', {
        path: repo.path,
        source: {
          kind: 'github',
          fullName: repo.fullName,
          remoteUrl: repo.remoteUrl,
          defaultBranch: repo.defaultBranch,
        },
      })
    },
    onPulled: () => { pull?.onSettled() },
    onCancel: () => { setGithubOpen(false) },
    onError: (message) => { failed('github', message) },
  }

  /**
   * Owner side of the execution-target conversation. Dismissing it abandons
   * the whole add: the directory was handed over for a Workspace that is not
   * being created, and adopting it under an unanswered target would silently
   * pick one.
   */
  const executionTargetOwner: ExecutionTargetFlowOwnerProps = {
    open: pendingAdoption !== null,
    busy: adopting,
    onChosen: (target: WorkspaceExecutionTargetView) => {
      if (pendingAdoption === null) return
      const { source, input } = pendingAdoption
      setAdopting(true)
      void adopt(source, { ...input, executionTarget: target }).finally(() => { setAdopting(false) })
    },
    onCancel: () => { setPendingAdoption(null) },
  }

  const handleSelect = (id: string): void => {
    if (id === ADD_WORKSPACE) {
      openAddFlow()
      return
    }
    onPick(id as WorkspaceId)
  }

  const retrySource = errorSource === 'github' ? openGithubFlow : openDirectoryFlow
  const retryAvailable = errorSource === 'github' ? githubAvailable : directoryAvailable

  return (
    <>
      <Menu
        open={open && !addIsTheOnlyEntry && !menuIsEmpty}
        anchor={null}
        items={items}
        {...pinAdd ? { footer: addEntries } : {}}
        selectedId={selectedId}
        onSelect={handleSelect}
        onClose={onClose}
        side={side}
        portal
        getAnchorRect={getAnchorRect}
      />
      {open && !addIsTheOnlyEntry && !menuIsEmpty && workspaceSnapshot.phase === 'pending' && <div className={css.menuStatus} role="status">{t('picker.loading')}</div>}
      <Modal
        open={sourceOpen}
        onClose={() => { setSourceOpen(false) }}
        closeLabel={t('close')}
        title={t('source.title')}
        footer={<Button variant="outline" className={css.modalAction} onClick={() => { setSourceOpen(false) }}>{t('cancel')}</Button>}
      >
        <div className={css.sourceChoices}>
          {directoryAvailable && (
            <button type="button" className={css.sourceChoice} onClick={openDirectoryFlow}>
              <span className={css.sourceName}>{t('source.local')}</span>
              <span className={css.sourceHint}>{t('source.local.hint')}</span>
            </button>
          )}
          {githubAvailable && (
            <button type="button" className={css.sourceChoice} onClick={openGithubFlow}>
              <span className={css.sourceName}>{t('source.github')}</span>
              <span className={css.sourceHint}>{t('source.github.hint')}</span>
            </button>
          )}
        </div>
      </Modal>
      {renderDirectoryFlow(directoryOwner)}
      {renderGithubFlow(githubOwner)}
      {renderExecutionTargetFlow(executionTargetOwner)}
      <Modal
        open={errorOpen}
        onClose={closeModal}
        closeLabel={t('close')}
        title={t('folderError.title')}
        footer={(
          <>
            <Button variant="outline" className={css.modalAction} onClick={closeModal}>{t('cancel')}</Button>
            {/* Retrying needs the occupant that failed to still serve its flow;
              * without one the button would open a flow nobody can answer or
              * cancel. */}
            <Button variant="primary" className={css.modalAction} disabled={!retryAvailable} onClick={retrySource}>{t('folderError.retry')}</Button>
          </>
        )}
      >
        <div className={css.modalError} role="alert">{modalError}</div>
      </Modal>
    </>
  )
}

/**
 * The conversation empty-state registration: adapts the owner share to the
 * core flow (all state and semantics live in the flow / the owner).
 * @param props - empty-state slot props (owner share + injected creation callback).
 * @returns the flow element.
 */
export function WorkspacePicker({
  open,
  anchorRef,
  useWorkspaces,
  selectedId,
  onPick,
  onClose,
  createWorkspace,
  useDirectoryFlow,
  useGithubFlow,
  useExecutionTargetFlow,
  renderSlot,
  t,
}: WorkspacePickerProps) {
  return (
    <WorkspacePickFlow
      t={t}
      open={open}
      anchorRef={anchorRef}
      useWorkspaces={useWorkspaces}
      createWorkspace={createWorkspace}
      useDirectoryFlow={useDirectoryFlow}
      useGithubFlow={useGithubFlow}
      useExecutionTargetFlow={useExecutionTargetFlow}
      renderDirectoryFlow={owner => renderSlot('conversation.hero.workspace.directoryFlow', owner)}
      renderGithubFlow={owner => renderSlot('conversation.hero.workspace.githubFlow', owner)}
      renderExecutionTargetFlow={owner => renderSlot('conversation.hero.workspace.executionTarget', owner)}
      selectedId={selectedId}
      onPick={onPick}
      onClose={onClose}
    />
  )
}
