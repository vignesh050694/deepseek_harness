/**
 * StoryClarifyTab: the clarification round a run is parked on, and the record
 * of the rounds already answered.
 *
 * Each question renders as the control the model chose for it — a radio group
 * for an exclusive decision, checkboxes for a combinable one, a text input
 * where no useful option set exists — plus an "Other" field where the model
 * said an answer outside its options was plausible. Nothing here decides what
 * to ask or how; the run's record does.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/StoryClarifyTab
 */

import { useMemo, useState } from 'react'
import type {
  ClarificationRound,
  StoryAnswer,
  StoryQuestion,
  StoryRun,
} from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunActionResult } from './slots.ts'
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
          This story has no run yet. Start one from the board to have the agent read the
          requirement and ask what it needs.
        </p>
      </div>
    )
  }

  const complete = open !== undefined
    && open.questions.every(question => isAnswered(question, draftFor(question.id)))

  return (
    <div className={css.tabContent}>
      {open !== undefined && (
        <section className={css.planSection}>
          <div className={css.planHeader}>
            <h3 className={css.planTitle}>{`Clarification round ${String(open.round)}`}</h3>
            <p className={css.planSubtitle}>
              The agent read the requirement and the repository, and needs these answers before it
              plans.
            </p>
          </div>

          <div className={css.clarifyList}>
            {open.questions.map(question => (
              <QuestionCard
                key={question.id}
                question={question}
                draft={draftFor(question.id)}
                onChange={(next) => { setDraft(question.id, next) }}
              />
            ))}
          </div>

          {error !== undefined && <p className={css.clarifyError}>{error}</p>}

          <button
            type="button"
            className={css.approvedBtn}
            disabled={submitting || !complete}
            onClick={() => { void handleSubmit(open) }}
          >
            {submitting ? 'Submitting…' : complete ? 'Submit answers' : 'Answer every question to continue'}
          </button>
        </section>
      )}

      {answered.length > 0 && (
        <section className={css.planSection}>
          <div className={css.planHeader}>
            <h3 className={css.planTitle}>Answered</h3>
          </div>
          {answered.map(round => (
            <div key={round.round} className={css.phaseCard}>
              <div className={css.phaseCardHeader}>
                <span className={css.phaseName}>{`Round ${String(round.round)}`}</span>
              </div>
              {round.questions.map((question) => {
                const answer = round.answers?.find(item => item.questionId === question.id)
                return (
                  <div key={question.id} className={css.checkItem}>
                    <span className={css.checkDesc}>{question.prompt}</span>
                    <span className={css.sectionText}>{describeAnswer(question, answer)}</span>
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
  return parts.length > 0 ? parts.join('; ') : '(no answer given)'
}

/** Props of one question card. */
interface QuestionCardProps {
  question: StoryQuestion
  draft: Draft
  onChange: (draft: Draft) => void
}

/** One question with the control the model chose for it. */
function QuestionCard({ question, draft, onChange }: QuestionCardProps) {
  const control = question.control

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
    <div className={css.clarifyCard}>
      <p className={css.clarifyPrompt}>{question.prompt}</p>
      {question.rationale !== undefined && (
        <p className={css.clarifyRationale}>{question.rationale}</p>
      )}

      {control.kind === 'text'
        ? (
          <input
            type="text"
            className={css.chatInput}
            placeholder={control.placeholder ?? 'Type your answer'}
            value={draft.text}
            onChange={(event) => { onChange({ ...draft, text: event.target.value }) }}
          />
        )
        : (
          <div className={css.clarifyOptions}>
            {control.options.map(option => (
              <label key={option.id} className={css.clarifyOption}>
                <input
                  type={control.kind === 'single' ? 'radio' : 'checkbox'}
                  name={question.id}
                  checked={draft.selected.includes(option.id)}
                  onChange={() => { toggle(option.id) }}
                />
                <span className={css.clarifyOptionLabel}>
                  {option.label}
                  {option.detail !== undefined && (
                    <span className={css.clarifyOptionDetail}>{option.detail}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}

      {question.allowCustom && control.kind !== 'text' && (
        <input
          type="text"
          className={css.chatInput}
          placeholder="Other — describe it in your own words"
          value={draft.text}
          onChange={(event) => { onChange({ ...draft, text: event.target.value }) }}
        />
      )}
    </div>
  )
}
