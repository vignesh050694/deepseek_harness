import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionChangeset } from '@deepseek-ai/dsh-session-changeset'
import type {
  TestEnvironment,
  TestGenerator,
  TestGeneratorRequest,
  TestKind,
} from '@deepseek-ai/dsh-test-run'
import * as GeneratorPlugin from '../src/index.ts'
import { readCases, TEST_CASE_OUTPUT_SCHEMA } from '../src/cases.ts'
import { buildGenerationBrief, TEST_AUTHOR_PERSONA } from '../src/prompt.ts'

/** Both kinds, matching a composition that runs a frontend and a backend runner. */
const BOTH: readonly TestKind[] = ['frontend', 'backend']

/** One start call, captured so a test can assert what the child was given. */
interface StartCall {
  readonly provider: string
  readonly request: Record<string, unknown>
}

/** Captures the generator the plugin registers, standing in for the Service Definition. */
class TestRunRegistry extends Service {
  generator: TestGenerator | undefined

  constructor(ctx: Context) {
    super(ctx, 'testRuns')
  }

  registerGenerator(generator: TestGenerator): () => void {
    this.generator = generator
    return () => { this.generator = undefined }
  }
}

/** Controllable subagent seam: records starts and answers with a scripted result. */
class TestSubagents extends Service {
  readonly starts: StartCall[] = []
  readonly providers = new Map<string, { inheritsParentContext: boolean }>([
    ['spawn', { inheritsParentContext: false }],
    ['fork', { inheritsParentContext: true }],
  ])

  structured: unknown = { cases: [] }
  stopReason = 'completed'
  disposed = 0

  constructor(ctx: Context) {
    super(ctx, 'subagents')
  }

  getProvider(name: string): { inheritsParentContext: boolean } | undefined {
    return this.providers.get(name)
  }

  start(provider: string, request: Record<string, unknown>): Promise<unknown> {
    this.starts.push({ provider, request })
    return Promise.resolve({
      id: 'child-1' as SessionId,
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
  }
}

const ENVIRONMENT: TestEnvironment = {
  appUrl: 'http://localhost:3000',
  apiBaseUrl: 'http://localhost:8000',
  browser: 'chromium',
  headless: true,
  viewportWidth: 1280,
  viewportHeight: 720,
  timeoutMs: 30_000,
  workers: 2,
  retries: 0,
}

/** Build one generation request, defaulting what a test does not exercise. */
function request(overrides: Partial<TestGeneratorRequest> = {}): TestGeneratorRequest {
  return {
    parent: { id: 'session-1' as SessionId } as unknown as Agent,
    sessionId: 'session-1' as SessionId,
    changeset: changeset(),
    acceptanceCriteria: 'Scenario 1: the tab opens',
    kinds: BOTH,
    environment: ENVIRONMENT,
    maxCases: 10,
    signal: AbortSignal.timeout(5_000),
    ...overrides,
  }
}

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

/**
 * Resolve a partial config through the plugin's own schema, so a test naming
 * one key still exercises the shipped defaults for the rest.
 */
function resolveConfig(config: Partial<GeneratorPlugin.Config>): GeneratorPlugin.Config {
  return GeneratorPlugin.Config(config as GeneratorPlugin.Config)
}

/** Compose the plugin over the two stub seams and return what it registered. */
async function compose(config: Partial<GeneratorPlugin.Config> = {}): Promise<{
  generator: TestGenerator
  subagents: TestSubagents
  registry: TestRunRegistry
}> {
  const built = new Context()
  ctx = built
  await built.plugin(TestRunRegistry)
  await built.plugin(TestSubagents)
  await built.plugin(GeneratorPlugin, resolveConfig(config))
  const registry = built.testRuns as unknown as TestRunRegistry
  const generator = registry.generator
  if (generator === undefined) throw new Error('the plugin registered no generator')
  return { generator, subagents: built.subagents as unknown as TestSubagents, registry }
}

describe('the generating child', () => {
  it('starts an isolated child with the read-only tools and the forced schema', async () => {
    const { generator, subagents } = await compose()

    await generator.generate(request())

    expect(subagents.starts[0]?.provider).toBe('spawn')
    expect(subagents.starts[0]?.request).toMatchObject({
      persona: TEST_AUTHOR_PERSONA,
      toolFilter: { allow: ['read', 'glob', 'grep'] },
      outputSchema: TEST_CASE_OUTPUT_SCHEMA,
    })
  })

  it('forbids inventing fixture data the project never creates', () => {
    expect(TEST_AUTHOR_PERSONA).toContain('must come from something the project states')
    expect(TEST_AUTHOR_PERSONA).toContain('create it through the application')
  })

  it('requires the assertion to check what the case is named after', () => {
    expect(TEST_AUTHOR_PERSONA).toContain('Assert the thing your case is named after')
    expect(TEST_AUTHOR_PERSONA).toContain('A negative assertion needs more care')
  })

  it('requires a case that writes data to stay repeatable', () => {
    expect(TEST_AUTHOR_PERSONA).toContain('leave the system able to run it again')
  })

  it('refuses a provider whose children inherit the parent conversation', async () => {
    const { generator } = await compose({ subagentProvider: 'fork' })

    await expect(generator.generate(request())).rejects.toThrow(/parent history/)
  })

  it('refuses a provider that is not registered', async () => {
    const { generator } = await compose({ subagentProvider: 'absent' })

    await expect(generator.generate(request())).rejects.toThrow(/no subagent provider named/)
  })

  it('pins its own model route when the deployment configured one', async () => {
    const { generator, subagents } = await compose({ provider: 'deepseek', model: 'deepseek-chat' })

    await generator.generate(request())

    expect(subagents.starts[0]?.request).toMatchObject({
      agentOptions: { provider: 'deepseek', model: 'deepseek-chat' },
    })
  })

  it('inherits the parent route when the deployment configured none', async () => {
    const { generator, subagents } = await compose()

    await generator.generate(request())

    expect(subagents.starts[0]?.request).not.toHaveProperty('agentOptions')
  })

  it('fails a generation whose child did not complete, and still disposes it', async () => {
    const { generator, subagents } = await compose()
    subagents.stopReason = 'max_turns'

    await expect(generator.generate(request())).rejects.toThrow(/ended as 'max_turns'/)
    expect(subagents.disposed).toBe(1)
  })

  it('registers nothing once its fiber is disposed', async () => {
    const { registry } = await compose()
    expect(registry.generator).toBeDefined()

    await ctx?.fiber.dispose()

    expect(registry.generator).toBeUndefined()
  })

  it('refuses to load with no read-only tool granted', async () => {
    await expect(compose({ allowTools: [] })).rejects.toThrow(/at least one read-only tool/)
  })
})

describe('reading what the child wrote', () => {
  it('keeps a complete case and reports its criterion verbatim', () => {
    const cases = readCases({
      cases: [{
        name: 'Access the Tests tab',
        kind: 'frontend',
        criterion: 'Given the user is in an active chat session',
        code: 'test("opens", async ({ page }) => {})',
        expectation: 'The Tests panel opens.',
      }],
    }, BOTH)

    expect(cases).toEqual([{
      name: 'Access the Tests tab',
      kind: 'frontend',
      criterion: 'Given the user is in an active chat session',
      code: 'test("opens", async ({ page }) => {})',
      expectation: 'The Tests panel opens.',
    }])
  })

  it('drops a case with no code, no name, or no expectation', () => {
    const cases = readCases({
      cases: [
        { name: '', kind: 'frontend', criterion: null, code: 'x', expectation: 'y' },
        { name: 'a', kind: 'frontend', criterion: null, code: '   ', expectation: 'y' },
        { name: 'b', kind: 'frontend', criterion: null, code: 'x', expectation: '' },
      ],
    }, BOTH)

    expect(cases).toEqual([])
  })

  it('drops a case naming a kind no runner executes', () => {
    const cases = readCases({
      cases: [
        { name: 'ui', kind: 'frontend', criterion: null, code: 'x', expectation: 'y' },
        { name: 'api', kind: 'backend', criterion: null, code: 'x', expectation: 'y' },
      ],
    }, ['frontend'])

    expect(cases.map(one => one.name)).toEqual(['ui'])
  })

  it('reports a blank criterion as covering none', () => {
    const cases = readCases({
      cases: [{ name: 'a', kind: 'frontend', criterion: '  ', code: 'x', expectation: 'y' }],
    }, BOTH)

    expect(cases[0]?.criterion).toBeNull()
  })

  it('rejects a capture that is not the object the schema required', () => {
    expect(() => readCases(null, BOTH)).toThrow(/no structured result/)
    expect(() => readCases({ cases: 'many' }, BOTH)).toThrow(/no cases array/)
  })
})

describe('the generation brief', () => {
  it('carries the criteria, both URLs, the case bound, and the diff', () => {
    const brief = buildGenerationBrief(request(), 60_000)

    expect(brief).toContain('Scenario 1: the tab opens')
    expect(brief).toContain('http://localhost:3000')
    expect(brief).toContain('http://localhost:8000')
    expect(brief).toContain('at most 10 test cases')
    expect(brief).toContain('src/auth.ts')
  })

  it('offers only the kinds a runner is registered for', () => {
    const brief = buildGenerationBrief(request({ kinds: ['frontend'] }), 60_000)

    expect(brief).toContain('Playwright')
    expect(brief).not.toContain('pytest')
  })

  it('requires a frontend locator that resolves to one element', () => {
    const brief = buildGenerationBrief(request({ kinds: ['frontend'] }), 60_000)

    expect(brief).toContain('must resolve to exactly one element')
    expect(brief).toContain('role with its accessible name')
    expect(brief).toContain('never `.first()`')
  })

  it('forbids the frontend idioms that check nothing', () => {
    const brief = buildGenerationBrief(request({ kinds: ['frontend'] }), 60_000)

    expect(brief).toContain('Write no fallback address')
    expect(brief).toContain('`page.waitForURL(\'**/\')` checks nothing')
    expect(brief).toContain('Never `page.waitForTimeout(...)`')
  })

  it('states that a case cannot borrow another case\'s setup', () => {
    const brief = buildGenerationBrief(request(), 60_000)

    expect(brief).toContain('Cases share no setup')
    expect(brief).toContain('signs that user in itself')
  })

  it('leaves the frontend rules out of a backend-only composition', () => {
    const brief = buildGenerationBrief(request({ kinds: ['backend'] }), 60_000)

    expect(brief).not.toContain('waitForTimeout')
    expect(brief).not.toContain('fallback address')
  })

  it('says so when the deployment exposes no API', () => {
    const brief = buildGenerationBrief(
      request({ environment: { ...ENVIRONMENT, apiBaseUrl: '' } }),
      60_000,
    )

    expect(brief).toContain('exposes no API base URL')
  })

  it('tells the child to derive its own cases when no criteria were supplied', () => {
    const brief = buildGenerationBrief(request({ acceptanceCriteria: null }), 60_000)

    expect(brief).toContain('No acceptance criteria were supplied')
  })

  it('states the omission rather than silently dropping a diff past the budget', () => {
    const brief = buildGenerationBrief(request(), 1)

    expect(brief).toContain('omitted to fit the brief budget')
  })
})

describe('rendering the changes', () => {
  it('renders an operation attributed to a message beside an unattributed one', () => {
    const attributed = changeset()
    const brief = buildGenerationBrief(request({
      changeset: {
        ...attributed,
        changesByMessage: [{
          messageId: 'm1' as never,
          operations: [{ ...attributed.unattributed[0]!, filePath: 'src/session.ts' }],
        }],
      },
    }), 60_000)

    expect(brief).toContain('src/session.ts')
    expect(brief).toContain('src/auth.ts')
  })

  it('renders a created file, whose hunks record no prior text', () => {
    const base = changeset()
    const brief = buildGenerationBrief(request({
      changeset: {
        ...base,
        unattributed: [{
          ...base.unattributed[0]!,
          operationType: 'created',
          hunks: [{ oldText: null, newText: 'export const a = 1' }],
        }],
      },
    }), 60_000)

    expect(brief).toContain('+ export const a = 1')
    expect(brief).not.toContain('- export')
  })

  it('says a file\'s diff was already truncated when the changeset recorded it', () => {
    const base = changeset()
    const brief = buildGenerationBrief(request({
      changeset: {
        ...base,
        unattributed: [{ ...base.unattributed[0]!, truncated: true }],
      },
    }), 60_000)

    expect(brief).toContain('truncated when the changeset was recorded')
  })

  it('says so for an operation whose diff was not retained at all', () => {
    const base = changeset()
    const brief = buildGenerationBrief(request({
      changeset: {
        ...base,
        unattributed: [{ ...base.unattributed[0]!, hunks: [] }],
      },
    }), 60_000)

    expect(brief).toContain('no diff was retained for this operation')
  })

  it('says so when the session recorded no file operation at all', () => {
    const base = changeset()
    const brief = buildGenerationBrief(request({
      changeset: { ...base, unattributed: [], changesByMessage: [] },
    }), 60_000)

    expect(brief).toContain('no file operations were recorded for this generation')
  })
})

describe('the registered generator', () => {
  it('registers under the name a deployment selects it by', async () => {
    const { generator } = await compose({ generatorName: 'authors' })
    expect(generator.name).toBe('authors')
  })
})

describe('reading a case the schema could not constrain', () => {
  it('drops a case that is not an object at all', () => {
    expect(readCases({ cases: [null, 'a case', 42] }, BOTH)).toEqual([])
  })

  it('drops a case whose kind is not a string', () => {
    expect(readCases({
      cases: [{ name: 'a', kind: 7, criterion: null, code: 'x', expectation: 'y' }],
    }, BOTH)).toEqual([])
  })

  it('drops a case whose fields are not strings', () => {
    expect(readCases({
      cases: [{ name: 7, kind: 'frontend', criterion: null, code: 'x', expectation: 'y' }],
    }, BOTH)).toEqual([])
  })

  it('reads a case that omits its criterion field entirely', () => {
    const cases = readCases({
      cases: [{ name: 'a', kind: 'frontend', code: 'x', expectation: 'y' }],
    }, BOTH)
    expect(cases[0]?.criterion).toBeNull()
  })
})
