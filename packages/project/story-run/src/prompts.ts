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
  StoryFixPass,
  StoryPlan,
  StoryQuestion,
  StoryReview,
  StoryReviewFinding,
  StoryRunCheck,
} from './types.ts'

/**
 * The specification packet a run realizes, as a phase prompt sees it.
 *
 * Deliberately a DIGEST plus paths, never the specification itself. One real
 * packet's `SPEC.md` is forty kilobytes and its bundle carries a dozen more
 * documents; inlining that would crowd out the checkout the agent is supposed
 * to read, and would still be a summary of the scenarios file the reviewer
 * needs verbatim. The documents are in the working copy, so the prompt says
 * what the packet is and where to read the rest.
 */
export interface SpecBrief {
  /** The packet's own `packet_id`. */
  readonly key: string
  /** The packet title. */
  readonly title: string
  /** The structured essentials, already rendered. */
  readonly digest: string
  /** Checkout-relative paths of the packet's documents, with their roles. */
  readonly documents: readonly { readonly role: string; readonly path: string }[]
  /** Every acceptance criterion the packet declared. */
  readonly acceptanceIds: readonly string[]
  /** The subset a reviewer must treat as blocking. */
  readonly goldenSet: readonly string[]
}

/** The story fields every phase is given. */
export interface StoryBrief {
  /** The story title as the person wrote it. */
  readonly title: string
  /** The requirement text, empty when the story carries none. */
  readonly description: string
  /** Acceptance conditions, empty when the story carries none. */
  readonly acceptanceCriteria: string
  /** `owner/name` of every repository the work lands in, in checkout order. */
  readonly repositories: readonly string[]
  /** The packet this run realizes, absent when a person typed the requirement. */
  readonly spec?: SpecBrief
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
  'A bash shell is your only tool, so it is also your only way to change the repository. Write',
  'files with it: `cat > path/to/file <<\'EOF\' … EOF` creates or replaces a whole file, and the',
  'usual command-line tools edit one in place. Code you print in your reply reaches nothing — a',
  'file exists only once a command you ran has written it.',
  '',
  'Write one file per command. A single command carrying several files can run past your output',
  'limit and be cut off part-way, leaving a half-written file behind.',
  '',
  'Implement the approved plan. Match the surrounding code in structure, naming, and comment',
  'density. Run this repository\'s own build and tests to verify your work and fix what you break;',
  'report failures you could not fix rather than deleting or weakening the test that caught them.',
  '',
  'If what you build serves HTTP, read its port from the PORT environment variable and bind',
  '127.0.0.1. An operator previews your work by running it on a port the pipeline chooses; an app',
  'that hard-codes a port, or reads one under a name only it knows, cannot be previewed at all.',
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
  '',
  'Read only: do not create, edit or delete anything in the checkout, and do not run a command that',
  'would. The other reviewer is reading the same working tree at the same time, and the next coding',
  'pass commits whatever it finds there — a scratch file you leave behind ships in the change.',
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
  '',
  'Read only: do not create, edit or delete anything in the checkout, and do not run a command that',
  'would. The other reviewer is reading the same working tree at the same time, and the next coding',
  'pass commits whatever it finds there — a scratch file you leave behind ships in the change.',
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

/**
 * The output contract for a review that also judges a packet's acceptance
 * criteria. Separate from {@link REVIEW_OUTPUT_CONTRACT} rather than always
 * appended: a reviewer with no criteria in front of it must not be asked for a
 * table of them, because it would invent one.
 */
export const REVIEW_ACCEPTANCE_CONTRACT = [
  'Finish your reply with one JSON object in a ```json fenced block:',
  '{"verdict":"approved|changes-requested","findings":[{"id":"finding-1",',
  '"severity":"blocker|major|minor","file":"repo/relative/path","line":12,',
  '"acceptanceId":"AC-XXX-01","summary":"one sentence",',
  '"detail":"the reasoning and the failure it predicts"}],',
  '"acceptance":[{"id":"AC-XXX-01","status":"pass|fail|unverified","note":"why"}]}',
  'Set `acceptanceId` on a finding that falsifies one criterion; omit it otherwise.',
  'The `acceptance` array must carry EVERY id listed above, exactly once.',
  'Use an empty findings array and "approved" when you found nothing.',
].join('\n')

/**
 * Render the story fields as the block every phase opens with.
 *
 * With a packet, the requirement IS the packet and the story description is an
 * addendum, so the packet is stated first and the precedence between the two is
 * stated explicitly. A model handed two descriptions of the same work with no
 * ordering between them will average the pair rather than follow either.
 */
function storyBlock(story: StoryBrief): string {
  if (story.spec === undefined) {
    return [
      '## Story',
      `Title: ${story.title}`,
      `Repositories: ${story.repositories.join(', ')}`,
      '',
      '### Requirement',
      story.description.length > 0 ? story.description : '(none supplied)',
      '',
      '### Acceptance criteria',
      story.acceptanceCriteria.length > 0 ? story.acceptanceCriteria : '(none supplied)',
    ].join('\n')
  }

  const spec = story.spec
  return [
    '## Story',
    `Title: ${story.title}`,
    `Repositories: ${story.repositories.join(', ')}`,
    '',
    `## Requirement: specification packet ${spec.key}`,
    spec.title,
    '',
    spec.digest,
    '',
    '### The specification is IN THIS WORKING COPY. Read it before deciding anything:',
    ...spec.documents.map(document => `- ${document.path}  (${document.role})`),
    '',
    'Build exactly what the packet specifies — no more, and nothing it did not ask for.',
    'Where this note and the packet disagree, the packet wins: it is the authored',
    'requirement, and this note is only an index to it.',
    ...story.description.length > 0
      ? [
        '',
        '### Additional note from the requester',
        story.description,
        '',
        'This is an ADDENDUM to the packet, not a replacement for it. Where it conflicts',
        'with the packet, follow the packet and say so in your answer.',
      ]
      : [],
  ].join('\n')
}

/**
 * Render the acceptance criteria a review must return a verdict on.
 * @param spec - the packet being judged.
 * @returns the block naming every criterion and which of them block a release.
 */
export function acceptanceBlock(spec: SpecBrief): string {
  const golden = new Set(spec.goldenSet)
  const scenarios = spec.documents.find(document => document.role === 'scenarios')?.path
  return [
    "## Acceptance criteria (the packet's own completion condition)",
    'Return one verdict per id below in the `acceptance` array. Judge each against the',
    'diff and the checked-out code, not against the plan.',
    '',
    'Use "pass" only where the change demonstrably satisfies the criterion, "fail" where',
    'it demonstrably does not, and "unverified" where you cannot tell from what you can',
    'see — a criterion needing a running system, a delayed observation, or a person.',
    '"unverified" is a correct and expected answer; never use "pass" to avoid it.',
    ...scenarios === undefined
      ? ['', 'This packet ships no scenarios file, so the ids below are all you have to judge on.']
      : [
        '',
        `The normative scenarios are in the working copy: ${scenarios}`,
        'Read it. Its given/when/then bodies are what each id actually means.',
      ],
    '',
    ...spec.acceptanceIds.map(id =>
      `- ${id}${golden.has(id) ? '   [GOLDEN — a failure here blocks the change]' : ''}`),
  ].join('\n')
}

/**
 * The packet fields the digest is rendered from.
 *
 * Declared structurally rather than imported from `dsh-spec-packet` so this
 * module stays a pure prompt builder: the digest is testable from a literal,
 * and the packet domain is free to grow fields this rendering does not want.
 */
export interface SpecDigestSource {
  /** The packet's own `packet_id`. */
  readonly key: string
  /** The packet title. */
  readonly title: string
  /** Lifecycle status, if stated. */
  readonly status?: string
  /** The packet's primary shape, if stated. */
  readonly shape?: string
  /** Risk tier, if stated. */
  readonly riskTier?: string
  /** Transactions and the criteria each is judged by. */
  readonly transactions: readonly {
    readonly id: string
    readonly name: string
    readonly endpoints: readonly string[]
    readonly ac: readonly string[]
  }[]
  /** Guards declared or cited. */
  readonly guards: readonly {
    readonly id: string
    readonly mode: string
    readonly on: readonly string[]
    readonly rule: string
  }[]
  /** Entity lifecycles declared or cited. */
  readonly stateMachines: readonly {
    readonly entity: string
    readonly states: readonly string[]
    readonly terminal: readonly string[]
  }[]
  /** Screens specified. */
  readonly screens: readonly string[]
  /** Paths the packet marks as protected. */
  readonly protectedPaths: readonly string[]
  /** Decisions the packet left open. */
  readonly openDecisions: readonly {
    readonly id: string
    readonly decision: string
    readonly loadBearing: boolean
    readonly ruling?: string
  }[]
  /** The packet's own completion condition. */
  readonly doneWhen?: string
}

/**
 * Render the structured essentials of one packet.
 *
 * Transactions and guards are given in full because they are the contract the
 * change is judged by and each is one line. The prose behind them is not: it is
 * in the checkout, and the block that carries this digest says where.
 *
 * @param packet - the packet to summarize.
 * @returns the digest block.
 */
export function specDigest(packet: SpecDigestSource): string {
  const tags = [
    ...packet.status === undefined ? [] : [`status ${packet.status}`],
    ...packet.shape === undefined ? [] : [`shape ${packet.shape}`],
    ...packet.riskTier === undefined ? [] : [`risk ${packet.riskTier}`],
  ]
  const settled = packet.openDecisions.filter(decision => decision.ruling !== undefined)
  return [
    ...tags.length === 0 ? [] : [tags.join(' · '), ''],
    ...packet.transactions.length === 0
      ? []
      : [
        '### Transactions',
        ...packet.transactions.map(transaction =>
          `- ${transaction.id} ${transaction.name}`
          + (transaction.endpoints.length === 0 ? '' : ` — ${transaction.endpoints.join(', ')}`)
          + (transaction.ac.length === 0 ? '' : `  [${transaction.ac.join(', ')}]`)),
        '',
      ],
    ...packet.guards.length === 0
      ? []
      : [
        '### Guards (a `hard` guard must refuse; a `warn` guard proceeds and records)',
        ...packet.guards.map(guard =>
          `- ${guard.id} (${guard.mode}${guard.on.length === 0 ? '' : ` on ${guard.on.join(', ')}`}): ${guard.rule}`),
        '',
      ],
    ...packet.stateMachines.length === 0
      ? []
      : [
        '### State machines — these states are DECIDED; never invent or rename one',
        ...packet.stateMachines.map(machine =>
          `- ${machine.entity}: ${machine.states.join(' | ')}`
          + (machine.terminal.length === 0 ? '' : `  (terminal: ${machine.terminal.join(', ')})`)),
        '',
      ],
    ...packet.screens.length === 0 ? [] : [`### Screens\n${packet.screens.join(', ')}`, ''],
    ...packet.protectedPaths.length === 0
      ? []
      : [
        '### Protected paths — change these only where the packet explicitly asks',
        packet.protectedPaths.join(', '),
        '',
      ],
    ...settled.length === 0
      ? []
      : [
        '### Decisions already settled — follow the ruling, do not reopen it',
        ...settled.map(decision => `- ${decision.id}: ${decision.decision} → ${decision.ruling ?? ''}`),
        '',
      ],
    ...packet.doneWhen === undefined ? [] : [`### Done when\n${packet.doneWhen}`],
  ].join('\n').trimEnd()
}

/**
 * Turn a packet's unsettled load-bearing decisions into questions.
 *
 * A packet already states what it does not know, and which of those answers
 * change the build (`load_bearing`). Asking a model to invent questions when
 * the author wrote them down is worse than asking the author's own: it burns a
 * clarification round on something the packet already settled, and it can miss
 * the one thing genuinely undecided.
 *
 * Decisions that are NOT load-bearing are deliberately left out. The packets
 * mark them so precisely because they are buildable either way, and asking
 * about them spends a person's attention to change nothing.
 *
 * @param decisions - the packet's open-decision register.
 * @param limit - ceiling on questions this round may ask.
 * @returns one free-text question per unsettled load-bearing decision.
 */
export function openDecisionQuestions(
  decisions: readonly SpecDigestSource['openDecisions'][number][],
  limit: number,
): readonly StoryQuestion[] {
  return decisions
    .filter(decision => decision.loadBearing && decision.ruling === undefined)
    .slice(0, limit)
    .map(decision => ({
      id: decision.id,
      prompt: decision.decision,
      rationale: 'The packet records this as load-bearing: the answer changes the transactions, '
        + 'guards or acceptance criteria, so it cannot be decided while building.',
      control: { kind: 'text' as const, placeholder: 'the ruling to build against' },
      allowCustom: false,
    }))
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
  specText = '',
): string {
  const answers = renderClarifications(previous)
  return [
    brief,
    '',
    `Ask at most ${String(maxQuestions)} questions.`,
    '',
    storyBlock(story),
    // The clarification request is an auxiliary model call with NO tools: unlike
    // every later phase it cannot open the documents written into the checkout.
    // So the specification is inlined here, and the instruction is blunt about
    // what that means — a question this text already answers is a question the
    // requester cannot act on, and it costs them a round to say "read it".
    ...specText.length === 0
      ? []
      : [
        '',
        '## The specification itself — READ IT BEFORE ASKING ANYTHING',
        'This is the authored specification for this story. You cannot open files; everything',
        'you are entitled to know is below. Do NOT ask about anything it states, however',
        'indirectly — a normative table, a state list, a guard rule, and a scope note deferring',
        'something to another packet are all answers. Ask ONLY where implementing this text',
        'would need a decision the text genuinely does not make and the repository cannot',
        'settle either.',
        '',
        specText,
      ],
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
  const spec = story.spec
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
    ...spec === undefined || spec.acceptanceIds.length === 0 ? [] : ['', acceptanceBlock(spec)],
    '',
    spec === undefined || spec.acceptanceIds.length === 0
      ? REVIEW_OUTPUT_CONTRACT
      : REVIEW_ACCEPTANCE_CONTRACT,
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

/**
 * The brief for a pass sent back by a failed machine check.
 *
 * Separate from {@link buildFixPrompt} because the evidence is different in
 * kind. A review finding is an argument, and the agent may reasonably disagree
 * with it. A check is a transcript: the compiler said this, or the browser
 * console said this. So the wording gives the agent no room to explain the
 * failure away, and hands it the output rather than a summary of the output —
 * the first line of a stack is usually the whole answer.
 *
 * @param checks - the checks that did not pass, newest round only.
 * @returns the prompt for the next coding pass.
 */
export function buildCheckFixPrompt(checks: readonly StoryRunCheck[]): string {
  return [
    'Your change does not pass the checks this repository runs on itself. These are machine',
    'results, not opinions: the commands below ran against your committed work, and this is',
    'what they printed. Fix the causes in place, then run the same commands yourself until',
    'they pass.',
    'Do not commit, push, or open a pull request.',
    '',
    ...checks.flatMap(check => [
      `## ${check.kind === 'build' ? 'Build check' : 'Runtime check'} failed${check.reason === undefined ? '' : ` (${check.reason})`}`,
      '',
      `Command: ${check.command}`,
      '',
      '```',
      check.output.trim().length === 0 ? '(the command printed nothing)' : check.output.trim(),
      '```',
      '',
    ]),
    'If a failure is genuinely not caused by your change — a missing system package, a network',
    'refusal — say so in your answer instead of working around it, and leave the code alone.',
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
 * The same findings, most severe first, ties keeping the order they came in.
 *
 * Only matters because a fix pass takes a bounded batch: when something has to
 * wait for the next pass, it should be the nit rather than the blocker.
 *
 * @param findings - the findings to order.
 * @returns a new array, blockers first.
 */
export function worstFirst(
  findings: readonly StoryReviewFinding[],
): readonly StoryReviewFinding[] {
  return [...findings].sort((left, right) =>
    SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity])
}

/**
 * The round number the next set of reviews belongs to.
 *
 * Read off the highest pass recorded rather than counted from the list's
 * length: the number of reviewers in a round is configuration — a deployment
 * that adds a static-analysis reviewer to the two agents has three — and any
 * arithmetic over `reviews.length` silently renumbers every later pass the
 * moment that count changes.
 *
 * @param reviews - the run's completed reviews.
 * @returns 1 when nothing has been reviewed yet, otherwise one past the newest.
 */
export function nextReviewPass(reviews: readonly StoryReview[]): number {
  return reviews.reduce((highest, review) => Math.max(highest, review.pass), 0) + 1
}

/**
 * The findings a fix pass should be handed: the newest review round's, plus
 * anything an earlier round raised that no pass ever answered.
 *
 * The carry-forward is the point. A pass that was cut off mid-turn accounts
 * for nothing, and {@link findingsToFix} on its own would then hand the next
 * pass only the NEWEST round — quietly retiring every finding the cancelled
 * pass was given, without one of them having been read. A finding the agent
 * did answer stays retired even when it answered "I disagree": a reasoned
 * refusal is an outcome, and re-offering it would loop the run against the
 * same argument until the pass ceiling.
 *
 * @param reviews - the run's completed reviews.
 * @param fixes - the fix passes recorded so far.
 * @param threshold - the lowest severity that earns another pass.
 * @param pass - the review round this fix pass answers.
 * @returns the qualifying findings, earlier rounds first, no duplicates.
 */
export function outstandingFindings(
  reviews: readonly StoryReview[],
  fixes: readonly StoryFixPass[],
  threshold: StoryFindingSeverity,
  pass: number,
): readonly StoryReviewFinding[] {
  // '(all)' is the marker `readFixPass` writes when a pass produced no
  // accounting at all, so it names no finding and retires none of them.
  const answered = new Set(fixes.flatMap(entry => [
    ...entry.fixed.map(item => item.findingId),
    ...entry.unresolved.map(item => item.findingId),
  ]).filter(id => id !== '(all)'))
  const seen = new Set<string>()
  const qualifying = findingsToFix(reviews, threshold)
  return qualifying.filter((finding) => {
    if (seen.has(finding.id)) return false
    const round = reviews.find(review => review.findings.includes(finding))?.pass ?? pass
    if (round > pass) return false
    // Answered is answered, whichever round raised it. A pass takes a bounded
    // BATCH of what it is owed, so some of the newest round's findings can
    // already have an outcome while their siblings have never been offered to
    // anyone — keying this on the round instead of the answer re-sent the ones
    // that were already fixed.
    if (answered.has(finding.id)) return false
    seen.add(finding.id)
    return true
  })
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
