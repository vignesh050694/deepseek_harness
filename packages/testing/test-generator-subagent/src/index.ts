/**
 * Test generator backed by an isolated child agent.
 *
 * This package owns the Service Provider role of the test-generation half of
 * the seam. It registers one generator on `ctx.testRuns` that delegates each
 * generation to a subagent provider — normally `spawn`, whose children start
 * from an empty session and never see the parent conversation.
 *
 * Three separate mechanisms keep the suite a check on the work rather than an
 * echo of it, and none of them is the prompt:
 *
 * - the subagent provider must declare `inheritsParentContext: false`, so the
 *   implementer's reasoning cannot reach the agent writing the tests;
 * - `toolFilter` names the read-only tools the child may use, applied by the
 *   tools registry as a scoped restriction — a denied tool is absent from the
 *   child's prompt AND refuses to execute, so the generator cannot edit the
 *   code it is writing tests against;
 * - `agentOptions` pins the generator's own model route, so a deployment can
 *   have a different model write the tests than wrote the code.
 *
 * @module @deepseek-ai/dsh-test-generator-subagent
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {
  TestGenerator,
  TestGeneratorRequest,
  TestGeneratorResult,
} from '@deepseek-ai/dsh-test-run'
// Type-only: merges the `testRuns` and `subagents` services onto Context.
import type {} from '@deepseek-ai/dsh-test-run'
import type {} from '@deepseek-ai/dsh-subagent'
import { readCases, TEST_CASE_OUTPUT_SCHEMA } from './cases.ts'
import { buildGenerationBrief, TEST_AUTHOR_PERSONA } from './prompt.ts'

export { readCases, TEST_CASE_OUTPUT_SCHEMA } from './cases.ts'
export type { WrittenTestCase } from './cases.ts'
export { buildGenerationBrief, TEST_AUTHOR_PERSONA } from './prompt.ts'

/** Cordis plugin name. */
export const name = 'test-generator-subagent'
export const inject = ['testRuns', 'subagents']

/** Required deployment policy for the generating child. */
export interface Config {
  /** Registry name this generator registers under on `ctx.testRuns`. */
  generatorName: string
  /**
   * Subagent provider that establishes the child. It must be one whose children
   * start fresh; a seeding provider would hand the generator the conversation
   * that produced the code, and the plugin refuses to use one.
   */
  subagentProvider: string
  /**
   * Tools the child may use, by global tool name. Everything else is removed
   * from the child's prompt and refuses to execute, which is how read-only
   * access is enforced rather than merely requested. An unknown name fails loud
   * at the child's creation.
   */
  allowTools: string[]
  /** Provider route for the generator's model requests; empty inherits the parent's route. */
  provider: string
  /** Model id for the generator's requests; empty inherits the parent's model. */
  model: string
  /** Cap on the rendered diff section of the brief, in characters. */
  maxBriefBytes: number
}

export const Config: z<Config> = z.object({
  generatorName: z.string().default('subagent'),
  subagentProvider: z.string().default('spawn'),
  allowTools: z.array(z.string()).default(['read', 'glob', 'grep']),
  provider: z.string().default(''),
  model: z.string().default(''),
  maxBriefBytes: z.number().step(1).min(1).default(60000),
})

/**
 * Generator that runs one isolated child per generation.
 *
 * Every generation is a fresh child with no memory of the last one, so a second
 * generation over the same changes is an independent reading of the criteria
 * rather than a continuation of the first suite.
 */
class SubagentTestGenerator implements TestGenerator {
  /**
   * @param ctx - the plugin's context, carrying the subagent seam.
   * @param config - the validated generating-child policy.
   */
  constructor(private readonly ctx: Context, private readonly config: Config) {}

  /** Registry name a deployment selects this generator by. */
  get name(): string {
    return this.config.generatorName
  }

  /**
   * Write cases for one changeset with a fresh read-only child.
   * @param request - the work to cover and the bounds to cover it under.
   * @returns the cases the child wrote, minus any that cannot run.
   * @throws when the child cannot be established, is cancelled, or ends without a usable result.
   */
  async generate(request: TestGeneratorRequest): Promise<TestGeneratorResult> {
    this.requireIsolatingProvider()
    const agentOptions = {
      ...(this.config.provider === '' ? {} : { provider: this.config.provider }),
      ...(this.config.model === '' ? {} : { model: this.config.model }),
    }
    const run = await this.ctx.subagents.start(this.config.subagentProvider, {
      label: 'test generation',
      prompt: [{ type: 'text', text: buildGenerationBrief(request, this.config.maxBriefBytes) }],
      parent: request.parent,
      signal: request.signal,
      persona: TEST_AUTHOR_PERSONA,
      toolFilter: { allow: this.config.allowTools },
      outputSchema: TEST_CASE_OUTPUT_SCHEMA,
      ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
    })
    try {
      const result = await run.result
      if (result.stopReason !== 'completed') {
        throw new Error(`the generating child ended as '${result.stopReason}'`)
      }
      return { cases: readCases(result.structured, request.kinds) }
    } finally {
      await run.dispose()
    }
  }

  /**
   * Refuse a provider whose children inherit the parent conversation.
   *
   * Checked here rather than at load because a provider may register after this
   * plugin applies; a generation is the earliest point the configured provider
   * must exist. A seeding provider would let the implementer's own reasoning
   * decide what the tests assert, so this is a composition error, not a
   * degraded mode to run in.
   */
  private requireIsolatingProvider(): void {
    const provider = this.ctx.subagents.getProvider(this.config.subagentProvider)
    if (provider === undefined) {
      throw new Error(
        `test-generator-subagent: no subagent provider named '${this.config.subagentProvider}'`,
      )
    }
    if (provider.inheritsParentContext) {
      throw new Error(
        `test-generator-subagent: provider '${this.config.subagentProvider}' seeds children with `
        + 'parent history, which would make the tests agree with the implementation rather than the criteria',
      )
    }
  }
}

/**
 * Register the subagent-backed test generator.
 * @param ctx - Cordis context carrying the test-run and subagent seams.
 * @param config - the validated generating-child policy.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.allowTools.length === 0) {
    throw new TypeError(
      'test-generator-subagent: allowTools must name at least one read-only tool',
    )
  }
  ctx.effect(
    () => ctx.testRuns.registerGenerator(new SubagentTestGenerator(ctx, config)),
    'test-generator-subagent: generator',
  )
}
