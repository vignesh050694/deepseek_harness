/**
 * The briefs each phase gives its model, and the pure builders that assemble
 * one phase's input from the story, the answers, and the repository.
 *
 * Every brief here is a DEFAULT for the matching `Config` field, not a fixed
 * string: what a deployment asks its planner or its reviewer to weigh is a
 * deployment's choice. What is fixed is the JSON each phase must answer with,
 * because the parse that follows is this package's own.
 *
 * No brief names a language, framework, test runner, or file layout. Every
 * such fact is read from the checked-out repository by the agent that needs
 * it, which is what keeps one pipeline correct for every repository a project
 * links.
 *
 * @module @deepseek-ai/dsh-story-run/src/prompts
 */

import type {
  ClarificationRound,
  StoryFindingSeverity,
  StoryPlan,
  StoryReview,
  StoryReviewFinding,
} from './types.ts'

/** The story fields every phase is given. */
export interface StoryBrief {
  /** The story title as the person wrote it. */
  readonly title: string
  /** The requirement text, empty when the story carries none. */
  readonly description: string
  /** Acceptance conditions, empty when the story carries none. */
  readonly acceptanceCriteria: string
  /** `owner/name` of the repository the work lands in. */
  readonly repository: string
  /** The branch the work is based on. */
  readonly baseBranch: string
}

/** What the clarification phase knows about the repository when it asks. */
export interface RepositoryContext {
  /** Top-level directory listing of the checkout. */
  readonly tree: string
  /** Opening of the repository's own README, empty when it has none. */
  readonly readme: string
  /** Recent commit subjects, newest first. */
  readonly commits: string
}

/** Default brief for the clarification phase. */
export const DEFAULT_CLARIFY_BRIEF = [
  'You are the intake analyst for a software delivery pipeline. You are given one story and the',
  'repository it will be implemented in. Decide what you genuinely do not know yet and cannot',
  'settle by reading the repository during planning.',
  '',
  'Ask only questions whose answers would change the implementation. A question whose answer you',
  'could find in the code is not a question for the requester — it is work for the planner. Never',
  'ask for information the story already states. Asking nothing is a valid and common answer.',
  '',
  'For each question choose the control that matches the decision: "single" when the options are',
  'mutually exclusive, "multiple" when several may apply together, and "text" when no useful set',
  'of options exists. Offer concrete options drawn from what the repository actually supports,',
  'never generic placeholders. Set allowCustom to true only where an answer outside your options',
  'is plausible; it must be false for a "text" control.',
].join('\n')

/** Default brief for the planning phase. */
export const DEFAULT_PLAN_BRIEF = [
  'You are the planner for a software delivery pipeline. The repository is checked out in your',
  'working directory and every command you run executes there.',
  '',
  'Read the code before proposing anything: find the modules, conventions, tests, and build',
  'commands this repository actually uses, and make the plan fit them rather than a generic',
  'structure. Confirm each file you intend to touch exists (or that its directory does).',
  '',
  'The plan must be executable by another agent with no further questions. Keep it to the work the',
  'story asks for; do not widen scope, and do not plan a deployment — this pipeline never deploys.',
].join('\n')

/** Default brief for the coding phase. */
export const DEFAULT_CODE_BRIEF = [
  'You are the implementer for a software delivery pipeline. The repository is checked out in your',
  'working directory on a sandbox machine and every command you run executes there.',
  '',
  'Implement the approved plan. Match the surrounding code in structure, naming, and comment',
  'density. Run this repository\'s own build and tests to verify your work and fix what you break;',
  'report failures you could not fix rather than deleting or weakening the test that caught them.',
  '',
  'Do not commit, push, open a pull request, or deploy: the pipeline owns those steps.',
].join('\n')

/** Default brief for the correctness review. */
export const DEFAULT_REVIEW_BRIEF = [
  'You are reviewing a change another agent just made in this repository, which is checked out in',
  'your working directory. Read the diff and the surrounding code.',
  '',
  'Report defects that are real: incorrect behavior, unhandled cases the surrounding code handles,',
  'broken contracts, and work the story asked for that is missing. Verify each finding against the',
  'code before reporting it. Style preferences are not findings.',
  '',
  'Reserve "blocker" for a defect that makes the change wrong or incomplete; only a blocker sends',
  'the work back for another pass.',
].join('\n')

/** Default brief for the adversarial review. */
export const DEFAULT_ADVERSARIAL_BRIEF = [
  'You are the adversarial reviewer. A previous review has already looked for ordinary defects, so',
  'do not repeat it. Your job is to find the inputs, states, and sequences under which this change',
  'fails: boundaries, empty and oversized values, concurrency and re-entry, partial failure and',
  'retry, untrusted input reaching a privileged operation, and assumptions the change makes about',
  'data it does not control.',
  '',
  'For each finding, state the concrete path that reaches the failure. A weakness you cannot',
  'demonstrate a path to is not a finding.',
].join('\n')

/** The JSON contract the clarification request must answer with. */
export const CLARIFY_OUTPUT_CONTRACT = [
  'Answer with one JSON object and nothing else, in a ```json fenced block:',
  '{"questions":[{"id":"kebab-case-id","prompt":"...","rationale":"...",',
  '"control":{"kind":"single|multiple","options":[{"id":"...","label":"...","detail":"..."}]}',
  ' or {"kind":"text","placeholder":"..."},"allowCustom":false}]}',
  'Use an empty questions array when nothing needs clarifying. Ask at most the number of questions',
  'stated above.',
].join('\n')

/** The JSON contract the planning phase must finish with. */
export const PLAN_OUTPUT_CONTRACT = [
  'When your plan is complete, write it as Markdown, then finish your reply with one JSON object',
  'in a ```json fenced block:',
  '{"summary":"one paragraph","steps":[{"id":"step-1","title":"...","detail":"...",',
  '"files":["repo/relative/path"]}]}',
].join('\n')

/** The JSON contract a fix pass must finish with. */
export const FIX_OUTPUT_CONTRACT = [
  'When you are done, finish your reply with one JSON object in a ```json fenced block that accounts',
  'for EVERY finding you were given:',
  '{"fixed":[{"findingId":"finding-1","note":"what you changed and where"}],',
  '"unresolved":[{"findingId":"finding-2","note":"why you did not change it"}]}',
  'A finding you leave out of both lists reads as unaccounted for. Say plainly when you disagree with',
  'a finding — a reasoned refusal is a valid outcome and more useful than a change you do not believe in.',
].join('\n')

/** The JSON contract each review must finish with. */
export const REVIEW_OUTPUT_CONTRACT = [
  'Finish your reply with one JSON object in a ```json fenced block:',
  '{"verdict":"approved|changes-requested","findings":[{"id":"finding-1",',
  '"severity":"blocker|major|minor","file":"repo/relative/path","line":12,',
  '"summary":"one sentence","detail":"the reasoning and the failure it predicts"}]}',
  'Use an empty findings array and "approved" when you found nothing.',
].join('\n')

/** Render the story fields as the block every phase opens with. */
function storyBlock(story: StoryBrief): string {
  return [
    '## Story',
    `Title: ${story.title}`,
    `Repository: ${story.repository} (base branch ${story.baseBranch})`,
    '',
    '### Requirement',
    story.description.length > 0 ? story.description : '(none supplied)',
    '',
    '### Acceptance criteria',
    story.acceptanceCriteria.length > 0 ? story.acceptanceCriteria : '(none supplied)',
  ].join('\n')
}

/**
 * Render every answered clarification round as the record later phases read.
 * @param rounds - the run's rounds, in order.
 * @returns the rendered block, or an empty string when nothing was answered.
 */
export function renderClarifications(rounds: readonly ClarificationRound[]): string {
  const answered = rounds.filter(round => round.answers !== undefined)
  if (answered.length === 0) return ''
  const lines: string[] = ['## Answers from the requester']
  for (const round of answered) {
    for (const question of round.questions) {
      const answer = round.answers?.find(item => item.questionId === question.id)
      if (answer === undefined) continue
      const labels = answer.selected
        .map((id) => {
          if (question.control.kind === 'text') return id
          return question.control.options.find(option => option.id === id)?.label ?? id
        })
      const parts = [...labels, ...answer.text === undefined || answer.text.length === 0 ? [] : [answer.text]]
      lines.push(`- ${question.prompt}`)
      lines.push(`  ${parts.length > 0 ? parts.join('; ') : '(no answer given)'}`)
    }
  }
  return lines.join('\n')
}

/**
 * Assemble the clarification request.
 * @param brief - the deployment's clarification brief.
 * @param story - the story being run.
 * @param repository - what has been read off the checkout so far.
 * @param previous - earlier rounds, whose answers narrow this one.
 * @param maxQuestions - ceiling on questions this round may ask.
 * @returns the user message text for the auxiliary request.
 */
export function buildClarifyPrompt(
  brief: string,
  story: StoryBrief,
  repository: RepositoryContext,
  previous: readonly ClarificationRound[],
  maxQuestions: number,
): string {
  const answers = renderClarifications(previous)
  return [
    brief,
    '',
    `Ask at most ${String(maxQuestions)} questions.`,
    '',
    storyBlock(story),
    '',
    '## Repository',
    '### Top-level entries',
    repository.tree.length > 0 ? repository.tree : '(empty)',
    '',
    '### README (opening)',
    repository.readme.length > 0 ? repository.readme : '(none)',
    '',
    '### Recent commits',
    repository.commits.length > 0 ? repository.commits : '(none)',
    ...answers.length > 0
      ? [
        '',
        answers,
        '',
        'These answers are settled. Ask ONLY about something they left genuinely open that still changes',
        'the implementation. Rounds are not a quota to fill: if the answers above resolved everything, or',
        'what remains is a decision you can reasonably make while planning, return an empty questions',
        'array. A second round of questions the requester could not meaningfully act on is worse than no',
        'second round.',
      ]
      : [],
    '',
    CLARIFY_OUTPUT_CONTRACT,
  ].join('\n')
}

/**
 * Assemble the planning agent's task.
 * @param brief - the deployment's planning brief.
 * @param story - the story being run.
 * @param rounds - the answered clarification rounds.
 * @returns the prompt text for the planning agent.
 */
export function buildPlanPrompt(
  brief: string,
  story: StoryBrief,
  rounds: readonly ClarificationRound[],
): string {
  const answers = renderClarifications(rounds)
  return [
    brief,
    '',
    storyBlock(story),
    ...answers.length > 0 ? ['', answers] : [],
    '',
    PLAN_OUTPUT_CONTRACT,
  ].join('\n')
}

/**
 * Assemble the coding agent's task.
 * @param brief - the deployment's coding brief.
 * @param story - the story being run.
 * @param rounds - the answered clarification rounds.
 * @param plan - the plan to implement.
 * @returns the prompt text for the coding agent.
 */
export function buildCodePrompt(
  brief: string,
  story: StoryBrief,
  rounds: readonly ClarificationRound[],
  plan: StoryPlan,
): string {
  const answers = renderClarifications(rounds)
  return [
    brief,
    '',
    storyBlock(story),
    ...answers.length > 0 ? ['', answers] : [],
    '',
    '## Approved plan',
    plan.markdown,
  ].join('\n')
}

/**
 * Assemble one review agent's task.
 * @param brief - the deployment's brief for this review.
 * @param story - the story being run.
 * @param plan - the plan the change was written against.
 * @param diff - the unified diff under review.
 * @returns the prompt text for the reviewing agent.
 */
export function buildReviewPrompt(
  brief: string,
  story: StoryBrief,
  plan: StoryPlan,
  diff: string,
): string {
  return [
    brief,
    '',
    storyBlock(story),
    '',
    '## Plan the change was written against',
    plan.summary,
    '',
    '## Diff under review',
    '```diff',
    diff.length > 0 ? diff : '(the change is empty)',
    '```',
    '',
    REVIEW_OUTPUT_CONTRACT,
  ].join('\n')
}

/**
 * Assemble the follow-up task that sends blocking findings back for a fix.
 * @param findings - the blocking findings from the completed reviews.
 * @returns the prompt text for the coding agent's next pass.
 */
export function buildFixPrompt(findings: readonly StoryReviewFinding[]): string {
  return [
    'The reviews found defects in your change. Address every one of them in place, then re-run this',
    'repository\'s build and tests. Do not commit, push, or open a pull request.',
    '',
    '## Findings to address',
    ...findings.map(finding => [
      `### [${finding.id}] (${finding.severity}) ${finding.summary}`,
      finding.file === undefined
        ? ''
        : `Location: ${finding.file}${finding.line === undefined ? '' : `:${String(finding.line)}`}`,
      finding.detail,
    ].filter(line => line.length > 0).join('\n')),
    '',
    FIX_OUTPUT_CONTRACT,
  ].join('\n')
}

/** How the three severities rank, lowest first. */
const SEVERITY_RANK: Readonly<Record<StoryFindingSeverity, number>> = {
  minor: 0,
  major: 1,
  blocker: 2,
}

/**
 * The findings of one run's reviews that meet a severity threshold, and
 * therefore send the work back for another pass.
 *
 * A threshold rather than a fixed `blocker` test: whether a `minor` defect is
 * worth another pass is a deployment's judgement, not this package's. What is
 * fixed is that the choice is explicit.
 * @param reviews - the run's completed reviews.
 * @param threshold - the lowest severity that earns another pass.
 * @param pass - only findings from this pass; omitted takes every pass.
 * @returns the qualifying findings, in review order.
 */
export function findingsToFix(
  reviews: readonly StoryReview[],
  threshold: StoryFindingSeverity,
  pass?: number,
): readonly StoryReviewFinding[] {
  const floor = SEVERITY_RANK[threshold]
  return reviews
    .filter(review => pass === undefined || review.pass === pass)
    .flatMap(review => review.findings.filter(finding => SEVERITY_RANK[finding.severity] >= floor))
}

/**
 * Extract the JSON object a phase's answer ends with. The model is asked for a
 * fenced block, so that is tried first; a bare object is accepted too, because
 * refusing an otherwise-correct answer over its fence would waste a whole
 * phase.
 * @param text - the model's reply.
 * @returns the parsed value, or undefined when the reply carries no JSON object.
 */
export function extractJson(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)]
    .map(match => match[1])
    .filter((body): body is string => body !== undefined)
  const candidates = [...fenced.reverse(), ...bareObjects(text)]
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // A candidate that does not parse is not the answer's JSON; the next one
      // may be. Nothing else can distinguish them without parsing.
    }
  }
  return undefined
}

/** Every balanced top-level `{…}` span in the text, last first. */
function bareObjects(text: string): readonly string[] {
  const spans: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') {
      if (depth === 0) start = index
      depth++
    } else if (char === '}') {
      depth--
      if (depth === 0 && start >= 0) spans.push(text.slice(start, index + 1))
      if (depth < 0) depth = 0
    }
  }
  return spans.reverse()
}
