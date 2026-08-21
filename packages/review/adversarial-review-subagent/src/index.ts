/**
 * Adversarial reviewer backed by an isolated child agent.
 *
 * This package owns the Service Provider role of the adversarial-review seam.
 * It registers one reviewer on `ctx.adversarialReview` that delegates each
 * examination to a subagent provider — normally `spawn`, whose children start
 * from an empty session and never see the parent conversation.
 *
 * Three separate mechanisms carry the story's independence requirement, and
 * none of them is the prompt:
 *
 * - the subagent provider must declare `inheritsParentContext: false`, so no
 *   parent history reaches the child;
 * - `toolFilter` names the read-only tools the child may use, applied by the
 *   tools registry as a scoped restriction — a denied tool is absent from the
 *   child's prompt AND refuses to execute, so the reviewer cannot edit the code
 *   it is judging;
 * - `agentOptions` pins the reviewer's own model route, so a deployment can
 *   have a different model review than wrote.
 *
 * While a child works, the plugin watches ITS session log and reports what the
 * reviewer is doing back through the seam. That observation runs one way: it
 * reads the child's tool calls to describe them and never feeds anything into
 * the child, so the independence the three mechanisms above establish is
 * unaffected.
 *
 * @module @deepseek-ai/dsh-adversarial-review-subagent
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type {
  AdversarialReviewer,
  AdversarialReviewerRequest,
  AdversarialReviewerResult,
} from '@deepseek-ai/dsh-adversarial-review'
// Type-only: merges the `adversarialReview` and `subagents` services onto Context.
import type {} from '@deepseek-ai/dsh-adversarial-review'
import type {} from '@deepseek-ai/dsh-subagent'
import { readFindings, REVIEW_OUTPUT_SCHEMA } from './findings.ts'
import { ADVERSARIAL_PERSONA, buildReviewBrief } from './prompt.ts'
import { readToolActivity } from './progress.ts'

export { REVIEW_OUTPUT_SCHEMA, readFindings } from './findings.ts'
export { ADVERSARIAL_PERSONA, buildReviewBrief } from './prompt.ts'
export { readToolActivity } from './progress.ts'
export type { ToolActivity } from './progress.ts'

/** Cordis plugin name. */
export const name = 'adversarial-review-subagent'
export const inject = ['adversarialReview', 'subagents']

/** Required deployment policy for the reviewing child. */
export interface Config {
  /** Registry name this reviewer registers under on `ctx.adversarialReview`. */
  reviewerName: string
  /**
   * Subagent provider that establishes the child. It must be one whose children
   * start fresh; a seeding provider would hand the reviewer the conversation it
   * is supposed to judge from the outside, and the plugin refuses to use one.
   */
  subagentProvider: string
  /**
   * Tools the child may use, by global tool name. Everything else is removed
   * from the child's prompt and refuses to execute, which is how read-only
   * access is enforced rather than merely requested. An unknown name fails loud
   * at the child's creation.
   */
  allowTools: string[]
  /** Provider route for the reviewer's model requests; empty inherits the parent's route. */
  provider: string
  /** Model id for the reviewer's requests; empty inherits the parent's model. */
  model: string
  /** Cap on the rendered diff section of the brief, in characters. */
  maxBriefBytes: number
}

export const Config: z<Config> = z.object({
  reviewerName: z.string().default('subagent'),
  subagentProvider: z.string().default('spawn'),
  allowTools: z.array(z.string()).default(['read', 'glob', 'grep']),
  provider: z.string().default(''),
  model: z.string().default(''),
  maxBriefBytes: z.number().step(1).min(1).default(60000),
})

/**
 * Reviewer that runs one isolated child per examination.
 *
 * Every run is a fresh child with no memory of the last one, which is what
 * keeps a second review of the same code an independent judgement rather than a
 * continuation of the first.
 */
class SubagentReviewer implements AdversarialReviewer {
  /**
   * @param ctx - the plugin's context, carrying the subagent seam.
   * @param config - the validated reviewing-child policy.
   */
  constructor(private readonly ctx: Context, private readonly config: Config) {}

  /** Registry name a deployment selects this reviewer by. */
  get name(): string {
    return this.config.reviewerName
  }

  /**
   * Examine one changeset with a fresh read-only child.
   * @param request - the work to review and the bounds to review it under.
   * @returns the child's findings and the model that produced them.
   * @throws when the child cannot be established, is cancelled, or ends without a usable result.
   */
  async review(request: AdversarialReviewerRequest): Promise<AdversarialReviewerResult> {
    this.requireIsolatingProvider()
    const agentOptions = {
      ...(this.config.provider === '' ? {} : { provider: this.config.provider }),
      ...(this.config.model === '' ? {} : { model: this.config.model }),
    }
    request.report({ stage: 'preparing', detail: null, filesExamined: 0 })
    const run = await this.ctx.subagents.start(this.config.subagentProvider, {
      label: 'adversarial review',
      prompt: [{ type: 'text', text: buildReviewBrief(request, this.config.maxBriefBytes) }],
      parent: request.parent,
      signal: request.signal,
      persona: ADVERSARIAL_PERSONA,
      toolFilter: { allow: this.config.allowTools },
      outputSchema: REVIEW_OUTPUT_SCHEMA,
      ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
    })
    const unwatch = this.watch(run.id, request.report)
    try {
      const result = await run.result
      if (result.stopReason !== 'completed') {
        throw new Error(`the reviewing child ended as '${result.stopReason}'`)
      }
      return {
        findings: readFindings(result.structured, request.categories),
        reviewerModel: this.config.model === '' ? null : this.config.model,
      }
    } finally {
      unwatch()
      await run.dispose()
    }
  }

  /**
   * Report what the child is doing by reading its own session log.
   *
   * Registered after `start` resolves, which is the first point the child's id
   * exists; the child has not yet completed a model round-trip by then, so no
   * tool call precedes the listener. A remote run publishes no local session
   * under this id, and simply reports nothing beyond `preparing`.
   *
   * @param childId - the reviewing child's session id.
   * @param report - the seam's progress channel.
   * @returns the listener's disposer.
   */
  private watch(
    childId: SessionId,
    report: AdversarialReviewerRequest['report'],
  ): () => void {
    const filesRead = new Set<string>()
    let lastActivity: string | null = null
    return this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (session.id !== childId) return
      if (event.type === 'step/start') {
        // The step's own generation is the long part of an examination, and the
        // tool calls before it flash past. Carrying the last one forward keeps
        // the line saying what the reviewer last looked at.
        report({ stage: 'thinking', detail: lastActivity, filesExamined: filesRead.size })
        return
      }
      if (event.type !== 'tool/call') return
      const activity = readToolActivity(event.data.name, event.data.arguments)
      if (activity.filePath !== null) filesRead.add(activity.filePath)
      lastActivity = activity.detail
      report({ stage: 'examining', detail: activity.detail, filesExamined: filesRead.size })
    })
  }

  /**
   * Refuse a provider whose children inherit the parent conversation.
   *
   * Checked here rather than at load because a provider may register after this
   * plugin applies; a review is the earliest point the configured provider must
   * exist. A seeding provider would give the reviewer the conversation it is
   * meant to judge from the outside, so this is a composition error, not a
   * degraded mode to run in.
   */
  private requireIsolatingProvider(): void {
    const provider = this.ctx.subagents.getProvider(this.config.subagentProvider)
    if (provider === undefined) {
      throw new Error(
        `adversarial-review-subagent: no subagent provider named '${this.config.subagentProvider}'`,
      )
    }
    if (provider.inheritsParentContext) {
      throw new Error(
        `adversarial-review-subagent: provider '${this.config.subagentProvider}' seeds children with `
        + 'parent history, which would make the review a continuation of the work it judges',
      )
    }
  }
}

/**
 * Register the subagent-backed reviewer.
 * @param ctx - Cordis context carrying the review and subagent seams.
 * @param config - the validated reviewing-child policy.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.allowTools.length === 0) {
    throw new TypeError(
      'adversarial-review-subagent: allowTools must name at least one read-only tool',
    )
  }
  ctx.effect(
    () => ctx.adversarialReview.registerReviewer(new SubagentReviewer(ctx, config)),
    'adversarial-review-subagent: reviewer',
  )
}
