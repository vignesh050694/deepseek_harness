import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {
  AdversarialReviewer,
  AdversarialReviewerRequest,
  ReviewCategory,
} from '@deepseek-ai/dsh-adversarial-review'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import * as ReviewerPlugin from '../src/index.ts'
import { readFindings, REVIEW_OUTPUT_SCHEMA } from '../src/findings.ts'
import { ADVERSARIAL_PERSONA, buildReviewBrief } from '../src/prompt.ts'

/** Every category, matching the seam's default composition. */
const ALL: readonly ReviewCategory[] = ['bug', 'security', 'design', 'test', 'quality']

/** One start call, captured so a test can assert what the child was given. */
interface StartCall {
  readonly provider: string
  readonly request: Record<string, unknown>
}

/** Captures the reviewer the plugin registers, standing in for the Service Definition. */
class TestReviewRegistry extends Service {
  reviewer: AdversarialReviewer | undefined

  constructor(ctx: Context) {
    super(ctx, 'adversarialReview')
  }

  registerReviewer(reviewer: AdversarialReviewer): () => void {
    this.reviewer = reviewer
    return () => { this.reviewer = undefined }
  }
}

/** Controllable subagent seam: records starts and answers with a scripted result. */
class TestSubagents extends Service {
  readonly starts: StartCall[] = []
  readonly providers = new Map<string, { inheritsParentContext: boolean }>([
    ['spawn', { inheritsParentContext: false }],
    ['fork', { inheritsParentContext: true }],
  ])

  /** The child session id every started run publishes under. */
  readonly childId = 'child-1' as SessionId
  structured: unknown = { findings: [] }
  stopReason = 'completed'
  disposed = 0
  startFailure: Error | undefined

  constructor(ctx: Context) {
    super(ctx, 'subagents')
  }

  getProvider(name: string): { inheritsParentContext: boolean } | undefined {
    return this.providers.get(name)
  }

  start(provider: string, request: Record<string, unknown>): Promise<unknown> {
    this.starts.push({ provider, request })
    if (this.startFailure !== undefined) return Promise.reject(this.startFailure)
    return Promise.resolve({
      id: this.childId,
      result: Promise.resolve({ output: [], structured: this.structured, stopReason: this.stopReason }),
      dispose: () => { this.disposed += 1; return Promise.resolve() },
    })
  }
}

/** A changeset with one modified file, enough for a brief to render. */
function changeset(): SessionChangeset {
  return {
    sessionId: 'session-1' as SessionId,
    workspaceId: null,
    workspacePath: null,
    startTime: null,
    endTime: null,
    changesByMessage: [],
    unattributed: [{
      filePath: 'src/auth.ts',
      operationType: 'modified',
      timestamp: 1_700_000_000_000,
      tool: 'patch_file',
      triggerMessageId: null,
      sessionId: 'session-1' as SessionId,
      hunks: [{ oldText: 'const a = 1', newText: 'const a = 2' }],
      truncated: false,
      symbols: null,
    }],
    git: null,
    summary: { filesChanged: 1, operations: 1, functionsAdded: 0, functionsModified: 0 },
    notes: [],
  } as unknown as SessionChangeset
}

/** Build one reviewer request, defaulting everything a test does not exercise. */
function reviewRequest(overrides: Partial<AdversarialReviewerRequest> = {}): AdversarialReviewerRequest {
  return {
    parent: { id: 'session-1' as SessionId } as unknown as Agent,
    sessionId: 'session-1' as SessionId,
    messageId: null,
    changeset: changeset(),
    acceptanceCriteria: null,
    depth: 'standard',
    categories: ALL,
    signal: AbortSignal.timeout(5_000),
    report: () => {},
    ...overrides,
  }
}

interface Harness {
  readonly ctx: Context
  readonly registry: TestReviewRegistry
  readonly subagents: TestSubagents
  readonly reviewer: AdversarialReviewer
  dispose(): Promise<void>
}

/**
 * Resolve a partial deployment config exactly as the Loader would, so a test
 * that names one key still exercises the shipped defaults for the rest.
 */
function resolveConfig(config: Partial<ReviewerPlugin.Config>): ReviewerPlugin.Config {
  return ReviewerPlugin.Config(config as ReviewerPlugin.Config)
}

/** Compose the plugin over the two stubbed seams it consumes. */
async function setupHarness(
  config: Partial<ReviewerPlugin.Config> = {},
): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(TestReviewRegistry)
  await ctx.plugin(TestSubagents)
  await ctx.plugin(ReviewerPlugin, resolveConfig(config))
  const registry = ctx.adversarialReview as unknown as TestReviewRegistry
  const reviewer = registry.reviewer
  if (reviewer === undefined) throw new Error('the plugin registered no reviewer')
  return {
    ctx,
    registry,
    subagents: ctx.subagents as unknown as TestSubagents,
    reviewer,
    dispose: () => ctx.fiber.dispose(),
  }
}

let harness: Harness | undefined

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

describe('composition', () => {
  it('registers under the configured reviewer name', async () => {
    harness = await setupHarness({ reviewerName: 'strict' })
    expect(harness.reviewer.name).toBe('strict')
  })

  it('withdraws the reviewer when the plugin fiber is disposed', async () => {
    harness = await setupHarness()
    const { registry } = harness
    await harness.dispose()
    harness = undefined
    expect(registry.reviewer).toBeUndefined()
  })

  it('refuses to load with no tool granted to the child', async () => {
    const ctx = new Context()
    await ctx.plugin(TestReviewRegistry)
    await ctx.plugin(TestSubagents)
    await expect(ctx.plugin(ReviewerPlugin, resolveConfig({ allowTools: [] })))
      .rejects.toThrow(/allowTools must name at least one read-only tool/)
    await ctx.fiber.dispose()
  })
})

describe('isolation', () => {
  it('refuses a provider whose children inherit the parent conversation', async () => {
    harness = await setupHarness({ subagentProvider: 'fork' })
    await expect(harness.reviewer.review(reviewRequest()))
      .rejects.toThrow(/seeds children with parent history/)
    expect(harness.subagents.starts).toHaveLength(0)
  })

  it('refuses a provider that is not registered', async () => {
    harness = await setupHarness({ subagentProvider: 'absent' })
    await expect(harness.reviewer.review(reviewRequest()))
      .rejects.toThrow(/no subagent provider named 'absent'/)
  })

  it('grants the child only the configured read-only tools', async () => {
    harness = await setupHarness({ allowTools: ['read', 'grep'] })
    await harness.reviewer.review(reviewRequest())
    expect(harness.subagents.starts[0]?.request.toolFilter).toEqual({ allow: ['read', 'grep'] })
  })

  it('starts the child with the adversarial persona and the forced findings schema', async () => {
    harness = await setupHarness()
    await harness.reviewer.review(reviewRequest())
    const start = harness.subagents.starts[0]
    expect(start?.provider).toBe('spawn')
    expect(start?.request.persona).toBe(ADVERSARIAL_PERSONA)
    expect(start?.request.outputSchema).toBe(REVIEW_OUTPUT_SCHEMA)
  })

  it('pins the reviewer model route when the deployment names one', async () => {
    harness = await setupHarness({ provider: 'openrouter', model: 'reviewer-model' })
    const result = await harness.reviewer.review(reviewRequest())
    expect(harness.subagents.starts[0]?.request.agentOptions)
      .toEqual({ provider: 'openrouter', model: 'reviewer-model' })
    expect(result.reviewerModel).toBe('reviewer-model')
  })

  it('inherits the parent route when the deployment names none', async () => {
    harness = await setupHarness()
    const result = await harness.reviewer.review(reviewRequest())
    expect(harness.subagents.starts[0]?.request).not.toHaveProperty('agentOptions')
    expect(result.reviewerModel).toBeNull()
  })

  it('disposes the child whether the run succeeds or fails', async () => {
    harness = await setupHarness()
    await harness.reviewer.review(reviewRequest())
    expect(harness.subagents.disposed).toBe(1)

    harness.subagents.stopReason = 'error'
    await expect(harness.reviewer.review(reviewRequest())).rejects.toThrow(/ended as 'error'/)
    expect(harness.subagents.disposed).toBe(2)
  })
})

describe('reading the child\'s answer', () => {
  it('returns the findings the child reported', async () => {
    harness = await setupHarness()
    harness.subagents.structured = {
      findings: [{
        filePath: 'src/auth.ts',
        startLine: 42,
        endLine: 48,
        severity: 'blocker',
        category: 'security',
        description: 'The endpoint does not validate the address.',
        recommendation: 'Validate before the lookup.',
      }],
    }
    const result = await harness.reviewer.review(reviewRequest())
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]?.severity).toBe('blocker')
  })

  it('fails the run when the child ended without completing', async () => {
    harness = await setupHarness()
    harness.subagents.stopReason = 'max_tokens'
    await expect(harness.reviewer.review(reviewRequest())).rejects.toThrow(/ended as 'max_tokens'/)
  })

  it('fails the run when the child produced no structured capture', async () => {
    harness = await setupHarness()
    harness.subagents.structured = undefined
    await expect(harness.reviewer.review(reviewRequest()))
      .rejects.toThrow(/returned no structured result/)
  })
})

describe('findings validation', () => {
  const usable = {
    filePath: 'src/a.ts',
    startLine: 10,
    endLine: 12,
    severity: 'major',
    category: 'bug',
    description: 'Wrong branch.',
    recommendation: 'Invert the condition.',
  }

  it('rejects a structured value that carries no findings array', () => {
    expect(() => readFindings({ findings: 'none' }, ALL)).toThrow(/carried no findings array/)
    expect(() => readFindings(null, ALL)).toThrow(/no structured result/)
  })

  it('keeps a well-formed finding verbatim', () => {
    expect(readFindings({ findings: [usable] }, ALL)).toEqual([usable])
  })

  it('drops a finding with no file, defect, or recommendation', () => {
    const dropped = [
      { ...usable, filePath: '  ' },
      { ...usable, description: '' },
      { ...usable, recommendation: '   ' },
      'not an object',
    ]
    expect(readFindings({ findings: dropped }, ALL)).toEqual([])
  })

  it('drops a finding naming a severity or category outside the vocabulary', () => {
    const dropped = [
      { ...usable, severity: 'catastrophic' },
      { ...usable, category: 'style' },
    ]
    expect(readFindings({ findings: dropped }, ALL)).toEqual([])
  })

  it('drops a finding in a category the caller did not ask for', () => {
    expect(readFindings({ findings: [usable] }, ['security'])).toEqual([])
  })

  it('degrades an unusable line range to a whole-file finding rather than inventing one', () => {
    const [halfStated] = readFindings({ findings: [{ ...usable, endLine: null }] }, ALL)
    expect(halfStated?.startLine).toBe(10)
    expect(halfStated?.endLine).toBe(10)

    const [inverted] = readFindings({ findings: [{ ...usable, startLine: 12, endLine: 4 }] }, ALL)
    expect(inverted?.startLine).toBe(12)
    expect(inverted?.endLine).toBe(12)

    const [noStart] = readFindings({ findings: [{ ...usable, startLine: null, endLine: 12 }] }, ALL)
    expect(noStart?.startLine).toBeNull()
    expect(noStart?.endLine).toBeNull()

    const [zero] = readFindings({ findings: [{ ...usable, startLine: 0, endLine: 0 }] }, ALL)
    expect(zero?.startLine).toBeNull()
  })

  it('drops a finding missing a required key outright', () => {
    const { filePath: _dropped, ...missing } = usable
    expect(readFindings({ findings: [missing] }, ALL)).toEqual([])
  })

  it('drops a finding whose text is not text at all', () => {
    expect(readFindings({ findings: [{ ...usable, description: 42 }] }, ALL)).toEqual([])
  })

  it('trims the text a finding carries', () => {
    const [trimmed] = readFindings({ findings: [{ ...usable, description: '  Wrong branch.  ' }] }, ALL)
    expect(trimmed?.description).toBe('Wrong branch.')
  })
})

describe('the brief', () => {
  it('carries the diff, the criteria, and the requested categories', () => {
    const brief = buildReviewBrief(
      reviewRequest({ acceptanceCriteria: 'Rejects a malformed address.', categories: ['security'] }),
      60_000,
    )
    expect(brief).toContain('src/auth.ts (modified)')
    expect(brief).toContain('+ const a = 2')
    expect(brief).toContain('- const a = 1')
    expect(brief).toContain('Rejects a malformed address.')
    expect(brief).toContain('security —')
    expect(brief).not.toContain('quality —')
  })

  it('states that no criteria were supplied rather than staying silent', () => {
    expect(buildReviewBrief(reviewRequest(), 60_000))
      .toContain('No acceptance criteria were supplied')
  })

  it('states the depth the deployment asked for', () => {
    expect(buildReviewBrief(reviewRequest({ depth: 'quick' }), 60_000)).toContain('block release')
    expect(buildReviewBrief(reviewRequest({ depth: 'deep' }), 60_000)).toContain('Review exhaustively')
  })

  it('says so when the changeset recorded the diff as already truncated', () => {
    const truncated = reviewRequest({
      changeset: {
        ...changeset(),
        unattributed: [{ ...changeset().unattributed[0], truncated: true }],
      } as unknown as SessionChangeset,
    })
    expect(buildReviewBrief(truncated, 60_000)).toContain('truncated when the changeset was recorded')
  })

  it('says so when an operation retained no diff to show', () => {
    const bare = reviewRequest({
      changeset: {
        ...changeset(),
        unattributed: [{ ...changeset().unattributed[0], hunks: [] }],
      } as unknown as SessionChangeset,
    })
    expect(buildReviewBrief(bare, 60_000)).toContain('no diff was retained for this operation')
  })

  it('renders a pure insertion without inventing a removed side', () => {
    const inserted = reviewRequest({
      changeset: {
        ...changeset(),
        unattributed: [{
          ...changeset().unattributed[0],
          hunks: [{ oldText: null, newText: 'export const x = 1' }],
        }],
      } as unknown as SessionChangeset,
    })
    const brief = buildReviewBrief(inserted, 60_000)
    expect(brief).toContain('+ export const x = 1')
    expect(brief).not.toContain('- export')
  })

  it('says so when the diff budget cut the changes short', () => {
    const brief = buildReviewBrief(reviewRequest(), 1)
    expect(brief).toContain('omitted to fit the review budget')
  })

  it('renders nothing for a scoped message the changeset never recorded', () => {
    const absent = reviewRequest({ messageId: 'msg-absent' as never })
    expect(buildReviewBrief(absent, 60_000)).toContain('no file operations were recorded')
  })

  it('renders a session with no recorded operations without pretending there were changes', () => {
    const empty = reviewRequest({
      changeset: { ...changeset(), unattributed: [] } as unknown as SessionChangeset,
    })
    expect(buildReviewBrief(empty, 60_000)).toContain('no file operations were recorded')
  })

  it('reviews every message\'s operations when the caller scoped no message', () => {
    const whole = reviewRequest({
      changeset: {
        ...changeset(),
        changesByMessage: [{
          messageId: 'msg-1',
          operations: [{
            ...changeset().unattributed[0],
            filePath: 'src/attributed.ts',
          }],
        }],
      } as unknown as SessionChangeset,
    })
    const brief = buildReviewBrief(whole, 60_000)
    expect(brief).toContain('src/attributed.ts (modified)')
    expect(brief).toContain('src/auth.ts (modified)')
  })

  it('reviews only the named message\'s operations when the caller scoped one', () => {
    const scoped = reviewRequest({
      messageId: 'msg-1' as never,
      changeset: {
        ...changeset(),
        changesByMessage: [{
          messageId: 'msg-1',
          operations: [{
            filePath: 'src/scoped.ts',
            operationType: 'created',
            timestamp: 1,
            tool: 'write_file',
            triggerMessageId: 'msg-1',
            sessionId: 'session-1',
            hunks: [{ oldText: null, newText: 'export const x = 1' }],
            truncated: false,
            symbols: null,
          }],
        }],
      } as unknown as SessionChangeset,
    })
    const brief = buildReviewBrief(scoped, 60_000)
    expect(brief).toContain('src/scoped.ts (created)')
    expect(brief).not.toContain('src/auth.ts')
  })
})

describe('the persona', () => {
  it('instructs skepticism without demanding a minimum number of findings', () => {
    expect(ADVERSARIAL_PERSONA).toContain('Assume the implementer made mistakes')
    expect(ADVERSARIAL_PERSONA).toMatch(/wrong until the diff itself proves otherwise/)
    expect(ADVERSARIAL_PERSONA).not.toMatch(/at least \d+/)
  })

  it('tells the reviewer that an invented finding is worse than a missed one', () => {
    expect(ADVERSARIAL_PERSONA).toContain('an invented finding is worse than a missed one')
  })
})

describe('the output schema', () => {
  it('closes both vocabularies and every object it declares', () => {
    const items = REVIEW_OUTPUT_SCHEMA.properties?.findings?.items
    expect(REVIEW_OUTPUT_SCHEMA.additionalProperties).toBe(false)
    expect(items?.additionalProperties).toBe(false)
    expect(items?.properties?.severity?.enum).toEqual(['blocker', 'critical', 'major', 'minor'])
    expect(items?.properties?.category?.enum).toEqual(['bug', 'security', 'design', 'test', 'quality'])
  })

  it('lets a whole-file finding say it has no line range', () => {
    const items = REVIEW_OUTPUT_SCHEMA.properties?.findings?.items
    expect(items?.properties?.startLine?.oneOf).toEqual([{ type: 'integer' }, { type: 'null' }])
  })
})

describe('cancellation', () => {
  it('passes the caller\'s deadline through to the child', async () => {
    harness = await setupHarness()
    const signal = AbortSignal.timeout(1_000)
    await harness.reviewer.review(reviewRequest({ signal }))
    expect(harness.subagents.starts[0]?.request.signal).toBe(signal)
  })

  it('surfaces a child that could not be established', async () => {
    harness = await setupHarness()
    harness.subagents.startFailure = new Error('no capacity')
    await expect(harness.reviewer.review(reviewRequest())).rejects.toThrow('no capacity')
  })
})
