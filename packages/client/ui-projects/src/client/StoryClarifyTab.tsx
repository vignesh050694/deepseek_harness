/**
 * StoryClarifyTab: the clarification round a run is parked on, and the record
 * of the rounds already answered.
 *
 * Each question renders as the control the model chose for it — a radio group
 * for an exclusive decision, checkboxes for a combinable one, a text input
 * where no useful option set exists — plus an "Other" field where the model
 * said an answer outside its options was plausible. Nothing here decides what
 * to ask or how many rounds there are; the run's record does.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryClarifyTab
 */

import { useMemo, useState } from 'react'
import clsx from 'clsx'
import type {
  ClarificationRound,
  StoryAnswer,
  StoryQuestion,
  StoryRun,
} from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunActionResult } from './slots.ts'
import { WorkingStrip } from './WorkingStrip.tsx'
import css from './StoryWorkspace.module.css'

/** Props of the clarification surface. */
export interface StoryClarifyTabProps {
  /** The run whose rounds are shown, absent before one is started. */
  run: StoryRun | undefined
  /** Submits the answers to the open round. */
  onAnswer: (round: number, answers: readonly StoryAnswer[]) => Promise<StoryRunActionResult>
}

/** One question's in-progress answer. */
interface Draft {
  selected: string[]
  text: string
}

/** The empty draft for one question. */
function emptyDraft(): Draft {
  return { selected: [], text: '' }
}

/** Whether a draft says anything at all. */
function isAnswered(question: StoryQuestion, draft: Draft): boolean {
  if (question.control.kind === 'text') return draft.text.trim().length > 0
  return draft.selected.length > 0 || draft.text.trim().length > 0
}

/** Turn the drafts into the answers the host stores. */
function toAnswers(questions: readonly StoryQuestion[], drafts: Record<string, Draft>): StoryAnswer[] {
  return questions.map((question) => {
    const draft = drafts[question.id] ?? emptyDraft()
    const text = draft.text.trim()
    return {
      questionId: question.id,
      selected: question.control.kind === 'text' ? [] : draft.selected,
      ...text.length > 0 ? { text } : {},
    }
  })
}

/**
 * The clarification tab.
 * @param props - the run and the answer verb.
 * @returns the open round's form, or the answered record.
 */
export function StoryClarifyTab({ run, onAnswer }: StoryClarifyTabProps) {
  const open = useMemo(
    () => run?.clarifications.find(round => round.answers === undefined),
    [run],
  )
  const answered = useMemo(
    () => (run?.clarifications ?? []).filter(round => round.answers !== undefined),
    [run],
  )

  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const draftFor = (id: string): Draft => drafts[id] ?? emptyDraft()
  const setDraft = (id: string, next: Draft): void => {
    setDrafts(previous => ({ ...previous, [id]: next }))
  }

  const handleSubmit = async (round: ClarificationRound): Promise<void> => {
    setSubmitting(true)
    setError(undefined)
    const result = await onAnswer(round.round, toAnswers(round.questions, drafts))
    setSubmitting(false)
    if (result.ok) {
      setDrafts({})
      return
    }
    setError(result.error.message)
  }

  if (run === undefined) {
    return (
      <div className={css.tabContent}>
        <p className={css.sectionText}>
          This story has no run yet. Start one to have the agent read the requirement and the
          repository, then ask what it genuinely cannot settle from the code.
        </p>
      </div>
    )
  }

  const done = open === undefined
    ? 0
    : open.questions.filter(question => isAnswered(question, draftFor(question.id))).length
  const complete = open !== undefined && done === open.questions.length

  return (
    <div className={css.tabContent}>
      <WorkingStrip run={run} label="Deciding what to ask" />

      {open !== undefined && (
        <>
          <header className={css.cqHead}>
            <div className={css.cqRoundChip}>
              Round
              <span className={css.cqRoundNum}>{open.round}</span>
            </div>
            <div className={css.cqHeadText}>
              <h3 className={css.cqTitle}>
                {`${String(open.questions.length)} question${open.questions.length === 1 ? '' : 's'} before it plans`}
              </h3>
              <p className={css.cqSubtitle}>
                The agent read your requirement and the checked-out repository. It asks only what it
                cannot settle from the code — a round is not a quota, so some runs ask once and some
                not at all.
              </p>
            </div>
          </header>

          <div className={css.cqList}>
            {open.questions.map((question, index) => (
              <QuestionCard
                key={question.id}
                index={index + 1}
                question={question}
                draft={draftFor(question.id)}
                onChange={(next) => { setDraft(question.id, next) }}
              />
            ))}
          </div>

          {error !== undefined && <p className={css.clarifyError}>{error}</p>}

          <div className={css.cqFooter}>
            <span className={clsx(css.cqProgress, complete && css.cqProgressReady)}>
              {`${String(done)} of ${String(open.questions.length)} answered`}
            </span>
            <button
              type="button"
              className={css.cqSubmit}
              disabled={submitting || !complete}
              onClick={() => { void handleSubmit(open) }}
            >
              {submitting ? 'Submitting…' : 'Submit answers'}
            </button>
          </div>
        </>
      )}

      {answered.length > 0 && (
        <section className={css.planSection}>
          <div className={css.planHeader}>
            <h3 className={css.planTitle}>Answered</h3>
          </div>
          {answered.map(round => (
            <div key={round.round} className={css.cqAnswered}>
              <div className={css.cqAnsweredHead}>
                <span className={css.cqAnsweredRound}>{`Round ${String(round.round)}`}</span>
                <span className={css.feedCount}>
                  {`${String(round.questions.length)} question${round.questions.length === 1 ? '' : 's'}`}
                </span>
              </div>
              {round.questions.map((question) => {
                const answer = round.answers?.find(item => item.questionId === question.id)
                return (
                  <div key={question.id} className={css.cqAnsweredRow}>
                    <p className={css.cqAnsweredQ}>{question.prompt}</p>
                    <p className={css.cqAnsweredA}>{describeAnswer(question, answer)}</p>
                  </div>
                )
              })}
            </div>
          ))}
        </section>
      )}

      {open === undefined && answered.length === 0 && (
        <p className={css.sectionText}>
          {run.phase === 'clarifying'
            ? 'The agent is reading the checkout to decide what it needs to ask.'
            : 'The agent asked nothing: it judged the requirement clear enough to plan against the '
              + 'repository directly.'}
        </p>
      )}
    </div>
  )
}

/** Render one answer as the labels the person actually chose. */
function describeAnswer(question: StoryQuestion, answer: StoryAnswer | undefined): string {
  if (answer === undefined) return '(unanswered)'
  const labels = question.control.kind === 'text'
    ? []
    : answer.selected.map(id => question.control.kind === 'text'
      ? id
      : question.control.options.find(option => option.id === id)?.label ?? id)
  const parts = [...labels, ...answer.text === undefined || answer.text.length === 0 ? [] : [answer.text]]
  return parts.length > 0 ? parts.join(' · ') : '(no answer given)'
}

/** Props of one question card. */
interface QuestionCardProps {
  index: number
  question: StoryQuestion
  draft: Draft
  onChange: (draft: Draft) => void
}

/** One question with the control the model chose for it. */
function QuestionCard({ index, question, draft, onChange }: QuestionCardProps) {
  const control = question.control
  const answered = isAnswered(question, draft)

  const toggle = (optionId: string): void => {
    if (control.kind === 'single') {
      onChange({ ...draft, selected: [optionId] })
      return
    }
    const selected = draft.selected.includes(optionId)
      ? draft.selected.filter(id => id !== optionId)
      : [...draft.selected, optionId]
    onChange({ ...draft, selected })
  }

  return (
    <div className={clsx(css.cqCard, answered && css.cqCardAnswered)}>
      <div className={css.cqCardTop}>
        <span className={clsx(css.cqIndex, answered && css.cqIndexAnswered)}>
          {answered ? '✓' : String(index)}
        </span>
        <div className={css.cqPromptText}>
          <p className={css.cqPrompt}>{question.prompt}</p>
          {question.rationale !== undefined && (
            <p className={css.cqWhy}>{question.rationale}</p>
          )}
        </div>
      </div>

      {control.kind === 'text'
        ? (
          <div className={css.cqOtherWrap}>
            <input
              type="text"
              className={css.cqInput}
              placeholder={control.placeholder ?? 'Type your answer'}
              value={draft.text}
              onChange={(event) => { onChange({ ...draft, text: event.target.value }) }}
            />
          </div>
        )
        : (
          <div className={css.cqOptions}>
            {control.options.map(option => (
              <label
                key={option.id}
                className={clsx(css.cqOption, draft.selected.includes(option.id) && css.cqOptionPicked)}
              >
                <input
                  type={control.kind === 'single' ? 'radio' : 'checkbox'}
                  name={question.id}
                  checked={draft.selected.includes(option.id)}
                  onChange={() => { toggle(option.id) }}
                />
                <span className={css.cqOptionText}>
                  <span className={css.cqOptionLabel}>{option.label}</span>
                  {option.detail !== undefined && (
                    <span className={css.cqOptionDetail}>{option.detail}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}

      {question.allowCustom && control.kind !== 'text' && (
        <div className={css.cqOtherWrap}>
          <label className={css.cqOtherLabel}>Or answer in your own words</label>
          <input
            type="text"
            className={css.cqInput}
            placeholder="Something other than the options above"
            value={draft.text}
            onChange={(event) => { onChange({ ...draft, text: event.target.value }) }}
          />
        </div>
      )}
    </div>
  )
}
