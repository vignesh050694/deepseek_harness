/**
 * StorySpecTab: the specification this story is being built from, as the
 * harness understood it.
 *
 * Two audiences in one surface. Someone checking the parse needs the
 * structure — transactions, guards, criteria, protected paths — laid out so a
 * gap is obvious. Someone checking the intent needs the packet's own
 * prototype, which is a working mock of the screen being built and is worth
 * more than any amount of prose.
 *
 * Nothing here is generated. Every value is a field the packet's author wrote,
 * and where the parser could not read one it says so rather than filling it in.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StorySpecTab
 */

import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import type { SpecPacket, SpecPacketFileContent } from '@deepseek-ai/dsh-spec-packet/client'
import type { StoryRun } from '@deepseek-ai/dsh-story-run/client'
import css from './StorySpecTab.module.css'

/** Props of the specification surface. */
export interface StorySpecTabProps {
  /** The run, whose recorded packet says which criteria it is judged against. */
  run: StoryRun | undefined
  /** The packet this story realizes, absent when a person typed the requirement. */
  packet: SpecPacket | undefined
  /** The packet's documents, empty until they are read. */
  documents: readonly SpecPacketFileContent[]
  /** Whether the documents are being read. */
  loading: boolean
}

/** The panes this surface offers. */
type Pane = 'contract' | 'prototype' | 'documents'

/**
 * The specification tab.
 * @param props - the run, its packet, and the packet's documents.
 * @returns the contract, the prototype, or the raw documents.
 */
export function StorySpecTab({ run, packet, documents, loading }: StorySpecTabProps) {
  const [pane, setPane] = useState<Pane>('contract')
  const [openDoc, setOpenDoc] = useState<string | undefined>(undefined)

  const prototype = useMemo(
    () => documents.find(entry => entry.file.role === 'prototype'),
    [documents],
  )

  useEffect(() => {
    setOpenDoc(documents.find(entry => entry.file.role === 'spec')?.file.path)
  }, [documents])

  // The prototype is rendered from a blob URL rather than inlined into the
  // frame's srcdoc: a document large enough to matter makes srcdoc unwieldy,
  // and a blob keeps the page out of this document's own parse.
  const [prototypeUrl, setPrototypeUrl] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (prototype === undefined) {
      setPrototypeUrl(undefined)
      return
    }
    const url = URL.createObjectURL(new Blob([prototype.content], { type: 'text/html' }))
    setPrototypeUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [prototype])

  if (packet === undefined) {
    return (
      <div className={css.tab}>
        <div className={css.empty}>
          {loading
            ? 'Reading the specification…'
            : 'This story carries a typed requirement rather than a specification packet.'}
        </div>
      </div>
    )
  }

  const selected = documents.find(entry => entry.file.path === openDoc)
  const judged = run?.spec?.acceptanceIds ?? packet.acceptanceIds
  const golden = new Set(packet.goldenSet)

  return (
    <div className={css.tab}>
      <header className={css.head}>
        <div className={css.identity}>
          <span className={css.key}>{packet.key}</span>
          <span className={css.title}>{packet.title}</span>
        </div>
        <div className={css.tags}>
          {packet.family !== undefined && <span className={css.tag}>{packet.family}</span>}
          {packet.status !== undefined && <span className={css.tag}>{packet.status}</span>}
          {packet.riskTier !== undefined && <span className={css.tag}>{`risk ${packet.riskTier}`}</span>}
          {packet.classification?.verdict !== undefined && (
            <span className={clsx(css.tag, css.tagControlled)}>{packet.classification.verdict}</span>
          )}
          {packet.automation?.suitability !== undefined && (
            <span className={css.tag}>{packet.automation.suitability}</span>
          )}
        </div>
        <nav className={css.panes}>
          {(['contract', 'prototype', 'documents'] as const).map(key => (
            <button
              key={key}
              type="button"
              className={clsx(css.paneBtn, pane === key && css.paneBtnActive)}
              onClick={() => { setPane(key) }}
              disabled={key === 'prototype' && prototype === undefined}
            >
              {key === 'contract' ? 'Contract' : key === 'prototype' ? 'Prototype' : 'Documents'}
            </button>
          ))}
        </nav>
      </header>

      {packet.warnings.length > 0 && (
        <div className={css.warn}>
          {packet.warnings.map(warning => <div key={warning}>{warning}</div>)}
        </div>
      )}

      {pane === 'contract' && (
        <div className={css.body}>
          {packet.transactions.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>Transactions</h3>
              {packet.transactions.map(transaction => (
                <div key={transaction.id} className={css.row}>
                  <span className={css.rowId}>{transaction.id}</span>
                  <span className={css.rowMain}>{transaction.name}</span>
                  <span className={css.rowMeta}>{transaction.endpoints.join(', ')}</span>
                  <span className={css.rowMeta}>{transaction.ac.join(', ')}</span>
                </div>
              ))}
            </section>
          )}

          {packet.guards.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>Guards</h3>
              {packet.guards.map(guard => (
                <div key={guard.id} className={css.row}>
                  <span className={css.rowId}>{guard.id}</span>
                  <span className={clsx(css.mode, guard.mode === 'hard' && css.modeHard)}>{guard.mode}</span>
                  <span className={css.rowMain}>{guard.rule}</span>
                </div>
              ))}
            </section>
          )}

          {judged.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>
                {`Acceptance criteria — ${packet.doneWhen ?? 'the packet’s completion condition'}`}
              </h3>
              <div className={css.criteria}>
                {judged.map(id => (
                  <span key={id} className={clsx(css.criterion, golden.has(id) && css.criterionGolden)}>
                    {id}
                  </span>
                ))}
              </div>
            </section>
          )}

          {packet.openDecisions.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>Open decisions</h3>
              {packet.openDecisions.map(decision => (
                <div key={decision.id} className={css.row}>
                  <span className={css.rowId}>{decision.id}</span>
                  <span className={css.rowMain}>{decision.decision}</span>
                  <span className={css.rowMeta}>
                    {decision.ruling ?? (decision.loadBearing ? 'open · load-bearing' : 'open')}
                  </span>
                </div>
              ))}
            </section>
          )}

          {packet.protectedPaths.length > 0 && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>Protected paths</h3>
              <div className={css.criteria}>
                {packet.protectedPaths.map(path => <span key={path} className={css.criterion}>{path}</span>)}
              </div>
            </section>
          )}
        </div>
      )}

      {pane === 'prototype' && (
        prototypeUrl === undefined
          ? <div className={css.empty}>This packet ships no prototype.</div>
          : (
            <iframe
              className={css.frame}
              src={prototypeUrl}
              title={`${packet.key} prototype`}
              // The prototype is an authored HTML file from an uploaded
              // archive. Scripts run so the mock behaves, but same-origin is
              // withheld so it cannot reach this page's storage or session.
              sandbox="allow-scripts allow-forms"
            />
          )
      )}

      {pane === 'documents' && (
        <div className={css.docs}>
          <nav className={css.docList}>
            {documents.map(entry => (
              <button
                key={entry.file.path}
                type="button"
                className={clsx(css.docBtn, openDoc === entry.file.path && css.docBtnActive)}
                onClick={() => { setOpenDoc(entry.file.path) }}
              >
                <span className={css.docName}>{entry.file.name}</span>
                <span className={css.docRole}>{entry.file.role}</span>
              </button>
            ))}
          </nav>
          <div className={css.docBody}>
            {selected === undefined
              ? <div className={css.empty}>{loading ? 'Reading…' : 'Choose a document.'}</div>
              : selected.file.binary
                ? <div className={css.empty}>{`${selected.file.name} is not a text document.`}</div>
                : <pre className={css.docText}>{selected.content}</pre>}
          </div>
        </div>
      )}
    </div>
  )
}
