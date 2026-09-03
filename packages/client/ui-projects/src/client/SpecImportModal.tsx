/**
 * SpecImportModal: upload a specification bundle, see exactly what it holds,
 * then decide what becomes work.
 *
 * The two steps are deliberately separate. Importing stores; scheduling
 * queues. A delivery can carry sixteen packets, several of them
 * export-controlled and every one of them real work, so this surface shows
 * what arrived — risk, classification, unresolved prerequisites, parse
 * warnings, build order — before anything is created.
 *
 * Nothing here decides for the operator. Every packet arrives selected because
 * importing a bundle you did not intend to build is the rarer mistake, but the
 * facts that would make someone deselect one are on the row beside it.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/SpecImportModal
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { IconCloseOutline16, IconLoadingOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import type { SpecPacket, SpecStorySelection } from '@deepseek-ai/dsh-spec-packet/client'
import type { SpecBundleView } from './spec-packet-controller.ts'
import type { SpecPacketActionResult } from './slots.ts'
import css from './SpecImportModal.module.css'

/** Props of the import surface. */
export interface SpecImportModalProps {
  /** Whether the dialog is open. */
  open: boolean
  /** The project the bundle is imported into. */
  project: Project
  /** What has been imported so far. */
  view: SpecBundleView
  /** Closes the dialog. */
  onClose: () => void
  /** Reads one archive and stages what it holds. */
  onImport: (file: File) => Promise<SpecPacketActionResult>
  /** Schedules the selected packets. */
  onCreate: (selections: readonly SpecStorySelection[]) => Promise<SpecPacketActionResult>
  /** Stages a bundle imported earlier, so it can be scheduled now. */
  onSelect: (bundleId: string) => Promise<SpecPacketActionResult>
  /** Discards the staged bundle. */
  onClear: () => void
}

/** Whether a packet's own classification asks for a person in the loop. */
function isControlled(packet: SpecPacket): boolean {
  return packet.classification?.verdict === 'controlled'
    || packet.classification?.usPersonRequired === true
    || packet.automation?.lane === 'itar'
}

/**
 * The import dialog.
 * @param props - the project, what was imported, and the two actions.
 * @returns the file step, or the review-and-schedule step once a bundle is staged.
 */
export function SpecImportModal({
  open,
  project,
  view,
  onClose,
  onImport,
  onCreate,
  onSelect,
  onClear,
}: SpecImportModalProps) {
  const input = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [repository, setRepository] = useState('')
  const [baseBranch, setBaseBranch] = useState('main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const packets = view.packets

  // Everything arrives selected: a person who uploaded a bundle meant to build
  // it, and the rows carry what would make them change their mind.
  useEffect(() => {
    setSelected(new Set(packets.map(packet => packet.key)))
  }, [packets])

  useEffect(() => {
    if (!open) return
    const first = project.repositories[0]
    setRepository(first?.fullName ?? '')
    setBaseBranch(first?.defaultBranch ?? 'main')
    setError(null)
  }, [open, project.repositories])

  const controlled = useMemo(() => packets.filter(isControlled).length, [packets])
  const warnings = useMemo(
    () => packets.filter(packet => packet.warnings.length > 0),
    [packets],
  )

  if (!open) return null

  const toggle = (key: string): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const stage = async (bundleId: string): Promise<void> => {
    setError(null)
    setBusy(true)
    const result = await onSelect(bundleId)
    setBusy(false)
    if (!result.ok) setError(result.error.message)
  }

  const choose = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    setError(null)
    setBusy(true)
    const result = await onImport(file)
    setBusy(false)
    if (!result.ok) setError(result.error.message)
  }

  const schedule = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    const selections: SpecStorySelection[] = packets
      .filter(packet => selected.has(packet.key))
      .map(packet => ({
        packetKey: packet.key,
        ...repository.length === 0 ? {} : { repository },
        ...baseBranch.length === 0 ? {} : { baseBranch },
      }))
    const result = await onCreate(selections)
    setBusy(false)
    if (result.ok) onClose()
    else setError(result.error.message)
  }

  return (
    <div className={css.backdrop} role="dialog" aria-modal="true" aria-label="Import specification bundle">
      <div className={css.modal}>
        <header className={css.head}>
          <h2 className={css.title}>Import specification bundle</h2>
          <button type="button" className={css.close} onClick={onClose} aria-label="Close">
            <IconCloseOutline16 size={16} />
          </button>
        </header>

        {view.bundle === undefined
          ? (
            <div className={css.body}>
              <div className={css.dropzone}>
                <p className={css.dropTitle}>Choose a specification archive</p>
                <p className={css.dropHint}>
                  A .zip of packet directories, or a .zip of those — each packet is any folder
                  holding a <code>packet.yaml</code>. Nothing is scheduled until you say so.
                </p>
                <input
                  ref={input}
                  className={css.file}
                  type="file"
                  accept=".zip,application/zip"
                  disabled={busy}
                  onChange={(event) => { void choose(event.target.files?.[0]) }}
                />
                {busy && (
                  <p className={css.working}>
                    <IconLoadingOutline16 size={16} />
                    {' Reading the archive…'}
                  </p>
                )}
              </div>

              {view.history.length > 0 && (
                <div className={css.history}>
                  <h3 className={css.sectionTitle}>Already imported — choose one to schedule</h3>
                  {view.history.map(bundle => (
                    <button
                      key={bundle.id}
                      type="button"
                      className={css.historyRow}
                      onClick={() => { void stage(bundle.id) }}
                      disabled={busy}
                    >
                      <span className={css.historyName}>{bundle.name}</span>
                      <span className={css.historyMeta}>
                        {`${String(bundle.packetKeys.length)} packets`}
                      </span>
                      <span className={css.historyGo}>→</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
          : (
            <div className={css.body}>
              <div className={css.summary}>
                <span className={css.summaryName}>{view.bundle.name}</span>
                <span className={css.summaryMeta}>
                  {`${String(packets.length)} packets`}
                  {controlled > 0 ? ` · ${String(controlled)} controlled` : ''}
                </span>
                <button type="button" className={css.linkBtn} onClick={onClear} disabled={busy}>
                  Choose a different archive
                </button>
              </div>

              {controlled > 0 && (
                <div className={clsx(css.notice, css.noticeWarn)}>
                  <strong>{`${String(controlled)} of these packets classify themselves as controlled.`}</strong>
                  {' Their own text asks for a person in the loop and, in several cases, that no '}
                  {'external AI touch them. Running them here sends their contents to whichever '}
                  {'model route this deployment is configured with — check that route before you schedule.'}
                </div>
              )}

              {view.bundle.conflicts.length > 0 && (
                <div className={clsx(css.notice, css.noticeError)}>
                  <strong>Conflicts</strong>
                  {view.bundle.conflicts.map(conflict => (
                    <div key={conflict.key}>{`${conflict.key}: ${conflict.reason}`}</div>
                  ))}
                </div>
              )}

              {warnings.length > 0 && (
                <div className={clsx(css.notice, css.noticeWarn)}>
                  <strong>{`${String(warnings.length)} packet(s) did not parse cleanly`}</strong>
                  {warnings.map(packet => (
                    <div key={packet.key}>{`${packet.key}: ${packet.warnings.join('; ')}`}</div>
                  ))}
                </div>
              )}

              <div className={css.targets}>
                <label className={css.field}>
                  <span className={css.label}>Repository</span>
                  <select
                    className={css.input}
                    value={repository}
                    onChange={(event) => { setRepository(event.target.value) }}
                    disabled={busy}
                  >
                    <option value="">(choose per story later)</option>
                    {project.repositories.map(repo => (
                      <option key={repo.fullName} value={repo.fullName}>{repo.fullName}</option>
                    ))}
                  </select>
                </label>
                <label className={css.field}>
                  <span className={css.label}>Base branch</span>
                  <input
                    className={css.input}
                    value={baseBranch}
                    onChange={(event) => { setBaseBranch(event.target.value) }}
                    disabled={busy}
                  />
                </label>
              </div>

              <h3 className={css.sectionTitle}>
                Packets, in the order their own dependencies require
              </h3>
              <ul className={css.packets}>
                {packets.map((packet, index) => (
                  <li key={packet.key} className={css.packet}>
                    <label className={css.packetHead}>
                      <input
                        type="checkbox"
                        checked={selected.has(packet.key)}
                        onChange={() => { toggle(packet.key) }}
                        disabled={busy}
                      />
                      <span className={css.order}>{String(index + 1)}</span>
                      <span className={css.packetKey}>{packet.key}</span>
                      <span className={css.packetTitle}>{packet.title}</span>
                    </label>
                    <div className={css.tags}>
                      {packet.family !== undefined && <span className={css.tag}>{packet.family}</span>}
                      {packet.status !== undefined && <span className={css.tag}>{packet.status}</span>}
                      {packet.riskTier !== undefined && (
                        <span className={clsx(css.tag, packet.riskTier === 'high' && css.tagRisk)}>
                          {`risk ${packet.riskTier}`}
                        </span>
                      )}
                      {isControlled(packet) && <span className={clsx(css.tag, css.tagControlled)}>controlled</span>}
                      <span className={css.tag}>
                        {`${String(packet.acceptanceIds.length)} AC · ${String(packet.goldenSet.length)} golden`}
                      </span>
                    </div>
                    {packet.dependsOn.length > 0 && (
                      <div className={css.deps}>
                        {packet.dependsOn.map(dependency => (
                          <span
                            key={dependency.ref}
                            className={clsx(css.dep, !dependency.resolved && css.depExternal)}
                          >
                            {dependency.resolved ? dependency.ref : `${dependency.ref} (already built)`}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

        {error !== null && <div className={clsx(css.notice, css.noticeError)}>{error}</div>}

        <footer className={css.foot}>
          <button type="button" className={css.btn} onClick={onClose} disabled={busy}>Cancel</button>
          {view.bundle !== undefined && (
            <button
              type="button"
              className={clsx(css.btn, css.btnPrimary)}
              onClick={() => { void schedule() }}
              disabled={busy || selected.size === 0}
            >
              {busy
                ? 'Creating…'
                : `Create ${String(selected.size)} ${selected.size === 1 ? 'story' : 'stories'}`}
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}
