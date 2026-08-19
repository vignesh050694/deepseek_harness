/**
 * The Manage Memory dialog: shows one workspace's stored project-memory
 * digest in an editable textarea, saves the text a person writes, and
 * regenerates it from the workspace content on request.
 *
 * Dialog-owned state only — the digest is read when the dialog opens and
 * re-read on nothing else, because the stored text changes only through the
 * two verbs this dialog itself calls.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type {
  ProjectMemoryActions, ProjectMemoryView, WorkspaceBrowserProps,
} from './contract/slots.ts'
import css from './ProjectMemoryDialog.module.css'

/**
 * The browser root's locale seat, which reaches this namespace's dictionary
 * and the shared common vocabulary (`close`, `cancel`) alike.
 */
type Translate = WorkspaceBrowserProps['t']

/** Which workspace the dialog is open for; `null` is closed. */
export interface ProjectMemoryTarget {
  workspaceId: WorkspaceId
  title: string
}

/** What the dialog is currently doing; only one verb runs at a time. */
type Phase = 'loading' | 'idle' | 'saving' | 'regenerating'

/** Render a stored instant as the dialog's short local stamp. */
function stampOf(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

/** Message text of a rejected verb; wire strings pass through untranslated by policy. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The project-memory dialog.
 * @param props.target - workspace to manage, or `null` while closed.
 * @param props.actions - the read/save/regenerate verbs.
 * @param props.onClose - close request (mask, Escape, or Cancel).
 * @param props.t - the browser root's locale seat.
 * @returns the dialog element (the Modal renders nothing while closed).
 */
export function ProjectMemoryDialog({ target, actions, onClose, t }: {
  target: ProjectMemoryTarget | null
  actions: ProjectMemoryActions
  onClose: () => void
  t: Translate
}) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [stored, setStored] = useState<ProjectMemoryView | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // Supersedes a load still in flight when the dialog reopens on another
  // workspace, so a slow first read cannot overwrite the second one's draft.
  const loadRef = useRef(0)
  // The slot rebuilds its inject face on every render, so `actions` is a new
  // object each time. Reading it through a ref keeps it out of the load
  // effect's dependencies, which would otherwise restart the read on every
  // render, and keeps the two verb callbacks stable for the memoized footer.
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  const workspaceId = target?.workspaceId

  useEffect(() => {
    if (workspaceId === undefined) return
    const token = loadRef.current + 1
    loadRef.current = token
    setPhase('loading')
    setStored(null)
    setDraft('')
    setError(null)
    setSaved(false)
    actionsRef.current.read(workspaceId)
      .then((value) => {
        if (loadRef.current !== token) return
        setStored(value)
        setDraft(value?.digest ?? '')
        setPhase('idle')
      })
      .catch((cause: unknown) => {
        if (loadRef.current !== token) return
        setError(messageOf(cause))
        setPhase('idle')
      })
  }, [workspaceId])

  /** Adopt a digest the host just committed as both the stored value and the draft. */
  const adopt = useCallback((value: ProjectMemoryView) => {
    setStored(value)
    setDraft(value.digest)
    setPhase('idle')
  }, [])

  const busy = phase !== 'idle'
  const dirty = stored === null ? draft !== '' : draft !== stored.digest

  const handleSave = useCallback(() => {
    if (workspaceId === undefined || busy || !dirty) return
    setPhase('saving')
    setError(null)
    actionsRef.current.save(workspaceId, draft)
      .then((value) => {
        adopt(value)
        setSaved(true)
        window.setTimeout(() => { setSaved(false) }, 1500)
      })
      .catch((cause: unknown) => {
        setError(messageOf(cause))
        setPhase('idle')
      })
  }, [workspaceId, busy, dirty, draft, adopt])

  const handleRegenerate = useCallback(() => {
    if (workspaceId === undefined || busy) return
    setPhase('regenerating')
    setError(null)
    setSaved(false)
    actionsRef.current.regenerate(workspaceId)
      .then(adopt)
      .catch((cause: unknown) => {
        setError(messageOf(cause))
        setPhase('idle')
      })
  }, [workspaceId, busy, adopt])

  const handleClose = useCallback(() => {
    if (busy) return
    onClose()
  }, [busy, onClose])

  return (
    <Modal
      open={target !== null}
      onClose={handleClose}
      closeLabel={t('close')}
      className={clsx(css.dialog)}
      title={t('memory.title', { name: target?.title ?? '' })}
      description={t('memory.description')}
      footer={(
        <>
          <Button variant="outline" disabled={busy} onClick={handleRegenerate}>
            {phase === 'regenerating' ? t('memory.regenerating') : t('memory.regenerate')}
          </Button>
          <span className={css.footerSpacer} />
          <Button variant="outline" disabled={busy} onClick={handleClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={busy || !dirty} onClick={handleSave}>
            {phase === 'saving' ? t('memory.saving') : saved ? t('memory.saved') : t('memory.save')}
          </Button>
        </>
      )}
    >
      <div className={css.stamp}>
        {phase === 'loading'
          ? t('memory.loading')
          : stored === null
            ? t('memory.empty')
            : stored.source === 'user'
              ? t('memory.stamp.user', { when: stampOf(stored.generatedAt) })
              : t('memory.stamp.generated', {
                when: stampOf(stored.generatedAt),
                sampled: stored.sampledFiles,
                total: stored.totalFiles,
              })}
      </div>
      <textarea
        className={css.textarea}
        value={draft}
        aria-label={t('memory.field')}
        placeholder={t('memory.placeholder')}
        spellCheck={false}
        disabled={busy}
        onChange={(e) => { setDraft(e.target.value); setError(null); setSaved(false) }}
      />
      {/* Regenerating discards a person's edit, so the warning appears while
          one is unsaved rather than after the text is already gone. */}
      {dirty && stored?.source === 'user' && (
        <div className={css.notice}>{t('memory.regenerate.warning')}</div>
      )}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
    </Modal>
  )
}
