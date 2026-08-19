/**
 * The Info dialog: what one workspace is built from, and what a newcomer has
 * to run to get it working. Three sections — a copyable Quick Start, the
 * detected Tech Stack, and Project Setup.
 *
 * Dialog-owned state only, and the read runs once per open: the answer
 * describes files on disk that this dialog never edits, so there is nothing
 * for it to re-read after.
 *
 * A read that proves no technology at all is the one case that costs more
 * than a read. A monorepo states its stack one directory below the root,
 * where the read does not look, so the dialog follows an empty stack with one
 * analysis — a model request over every manifest the workspace holds — and
 * says so while it runs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Button, IconCheckOutline16, IconCopyOutline16, IconWarningOutline16, MarkdownText, Modal, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type {
  ProjectAnalysisView, ProjectInfoActions, ProjectInfoView, ProjectPrerequisiteView, ProjectSetupStepView,
  ProjectTechnologyView, WorkspaceBrowserProps,
} from './contract/slots.ts'
import type { WorkspaceKey } from './locales.ts'
import css from './ProjectInfoDialog.module.css'

/** The browser root's locale seat, which reaches this namespace and the shared vocabulary alike. */
type Translate = WorkspaceBrowserProps['t']

/** Which workspace the dialog is open for; `null` is closed. */
export interface ProjectInfoTarget {
  workspaceId: WorkspaceId
  title: string
}

/** The sections the Tech Stack half renders, in the order it renders them. */
const CATEGORIES = [
  { id: 'frontend', label: 'info.category.frontend' },
  { id: 'backend', label: 'info.category.backend' },
  { id: 'database', label: 'info.category.database' },
  { id: 'devtools', label: 'info.category.devtools' },
] as const

/**
 * Dictionary key for each role a detected technology can hold. A role this
 * map does not carry renders without a label rather than with a raw slug: the
 * host's role vocabulary can grow ahead of this dictionary.
 */
const ROLE_LABELS = {
  'language': 'info.role.language',
  'runtime': 'info.role.runtime',
  'framework': 'info.role.framework',
  'server-framework': 'info.role.serverFramework',
  'bundler': 'info.role.bundler',
  'ui-library': 'info.role.uiLibrary',
  'dbms': 'info.role.dbms',
  'orm': 'info.role.orm',
  'package-manager': 'info.role.packageManager',
  'linter': 'info.role.linter',
  'formatter': 'info.role.formatter',
  'testing': 'info.role.testing',
  'container': 'info.role.container',
} as const satisfies Record<string, WorkspaceKey>

/** The dictionary key for one role, when this dialog has a label for it. */
function roleLabelKey(role: string): WorkspaceKey | undefined {
  return Object.hasOwn(ROLE_LABELS, role) ? ROLE_LABELS[role as keyof typeof ROLE_LABELS] : undefined
}

/** Message text of a rejected read; wire strings pass through untranslated by policy. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Render a stored instant as the dialog's short local stamp. */
function stampOf(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

/**
 * A control that puts exactly the text beside it on the clipboard, and says
 * so for a moment afterwards.
 * @param props.text - the exact text to copy.
 * @param props.t - the browser root's locale seat.
 * @returns the copy control.
 */
function CopyButton({ text, t }: { text: string; t: Translate }) {
  const [copied, setCopied] = useState(false)
  // A copy landing after the dialog closed would set state on an unmounted
  // component, so the timer is owned and cleared here.
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => { window.clearTimeout(timer.current) }, [])
  const onCopy = useCallback(() => {
    writeClipboard(text)
      .then((accepted) => {
        if (!accepted) return
        setCopied(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => { setCopied(false) }, 1500)
      })
      .catch(() => {
        // A refused clipboard is the host's answer, not an error this dialog
        // reports: the text stays on screen and selectable either way.
      })
  }, [text])
  return (
    <button type="button" className={css.copyButton} onClick={onCopy} aria-label={t('info.copy')}>
      {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
      <span>{copied ? t('info.copied') : t('info.copy')}</span>
    </button>
  )
}

/** A shell block with its own copy control. */
function CommandBlock({ commands, t }: { commands: readonly string[]; t: Translate }) {
  const text = commands.join('\n')
  return (
    <div className={css.commandBlock}>
      <pre className={css.commands}>{text}</pre>
      <CopyButton text={text} t={t} />
    </div>
  )
}

/** The role badge for one detection, rendered only for a role this dialog names. */
function TechRole({ role, t }: { role: string; t: Translate }) {
  const key = roleLabelKey(role)
  return key === undefined ? null : <span className={css.roleBadge}>{t(key)}</span>
}

/** One Tech Stack section: its detections, or the statement that it has none. */
function TechCategory({ label, entries, t }: {
  label: string
  entries: readonly ProjectTechnologyView[]
  t: Translate
}) {
  return (
    <div className={css.category}>
      <h4 className={css.categoryTitle}>{label}</h4>
      {entries.length === 0
        ? <div className={css.empty}>{t('info.notDetected')}</div>
        : (
          <ul className={css.techList}>
            {entries.map(entry => (
              <li key={entry.id} className={css.tech}>
                <span className={css.techName}>
                  {entry.name}
                  {entry.version !== undefined && <span className={css.techVersion}>{entry.version}</span>}
                </span>
                <span className={css.techMeta}>
                  <TechRole role={entry.role} t={t} />
                  <span className={css.evidence}>{t('info.evidence', { file: entry.evidence })}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}

/**
 * The Tech Stack half. A read that proved anything is rendered as it is; only
 * an empty one reaches the analysis, so a workspace whose root manifests
 * describe it never waits on a model request and never shows a stack the
 * model wrote.
 * @param props.detected - What the manifest read proved.
 * @param props.analysis - The analyzer's answer, once it has one.
 * @param props.analyzing - Whether an analysis is running now.
 * @param props.analysisError - Message of a refused analysis, rendered beside the empty statement.
 * @param props.t - the browser root's locale seat.
 * @returns the sections, the progress line, or the statement that nothing was found.
 */
function TechStack({ detected, analysis, analyzing, analysisError, t }: {
  detected: readonly ProjectTechnologyView[]
  analysis: ProjectAnalysisView | null
  analyzing: boolean
  analysisError: string | null
  t: Translate
}) {
  const entries = detected.length > 0 ? detected : analysis?.technologies ?? []
  if (entries.length === 0) {
    return (
      <>
        {analyzing
          ? (
            <div className={css.analyzing}>
              <span className={css.spinner} aria-hidden="true" />
              <span>{t('info.analyzing')}</span>
            </div>
          )
          : (
            <div className={css.empty}>
              {analysis === null ? t('info.noTechnologies') : t('info.analyzeEmpty')}
            </div>
          )}
        {analysisError !== null && <div className={css.error} role="alert">
          {t('info.analyzeFailed', { reason: analysisError })}
        </div>}
      </>
    )
  }
  return (
    <>
      {detected.length === 0 && analysis !== null && (
        <div className={css.analyzedBy}>
          {t('info.analyzedBy', {
            model: analysis.model,
            files: analysis.sampledFiles,
            when: stampOf(analysis.generatedAt),
          })}
        </div>
      )}
      {CATEGORIES.map(category => (
        <TechCategory
          key={category.id}
          label={t(category.label)}
          entries={entries.filter(entry => entry.category === category.id)}
          t={t}
        />
      ))}
    </>
  )
}

/** One prerequisite row: what the project asks for, and what the machine answered. */
function PrerequisiteRow({ entry, t }: { entry: ProjectPrerequisiteView; t: Translate }) {
  const expected = entry.constraint ?? t('info.prereq.anyVersion')
  const detail = entry.status === 'satisfied' && entry.detectedVersion !== undefined
    ? t('info.prereq.satisfied', { name: entry.name, version: entry.detectedVersion })
    : entry.status === 'mismatch' && entry.detectedVersion !== undefined
      ? t('info.prereq.mismatch', { name: entry.name, version: entry.detectedVersion, expected })
      : entry.status === 'missing'
        ? t('info.prereq.missing', { name: entry.name, expected })
        : t('info.prereq.unchecked', { name: entry.name, expected })
  return (
    <li className={clsx(css.prereq, css[entry.status])}>
      <span className={css.prereqIcon} aria-hidden="true">
        {entry.status === 'satisfied' ? <IconCheckOutline16 /> : <IconWarningOutline16 />}
      </span>
      <span className={css.prereqText}>{detail}</span>
      <span className={css.evidence}>{t('info.evidence', { file: entry.evidence })}</span>
    </li>
  )
}

/** One derived setup step: its title, its note, and the commands it runs. */
function SetupStep({ step, index, t }: { step: ProjectSetupStepView; index: number; t: Translate }) {
  return (
    <li className={css.step}>
      <div className={css.stepTitle}>{t('info.step', { n: index + 1, title: step.title })}</div>
      {step.note !== undefined && <div className={css.stepNote}>{step.note}</div>}
      {step.commands.length > 0 && <CommandBlock commands={step.commands} t={t} />}
    </li>
  )
}

/** The line above the setup half saying where its guidance came from. */
function sourceLabel(info: ProjectInfoView, t: Translate): string {
  const source = info.setup.source
  switch (source.kind) {
    case 'file':
      return t('info.setup.fromFile', { file: source.path })
    case 'readme':
      return t('info.setup.fromReadme', { file: source.path, heading: source.heading })
    default:
      return t('info.setup.derived')
  }
}

/**
 * The project-info dialog.
 * @param props.target - workspace to describe, or `null` while closed.
 * @param props.actions - the read verb.
 * @param props.onClose - close request (mask, Escape, or Close).
 * @param props.t - the browser root's locale seat.
 * @returns the dialog element (the Modal renders nothing while closed).
 */
export function ProjectInfoDialog({ target, actions, onClose, t }: {
  target: ProjectInfoTarget | null
  actions: ProjectInfoActions
  onClose: () => void
  t: Translate
}) {
  const [info, setInfo] = useState<ProjectInfoView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [analysis, setAnalysis] = useState<ProjectAnalysisView | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  // Supersedes a read still in flight when the dialog reopens on another
  // workspace, so a slow first read cannot overwrite the second one's answer.
  const readRef = useRef(0)
  // The slot rebuilds its inject face on every render, so `actions` is a new
  // object each time; reading it through a ref keeps it out of the effect's
  // dependencies, which would otherwise restart the read on every render.
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  const workspaceId = target?.workspaceId

  useEffect(() => {
    if (workspaceId === undefined) return
    const token = readRef.current + 1
    readRef.current = token
    setLoading(true)
    setInfo(null)
    setError(null)
    setAnalysis(null)
    setAnalyzing(false)
    setAnalysisError(null)
    actionsRef.current.read(workspaceId)
      .then((value) => {
        if (readRef.current !== token) return
        setInfo(value)
        setLoading(false)
        // The one case a read cannot answer: no manifest at the root proved
        // anything, which is what a monorepo looks like from up there.
        if (value.technologies.length > 0) return
        setAnalyzing(true)
        actionsRef.current.analyze(workspaceId)
          .then((derived) => {
            if (readRef.current !== token) return
            setAnalysis(derived)
            setAnalyzing(false)
          })
          .catch((cause: unknown) => {
            if (readRef.current !== token) return
            // A refused analysis leaves the read's own answer standing: the
            // dialog states that nothing was detected and why the wider
            // search did not happen, rather than replacing the whole dialog
            // with an error.
            setAnalysisError(messageOf(cause))
            setAnalyzing(false)
          })
      })
      .catch((cause: unknown) => {
        if (readRef.current !== token) return
        setError(messageOf(cause))
        setLoading(false)
      })
  }, [workspaceId])

  const sandbox = info?.executionTarget.kind === 'sandbox' ? info.executionTarget.sandboxName : undefined

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      closeLabel={t('close')}
      className={clsx(css.dialog)}
      title={t('info.title', { name: target?.title ?? '' })}
      description={t('info.description')}
      footer={<Button variant="outline" onClick={onClose}>{t('close')}</Button>}
    >
      {loading && <div className={css.stamp}>{t('info.loading')}</div>}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
      {info !== null && (
        <div className={css.body}>
          <div className={css.stamp}>
            {t('info.stamp', { when: stampOf(info.generatedAt) })}
            {sandbox !== undefined && <span className={css.sandbox}>{t('info.sandbox', { name: sandbox })}</span>}
          </div>

          {info.setup.quickStart !== '' && (
            <section className={css.section}>
              <h3 className={css.sectionTitle}>{t('info.quickStart')}</h3>
              <CommandBlock commands={info.setup.quickStart.split('\n')} t={t} />
            </section>
          )}

          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('info.techStack')}</h3>
            <TechStack
              detected={info.technologies}
              analysis={analysis}
              analyzing={analyzing}
              analysisError={analysisError}
              t={t}
            />
          </section>

          <section className={css.section}>
            <h3 className={css.sectionTitle}>{t('info.setup')}</h3>
            <div className={css.sourceLine}>{sourceLabel(info, t)}</div>

            <h4 className={css.categoryTitle}>{t('info.prerequisites')}</h4>
            {info.prerequisites.length === 0
              ? <div className={css.empty}>{t('info.noPrerequisites')}</div>
              : (
                <ul className={css.prereqList}>
                  {info.prerequisites.map(entry => <PrerequisiteRow key={entry.id} entry={entry} t={t} />)}
                </ul>
              )}

            {info.setup.document !== undefined && (
              <div className={css.document}>
                <MarkdownText text={info.setup.document} />
              </div>
            )}

            <h4 className={css.categoryTitle}>{t('info.steps')}</h4>
            <ol className={css.stepList}>
              {info.setup.steps.map((step, index) => (
                <SetupStep key={step.id} step={step} index={index} t={t} />
              ))}
            </ol>
          </section>
        </div>
      )}
    </Modal>
  )
}
