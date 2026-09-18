/**
 * Pure payload vocabulary of the story-run domain: one autonomous run of a
 * project story, from the clarification questions the model asks through the
 * plan it derives from the checked-out repository, the code it writes in the
 * sandbox, and the two reviews that judge the result.
 *
 * Free of this package's host-side imports (cordis services, storage-domain,
 * ssh2), so the same declarations serve the host through `./types` and the
 * browser through `./client`.
 *
 * Nothing here describes WHAT a run produces. Questions, plan steps, file
 * lists, and findings are all model output recorded verbatim; this module only
 * states the shape that output is stored and rendered in.
 *
 * @module @deepseek-ai/dsh-story-run/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/**
 * Identifies one run of one story. Minted per run rather than derived from the
 * story: a story re-run after a failure gets a second record, and the first
 * stays readable.
 */
export type StoryRunId = Branded<'StoryRunId'>

/**
 * Where a run currently is.
 *
 * `provisioning` clones the repository into the sandbox; `clarifying` is the
 * only phase that waits on a person; `planning`, `coding`, and `reviewing`
 * each drive one or more agents against that checkout; `publishing` pushes the
 * run branch and opens a pull request, and is skipped entirely unless the
 * deployment opted in. `done` and `failed` are terminal — the pipeline hands
 * the work to a pull request and never deploys it.
 */
export type StoryRunPhase =
  | 'provisioning'
  | 'clarifying'
  | 'planning'
  | 'coding'
  | 'reviewing'
  | 'publishing'
  | 'done'
  | 'failed'

/** One choice offered for a clarification question. */
export interface StoryQuestionOption {
  /** Stable id echoed in the answer; never the label, which the model may reword between rounds. */
  readonly id: string
  /** The choice as the person reads it. */
  readonly label: string
  /** Extra context for the choice, absent when the label says everything. */
  readonly detail?: string
}

/**
 * How one question is answered, and therefore how it renders: `single` is a
 * radio group, `multiple` a checkbox group, and `text` a free-text input. The
 * model picks the control per question, so a question whose answers are
 * genuinely exclusive never renders as checkboxes.
 */
export type StoryQuestionControl =
  | {
    readonly kind: 'single'
    /** The mutually exclusive choices. */
    readonly options: readonly StoryQuestionOption[]
  }
  | {
    readonly kind: 'multiple'
    /** The choices, any number of which may be selected. */
    readonly options: readonly StoryQuestionOption[]
  }
  | {
    readonly kind: 'text'
    /** Hint rendered inside the empty input, absent when the prompt says enough. */
    readonly placeholder?: string
  }

/** One thing the model needs to know before it can plan. */
export interface StoryQuestion {
  /** Stable id echoed in the answer. */
  readonly id: string
  /** The question as the person reads it. */
  readonly prompt: string
  /** Why the answer changes the work, absent when the question is self-explanatory. */
  readonly rationale?: string
  /** How the question is answered. */
  readonly control: StoryQuestionControl
  /**
   * Whether a free-text alternative accompanies the choices. Always false for
   * a `text` control, whose whole answer is already free text.
   */
  readonly allowCustom: boolean
}

/** One person's answer to one question. */
export interface StoryAnswer {
  /** The answered question. */
  readonly questionId: string
  /** Chosen option ids; empty for a `text` control or an answer given only as custom text. */
  readonly selected: readonly string[]
  /** Free text, present for a `text` control and for a custom answer beside the choices. */
  readonly text?: string
}

/**
 * One clarification exchange. A run holds at most the configured number of
 * these, so a model that keeps asking runs out of rounds rather than the
 * person running out of patience.
 */
export interface ClarificationRound {
  /** 1-based round number. */
  readonly round: number
  /** What the model asked, in the order it asked. */
  readonly questions: readonly StoryQuestion[]
  /** What the person answered, absent while the round is still open. */
  readonly answers?: readonly StoryAnswer[]
  /** Epoch milliseconds the questions were recorded. */
  readonly askedAt: number
  /** Epoch milliseconds the answers were recorded, absent while the round is open. */
  readonly answeredAt?: number
}

/** One step of the plan the model derived from the checked-out repository. */
export interface StoryPlanStep {
  /** Stable id, referenced by the coding phase's progress notes. */
  readonly id: string
  /** What this step does. */
  readonly title: string
  /** How it does it, in the model's own words. */
  readonly detail: string
  /** Repository-relative paths the step expects to touch. */
  readonly files: readonly string[]
}

/** The plan produced from the real repository, before any code is written. */
export interface StoryPlan {
  /** One-paragraph statement of the approach. */
  readonly summary: string
  /** The ordered steps. */
  readonly steps: readonly StoryPlanStep[]
  /** The plan document the planning agent wrote, kept verbatim for the Plan tab. */
  readonly markdown: string
  /** Epoch milliseconds the plan was recorded. */
  readonly producedAt: number
}

/**
 * Which reviewer produced a set of findings.
 *
 * `sonarqube` is a reviewer like the other two rather than a check like the
 * build: its issues are findings a fix pass answers one at a time, not a
 * transcript that either passed or did not.
 */
export type StoryReviewKind = 'code-review' | 'adversarial' | 'sonarqube'

/**
 * What each reviewer is called wherever a person reads its name.
 *
 * One map rather than a conditional per surface: the pipeline's phase notes,
 * the pull-request body and the Reviews tab each used to spell the two names
 * out in their own ternary, and a third reviewer would have read as "Code
 * review" in all three.
 */
export const REVIEW_NAMES: Readonly<Record<StoryReviewKind, string>> = {
  'code-review': 'Code review',
  adversarial: 'Adversarial review',
  sonarqube: 'SonarQube',
}

/** How much a finding matters. */
export type StoryFindingSeverity = 'blocker' | 'major' | 'minor'

/** One thing a review objected to. */
export interface StoryReviewFinding {
  /** Stable id within its review. */
  readonly id: string
  /** How much it matters; only `blocker` forces another coding pass. */
  readonly severity: StoryFindingSeverity
  /** Repository-relative path, absent for a finding about the change as a whole. */
  readonly file?: string
  /** 1-based line in that file, absent when the finding is not line-anchored. */
  readonly line?: number
  /** One sentence naming the defect. */
  readonly summary: string
  /** The reasoning and the concrete failure it predicts. */
  readonly detail: string
  /**
   * The acceptance criterion this finding falsifies, absent when the finding
   * is about something the packet never specified. Present only for a run
   * built from a specification packet.
   */
  readonly acceptanceId?: string
}

/**
 * Whether one acceptance criterion is met by the change under review.
 *
 * `unverified` is a first-class answer and not a euphemism for failure: a
 * criterion the reviewer could not judge from the diff — one that needs a
 * running system, a delayed field observation, or a person — is honestly
 * unjudged, and recording it as a pass would manufacture evidence while
 * recording it as a fail would manufacture a defect.
 */
export interface StoryAcceptanceVerdict {
  /** The criterion id, as the packet declared it. */
  readonly id: string
  /** What the reviewer concluded. */
  readonly status: 'pass' | 'fail' | 'unverified'
  /** Why, in the reviewer's own words. */
  readonly note: string
}

/**
 * What one coding pass did about the findings it was sent back with.
 *
 * Recorded from the coding agent's own account rather than inferred from a
 * later review: "the next review did not mention it" is not evidence a defect
 * was fixed, and a surface that presented it as such would be inventing a
 * result.
 */
export interface StoryFixPass {
  /** 1-based coding pass this record belongs to; pass 1 never has one. */
  readonly pass: number
  /** What the agent says it fixed, keyed to the finding ids it was given. */
  readonly fixed: readonly StoryFixOutcome[]
  /** Findings it did not resolve, with its reason. */
  readonly unresolved: readonly StoryFixOutcome[]
  /** Epoch milliseconds the pass was recorded. */
  readonly at: number
}

/**
 * One machine check a run ran against its own work.
 *
 * Recorded separately from the reviews because it is evidence rather than
 * opinion: a build either succeeded or it did not, and unlike a reviewer this
 * cannot be wrong about it. Kept on the run so a reader of a failed run sees
 * the compiler's own words, and so a later pass knows what it is fixing.
 */
export interface StoryRunCheck {
  /** Which check this is. */
  readonly kind: StoryRunCheckKind
  /** 1-based check round, counting the first. */
  readonly pass: number
  /** What it concluded. */
  readonly verdict: StoryRunCheckVerdict
  /** Why it was skipped, or which way it failed; absent on a clean pass. */
  readonly reason?: string
  /** The command it ran, never credential-bearing. */
  readonly command: string
  /** Bounded tail of what the command printed, which is what a fix pass reads. */
  readonly output: string
  /** Epoch milliseconds the check finished. */
  readonly at: number
}

/** The checks a run knows how to run. */
export type StoryRunCheckKind = 'build' | 'runtime'

/**
 * A check's conclusion.
 *
 * `skipped` is a first-class answer, not a soft failure: a checkout with no
 * build script and a sandbox with no browser are both ordinary, and failing a
 * run over either would blame the change for the machine.
 */
export type StoryRunCheckVerdict = 'passed' | 'failed' | 'skipped'

/**
 * The fix pass running right now, and what it was handed.
 *
 * Recorded when the pass STARTS rather than derived when it ends, which is the
 * only way a surface can tell "the agent is working on this finding" from
 * "this finding is waiting its turn". Both look identical from the run's
 * phase alone, and a pass that takes half an hour spends that whole time
 * looking idle to whoever is watching the page.
 *
 * Cleared the moment the pass records its outcome, so a stale entry never
 * outlives the turn it describes.
 */
export interface StoryActiveFix {
  /** The coding pass this is. */
  readonly pass: number
  /** Ids of the findings handed to it, in the order it was given them. */
  readonly findingIds: readonly string[]
  /** Epoch milliseconds the pass began. */
  readonly startedAt: number
}

/** One finding's outcome in a fix pass. */
export interface StoryFixOutcome {
  /** The finding this refers to, as the review recorded its id. */
  readonly findingId: string
  /** What the agent did about it, or why it did not. */
  readonly note: string
}

/**
 * Which agent of a run spent the tokens.
 *
 * The two reviewers are counted apart because they can now be routed apart:
 * folding their spend into one role would hide the difference an operator
 * splitting them is trying to measure.
 */
export type StoryRunUsageRole = 'clarify' | 'plan' | 'code' | 'review' | 'adversarial'

/**
 * What one model call cost a run, in tokens.
 *
 * Counts are the adapter's own and stay DISJOINT: `inputTokens` is uncached
 * input only, and cached input is reported separately, so billed input is the
 * sum of the three. Nothing here is a price — a rate is a deployment's
 * configuration and changes without the run changing.
 */
export interface StoryRunUsage {
  /** Which agent spent it. */
  readonly role: StoryRunUsageRole
  /** Provider route the call went out on. */
  readonly provider: string
  /** Model on that route. */
  readonly model: string
  /** Uncached input tokens. */
  readonly inputTokens: number
  /** Generated tokens. */
  readonly outputTokens: number
  /** Input served from the provider's cache, absent when it reported none. */
  readonly cacheReadTokens?: number
  /** Input written to that cache, absent when it reported none. */
  readonly cacheWriteTokens?: number
  /** Reasoning tokens, absent when the model reports none separately. */
  readonly reasoningTokens?: number
  /** Epoch milliseconds the phase that spent it finished. */
  readonly at: number
}

/** The pull request a finished run opened, when the deployment opted in. */
export interface StoryRunPullRequest {
  /** `owner/name` of the repository it was opened against. */
  readonly repository: string
  /** GitHub's web URL for the pull request. */
  readonly url: string
  /** Its number in the repository. */
  readonly number: number
  /** Epoch milliseconds it was opened. */
  readonly openedAt: number
}

/** One completed review pass. */
export interface StoryReview {
  /** Which review this was. */
  readonly kind: StoryReviewKind
  /** 1-based pass number; a later pass exists only when an earlier one requested changes. */
  readonly pass: number
  /** What it found, empty when it found nothing. */
  readonly findings: readonly StoryReviewFinding[]
  /** Its verdict on the change as a whole. */
  readonly verdict: 'approved' | 'changes-requested'
  /**
   * Why this review never reached a verdict, absent when it did.
   *
   * A reviewer whose request the provider refused, whose deadline passed, or
   * whose answer was cut off at the output ceiling judged nothing. It is
   * recorded with the reason and no findings rather than as an approval (it
   * approved nothing) or as a defect (it found nothing): the change is
   * unreviewed by this pass, and a reader is owed that fact plainly instead of
   * a fabricated finding for a fix pass to chase.
   */
  readonly incomplete?: string
  /**
   * One verdict per acceptance criterion the packet declared, absent for a run
   * with no packet behind it. Judged per criterion rather than folded into the
   * overall verdict because `done_when: all AC ids green` is the packet's own
   * completion condition, and a reader owes the operator which ones are not.
   */
  readonly acceptance?: readonly StoryAcceptanceVerdict[]
  /** Epoch milliseconds the review was recorded. */
  readonly completedAt: number
}

/**
 * The specification packet a run was built from, as the run records it.
 *
 * Stored on the run rather than read from the story on demand: a packet can be
 * deleted, and a finished run must stay readable — including which criteria it
 * was judged against and where its documents were put in the checkout.
 */
export interface StoryRunSpec {
  /** The stored packet this run realizes. */
  readonly packetId: string
  /** That packet's own `packet_id`. */
  readonly packetKey: string
  /** The packet title. */
  readonly title: string
  /** Directory inside the checkout the documents were written to. */
  readonly directory: string
  /** Checkout-relative paths of the documents, in the order they were written. */
  readonly paths: readonly string[]
  /** Every acceptance criterion the packet declared. */
  readonly acceptanceIds: readonly string[]
  /** The subset a reviewer must treat as blocking. */
  readonly goldenSet: readonly string[]
}

/**
 * One repository's working copy inside a run's directory. Every field is
 * stamped when that clone succeeds and never rewritten: a run's work must stay
 * findable at the path it was written to even after the sandbox configuration
 * is renamed.
 */
export interface StoryRunCheckout {
  /** `owner/name` identity of the cloned repository. */
  readonly repository: string
  /** Plain HTTPS remote the working copy was cloned from (never token-bearing). */
  readonly remoteUrl: string
  /** Branch the clone started from. */
  readonly baseBranch: string
  /** Absolute path of this repository's working copy on the sandbox. */
  readonly workdir: string
}

/**
 * The directory one run owns on a sandbox machine, and the repositories checked
 * out inside it.
 *
 * A story that names a repository gets that one; a story that names none gets
 * every repository its project holds, cloned side by side under {@link workdir}
 * on one shared branch name. A change spanning a front end and the service it
 * calls is one story either way, and the agent sees both trees because its
 * shell is bound to the run root rather than to a single clone.
 */
export interface StoryRunSandbox {
  /** The remote-host configuration this run's commands route to. */
  readonly sandboxId: string
  /** Display label recorded at provisioning time. */
  readonly sandboxName: string
  /** Absolute path of the run's own directory, the parent of every checkout. */
  readonly workdir: string
  /** Branch this run's commits land on, the same name in every repository. */
  readonly workBranch: string
  /** The repositories cloned for this run, in the order they were provisioned. */
  readonly repositories: readonly StoryRunCheckout[]
}

/** One line of a run's own activity log, distinct from the agents' session logs. */
export interface StoryRunEvent {
  /** Monotonic position within the run, from 1. */
  readonly seq: number
  /** Epoch milliseconds. */
  readonly at: number
  /** The phase in force when it was recorded. */
  readonly phase: StoryRunPhase
  /** What kind of line this is; `command` carries an exit code. */
  readonly kind: 'phase' | 'command' | 'note' | 'error'
  /** The line itself. */
  readonly text: string
  /** Exit status, present only on a `command` line. */
  readonly exitCode?: number
  /**
   * Combined stdout and stderr tail of a `command` line, bounded by
   * `maxCommandOutputBytes`. Present only where a command produced output: a
   * terminal view that shows the command without what it printed tells a
   * reader that something ran, not what happened.
   */
  readonly output?: string
}

/** Why a run stopped without finishing. */
export interface StoryRunFailure {
  /** Stable classification of the failure. */
  readonly code: string
  /** What went wrong, as the operator reads it. */
  readonly message: string
  /** The phase in force when it failed. */
  readonly phase: StoryRunPhase
  /** Epoch milliseconds. */
  readonly at: number
}

/** The sessions a run drove, so a UI can open the real transcript for each phase. */
export interface StoryRunSessions {
  /** The planning agent's session. */
  readonly plan?: string
  /** The coding agent's session. */
  readonly code?: string
  /** The reviewing agent's session. */
  readonly review?: string
}

/** Full durable state of one run. */
/** One file a run changed, as the complete inventory knows it. */
export interface StoryRunDiffFile {
  /** `owner/name` of the repository the file belongs to. */
  readonly repository: string
  /** Repository-relative path. */
  readonly path: string
  /** What happened to the file as a whole. */
  readonly status: 'added' | 'modified' | 'deleted'
  /** Added line count, zero for a binary file. */
  readonly additions: number
  /** Deleted line count, zero for a binary file. */
  readonly deletions: number
  /** Whether git reported the change as binary, whose lines cannot be counted. */
  readonly binary: boolean
}

export interface StoryRun {
  /** Stable identity. */
  readonly id: StoryRunId
  /** The project the story belongs to. */
  readonly projectId: string
  /** The story being run. */
  readonly storyId: string
  /** Where the run currently is. */
  readonly phase: StoryRunPhase
  /** The checkout this run owns, absent until provisioning succeeds. */
  readonly sandbox?: StoryRunSandbox
  /** Every clarification exchange so far, in order. */
  readonly clarifications: readonly ClarificationRound[]
  /** The specification packet this run realizes, absent when a person typed the requirement. */
  readonly spec?: StoryRunSpec
  /** The plan, absent until the planning phase completes. */
  readonly plan?: StoryPlan
  /** Every completed review, in order. */
  readonly reviews: readonly StoryReview[]
  /** What each fix pass did about the findings sent back to it, in order. */
  readonly fixes: readonly StoryFixPass[]
  /** The fix pass running now and the findings it holds; absent between passes. */
  readonly activeFix?: StoryActiveFix
  /** Every machine check this run ran, in order. */
  readonly checks: readonly StoryRunCheck[]
  /** What each phase of this run spent, in the order the phases finished. */
  readonly usage: readonly StoryRunUsage[]
  /** The pull request this run opened, absent when it opened none. */
  /**
   * The pull requests this run opened, one per repository that received a
   * commit. Empty until publishing succeeds, and short of the checkout count
   * when a repository was left unchanged.
   */
  readonly pullRequests: readonly StoryRunPullRequest[]
  /** Unified diff of the work branch against its base, refreshed as the run progresses. */
  readonly diff?: string
  /**
   * Every file the run changed, whether or not its content fitted in
   * {@link diff}.
   *
   * The diff is capped so a reviewer — and a model — is handed something
   * readable; this is not, because a partial LIST is indistinguishable from a
   * smaller change. A surface shows this and reaches into the diff for the
   * lines of whichever file is open.
   *
   * Absent on runs recorded before the inventory was collected.
   */
  readonly diffFiles?: readonly StoryRunDiffFile[]
  /** The run's own activity log, oldest first and bounded by configuration. */
  readonly events: readonly StoryRunEvent[]
  /** The sessions this run drove. */
  readonly sessions: StoryRunSessions
  /** Why it stopped, present only in the `failed` phase. */
  readonly failure?: StoryRunFailure
  /** Epoch milliseconds the run was created. */
  readonly startedAt: number
  /** Epoch milliseconds of the last durable mutation. */
  readonly updatedAt: number
}

/** The whole root-scoped run list, in creation order. */
export interface StoryRunListValue {
  /** Every run recorded so far, in creation order. */
  readonly runs: readonly StoryRun[]
}

/** Request payload to begin a run for one story. */
export interface StartStoryRunRequest {
  /** The project the story belongs to. */
  readonly projectId: string
  /** The story to run. */
  readonly storyId: string
  /**
   * The sandbox to run in. Omitted uses the deployment's only configured
   * sandbox, and fails when it has none or more than one — a run must never
   * silently pick a machine.
   */
  readonly sandboxId?: string
}

/** Response payload from beginning a run. */
export interface StartStoryRunResult {
  /** The run as it stands immediately after creation. */
  readonly run: StoryRun
}

/** USD per million tokens for one model. */
export interface ModelRate {
  /** Rate for uncached input tokens, per million. */
  readonly input: number
  /** Rate for generated tokens, per million. */
  readonly output: number
  /**
   * Rate for input served from the provider's cache, per million. Absent
   * where the provider does not price cached input apart from fresh input,
   * which is then what it is billed at.
   */
  readonly cacheRead?: number
  /** Rate for input written to that cache, per million; absent means the input rate. */
  readonly cacheWrite?: number
  /**
   * Where the rate came from: the provider's own catalogue, or a
   * `modelPricing` entry this deployment stated. A reader who sees a figure
   * they did not expect needs to know which of the two to go and change.
   */
  readonly source: 'catalogue' | 'configured'
}

/** Response payload carrying the deployment's configured rates. */
export interface ModelPricingResult {
  /** Rates keyed by model id; a model absent from it has no configured rate. */
  readonly pricing: Readonly<Record<string, ModelRate>>
}

/** Request payload to read the runs of one project, or every run. */
export interface ListStoryRunsRequest {
  /** Restrict to one project; omitted lists every run. */
  readonly projectId?: string
}

/** Response payload of a run listing. */
export type ListStoryRunsResult = StoryRunListValue

/** Request payload to read one run. */
export interface GetStoryRunRequest {
  /** The run to read. */
  readonly runId: string
}

/** Response payload of a single-run read. */
export interface GetStoryRunResult {
  /** The run, absent when no run carries that id. */
  readonly run?: StoryRun
}

/** Request payload answering one open clarification round. */
export interface AnswerClarificationRequest {
  /** The run whose round is being answered. */
  readonly runId: string
  /** The round being answered; a stale number is refused rather than applied to the open round. */
  readonly round: number
  /** One answer per question the round asked. */
  readonly answers: readonly StoryAnswer[]
}

/** Response payload from answering a round. */
export interface AnswerClarificationResult {
  /** The run after the answers were recorded and the pipeline resumed. */
  readonly run: StoryRun
}

/** Request payload to stop a run. */
export interface CancelStoryRunRequest {
  /** The run to stop. */
  readonly runId: string
}

/** Response payload from stopping a run. */
export interface CancelStoryRunResult {
  /** The run in its terminal state. */
  readonly run: StoryRun
}
