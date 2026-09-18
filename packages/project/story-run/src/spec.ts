/**
 * Durable storage-domain declaration for the root-scoped story-run store, and
 * the model-output schemas the pipeline parses generated JSON with.
 *
 * The two live together because they describe the same values from both ends:
 * `storyRunSchema` validates what was stored, and the three `*OutputSchema`
 * exports validate what a model just produced before any of it is stored. A
 * model that answers with the wrong shape fails at that parse, so nothing
 * malformed reaches the durable document.
 *
 * @module @deepseek-ai/dsh-story-run/src/spec
 */

import { z } from 'zod'
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import type {
  ClarificationRound,
  StoryPlan,
  StoryRun,
  StoryRunListValue,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** Runtime schema for one offered choice. */
export const storyQuestionOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  detail: z.string().optional(),
})

/** Runtime schema for the three answer controls. */
export const storyQuestionControlSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('single'), options: z.array(storyQuestionOptionSchema).min(2) }),
  z.object({ kind: z.literal('multiple'), options: z.array(storyQuestionOptionSchema).min(1) }),
  z.object({ kind: z.literal('text'), placeholder: z.string().optional() }),
])

/** Runtime schema for one clarification question. */
export const storyQuestionSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().min(1),
  rationale: z.string().optional(),
  control: storyQuestionControlSchema,
  allowCustom: z.boolean(),
})

/** Runtime schema for one answer. */
export const storyAnswerSchema = z.object({
  questionId: z.string().min(1),
  selected: z.array(z.string().min(1)),
  text: z.string().optional(),
})

/** Runtime schema for one clarification exchange. */
export const clarificationRoundSchema = z.object({
  round: z.number().int().min(1),
  questions: z.array(storyQuestionSchema),
  answers: z.array(storyAnswerSchema).optional(),
  askedAt: nonNegativeSafeInteger,
  answeredAt: nonNegativeSafeInteger.optional(),
}) as unknown as z.ZodType<ClarificationRound>

/** Runtime schema for one plan step. */
export const storyPlanStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  detail: z.string(),
  files: z.array(z.string()),
})

/** Runtime schema for a stored plan. */
export const storyPlanSchema = z.object({
  summary: z.string(),
  steps: z.array(storyPlanStepSchema),
  markdown: z.string(),
  producedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<StoryPlan>

/** Runtime schema for one acceptance verdict. */
export const storyAcceptanceVerdictSchema = z.object({
  id: z.string().min(1),
  status: z.union([z.literal('pass'), z.literal('fail'), z.literal('unverified')]),
  note: z.string(),
})

/** Runtime schema for the packet a run realizes. */
export const storyRunSpecSchema = z.object({
  packetId: z.string().min(1),
  packetKey: z.string().min(1),
  title: z.string(),
  directory: z.string(),
  paths: z.array(z.string()),
  acceptanceIds: z.array(z.string()),
  goldenSet: z.array(z.string()),
})

/** Runtime schema for one review finding. */
export const storyReviewFindingSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['blocker', 'major', 'minor']),
  file: z.string().optional(),
  line: z.number().int().min(1).optional(),
  summary: z.string().min(1),
  detail: z.string(),
  acceptanceId: z.string().optional(),
})

/** Runtime schema for one completed review pass. */
export const storyReviewSchema = z.object({
  kind: z.enum(['code-review', 'adversarial', 'sonarqube']),
  pass: z.number().int().min(1),
  findings: z.array(storyReviewFindingSchema),
  verdict: z.enum(['approved', 'changes-requested']),
  incomplete: z.string().optional(),
  acceptance: z.array(storyAcceptanceVerdictSchema).optional(),
  completedAt: nonNegativeSafeInteger,
})

/** Runtime schema for one finding's outcome in a fix pass. */
export const storyFixOutcomeSchema = z.object({
  findingId: z.string().min(1),
  note: z.string(),
})

/** Runtime schema for one recorded fix pass. */
export const storyFixPassSchema = z.object({
  pass: z.number().int().min(1),
  fixed: z.array(storyFixOutcomeSchema),
  unresolved: z.array(storyFixOutcomeSchema),
  at: nonNegativeSafeInteger,
})

/**
 * Runtime schema for one machine check.
 *
 * `.default([])` on the run's array below, so a run recorded before checks
 * existed still parses rather than failing the store open.
 */
export const storyRunCheckSchema = z.object({
  kind: z.enum(['build', 'runtime']),
  pass: z.number().int().min(1),
  verdict: z.enum(['passed', 'failed', 'skipped']),
  reason: z.string().optional(),
  command: z.string(),
  output: z.string(),
  at: nonNegativeSafeInteger,
})

/** Runtime schema for one phase's token spend. */
export const storyRunUsageSchema = z.object({
  role: z.enum(['clarify', 'plan', 'code', 'review', 'adversarial']),
  provider: z.string().min(1),
  model: z.string().min(1),
  inputTokens: nonNegativeSafeInteger,
  outputTokens: nonNegativeSafeInteger,
  cacheReadTokens: nonNegativeSafeInteger.optional(),
  cacheWriteTokens: nonNegativeSafeInteger.optional(),
  reasoningTokens: nonNegativeSafeInteger.optional(),
  at: nonNegativeSafeInteger,
})

/** Runtime schema for the pull request a run opened. */
export const storyRunPullRequestSchema = z.object({
  repository: z.string().default(''),
  url: z.string().min(1),
  number: z.number().int().min(1),
  openedAt: nonNegativeSafeInteger,
})

/** Runtime schema for a run's sandbox checkout. */
/**
 * Runtime schema for a run's checkout, which is stamped in TWO stages.
 *
 * `start` records the machine as soon as it is chosen — that is what lets a
 * clone that never happened still say which sandbox refused it — and leaves
 * the checkout's own facts empty until provisioning creates it. Requiring a
 * non-empty `workdir` here therefore rejected every run that failed before its
 * clone, and because the whole run list is parsed as one document at open, a
 * single such run made the domain — and with it the whole harness — refuse to
 * boot.
 *
 * So the provisioning-time fields are defaulted rather than required. Only the
 * two `start` itself stamps are non-empty by contract; the rest are empty
 * exactly while the checkout does not yet exist, which is the truth the record
 * is supposed to carry.
 */
/** Runtime schema for one repository's working copy. */
export const storyRunCheckoutSchema = z.object({
  repository: z.string().default(''),
  remoteUrl: z.string().default(''),
  baseBranch: z.string().default(''),
  workdir: z.string().default(''),
})

export const storyRunSandboxSchema = z.object({
  sandboxId: z.string().min(1),
  sandboxName: z.string().min(1),
  workdir: z.string().default(''),
  workBranch: z.string().default(''),
  repositories: z.array(storyRunCheckoutSchema).default([]),
})

/** Runtime schema for one activity-log line. */
export const storyRunEventSchema = z.object({
  seq: z.number().int().min(1),
  at: nonNegativeSafeInteger,
  phase: z.enum(['provisioning', 'clarifying', 'planning', 'coding', 'reviewing', 'publishing', 'done', 'failed']),
  kind: z.enum(['phase', 'command', 'note', 'error']),
  text: z.string(),
  exitCode: z.number().int().optional(),
  output: z.string().optional(),
})

/** Runtime schema for one stored run. */
export const storyRunSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  storyId: z.string().min(1),
  phase: z.enum(['provisioning', 'clarifying', 'planning', 'coding', 'reviewing', 'publishing', 'done', 'failed']),
  sandbox: storyRunSandboxSchema.optional(),
  clarifications: z.array(clarificationRoundSchema).default([]),
  spec: storyRunSpecSchema.optional(),
  plan: storyPlanSchema.optional(),
  reviews: z.array(storyReviewSchema).default([]),
  // `.default([])` is what lets a run recorded before fix passes existed load
  // at all: the storage domain parses this global on open, so an absent field
  // is backfilled there rather than guarded at every reader.
  fixes: z.array(storyFixPassSchema).default([]),
  // Present only while a fix pass is in flight. Optional rather than defaulted:
  // "no pass is running" is the absence of the record, not an empty one.
  activeFix: z.object({
    pass: z.number(),
    findingIds: z.array(z.string()),
    startedAt: z.number(),
  }).optional(),
  checks: z.array(storyRunCheckSchema).default([]),
  usage: z.array(storyRunUsageSchema).default([]),
  pullRequests: z.array(storyRunPullRequestSchema).default([]),
  diff: z.string().optional(),
  diffFiles: z.array(z.object({
    repository: z.string(),
    path: z.string(),
    status: z.union([z.literal('added'), z.literal('modified'), z.literal('deleted')]),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    binary: z.boolean(),
  })).optional(),
  events: z.array(storyRunEventSchema).default([]),
  sessions: z.object({
    plan: z.string().optional(),
    code: z.string().optional(),
    review: z.string().optional(),
  }).default({}),
  failure: z.object({
    code: z.string().min(1),
    message: z.string(),
    phase: z.enum(['provisioning', 'clarifying', 'planning', 'coding', 'reviewing', 'publishing', 'done', 'failed']),
    at: nonNegativeSafeInteger,
  }).optional(),
  startedAt: nonNegativeSafeInteger,
  updatedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<StoryRun>

/** Runtime schema for the whole shared run list. */
export const storyRunListSchema = z.object({
  runs: z.array(storyRunSchema),
}) as unknown as z.ZodType<StoryRunListValue>

/**
 * What the clarification request accepts back from the model. `questions` may
 * be empty, which is the model stating that the requirement is already
 * unambiguous — the pipeline then skips straight to planning rather than
 * inventing a question to fill the round.
 */
export const clarificationOutputSchema = z.object({
  questions: z.array(storyQuestionSchema).max(8),
  reasoning: z.string().optional(),
})

/** What the planning agent's structured answer must contain. */
export const planOutputSchema = z.object({
  summary: z.string().min(1),
  steps: z.array(storyPlanStepSchema).min(1),
})

/**
 * What a fix pass must answer with. Both lists are required so an agent has to
 * account for every finding it was given — silence about one is what would
 * otherwise read as "fixed".
 */
export const fixOutputSchema = z.object({
  fixed: z.array(storyFixOutcomeSchema),
  unresolved: z.array(storyFixOutcomeSchema),
})

/** What each review agent's structured answer must contain. */
export const reviewOutputSchema = z.object({
  verdict: z.enum(['approved', 'changes-requested']),
  findings: z.array(storyReviewFindingSchema),
  // Absent for a run with no packet: a reviewer given no criteria to judge
  // must not be required to invent a table of them.
  acceptance: z.array(storyAcceptanceVerdictSchema).optional(),
})

/** The root-scoped story-run domain: one global list, no per-session rows. */
export const storyRunDomainSpec = defineDomain({
  name: 'story_run',
  version: 0,
  global: {
    schema: storyRunListSchema,
    initial: { runs: [] },
  },
  tables: {},
})
