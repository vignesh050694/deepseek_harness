import { describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { DeploymentStep } from '@deepseek-ai/dsh-project-deployment/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { StartedTestService, TestTargetProvider, TestTargetStartRequest } from '@deepseek-ai/dsh-test-target'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as ProviderPlugin from '../src/index.ts'

const SESSION = 'session-a' as SessionId
const WORKSPACE = 'workspace-a' as WorkspaceId

/** One deployment step, defaulting what a test does not exercise. */
function step(overrides: Partial<DeploymentStep> = {}): DeploymentStep {
  return {
    kind: 'start',
    description: 'Start the dev server',
    command: 'npm run dev',
    workingDirectory: '.',
    ...overrides,
  }
}

/** Captures the provider the plugin registers, standing in for the Service Definition. */
class TestTargetRegistry extends Service {
  provider: TestTargetProvider | undefined

  constructor(ctx: Context) {
    super(ctx, 'testTarget')
  }

  registerProvider(provider: TestTargetProvider): () => void {
    this.provider = provider
    return () => { this.provider = undefined }
  }
}

/** Workspace registry holding whichever sessions a test declares. */
class TestWorkspaces extends Service {
  entries: { id: WorkspaceId; sessionIds: SessionId[] }[] = [{ id: WORKSPACE, sessionIds: [SESSION] }]

  constructor(ctx: Context) {
    super(ctx, 'workspaceRegistry')
  }

  list(): { id: WorkspaceId; sessionIds: SessionId[] }[] {
    return this.entries
  }
}

/** Deployment runtime answering with the steps and variables a test declares. */
class TestDeployment extends Service {
  steps: DeploymentStep[] = [step()]
  variables: Record<string, string> = { DATABASE_URL: 'postgres://local' }
  refusal: string | undefined

  constructor(ctx: Context) {
    super(ctx, 'projectDeployment')
  }

  describe(): Promise<unknown> {
    return Promise.resolve(this.refusal === undefined
      ? { ok: true, value: { steps: this.steps } }
      : { ok: false, error: { code: 'read-failed', message: this.refusal } })
  }

  resolveEnvironment(): Promise<Record<string, string>> {
    return Promise.resolve(this.variables)
  }
}

/** One background process a test drives directly. */
class FakeProcess {
  status: 'running' | 'completed' | 'killed' = 'running'
  exitCode: number | null = 0
  kills = 0
  pending: string[] = []
  readonly done = Promise.resolve()

  readOutput(): { delta: string; lossy: boolean } {
    return { delta: this.pending.shift() ?? '', lossy: false }
  }

  kill(): boolean {
    this.kills += 1
    this.status = 'killed'
    return true
  }
}

/** Shell seam recording every command, with scripted foreground results. */
class TestShell extends Service {
  readonly foreground: Record<string, unknown>[] = []
  readonly background: Record<string, unknown>[] = []
  readonly processes: FakeProcess[] = []
  exitCode = 0
  stderr = ''
  stdout = ''

  constructor(ctx: Context) {
    super(ctx, 'shell')
  }

  resolve(request: Record<string, unknown>): Record<string, unknown> {
    return request
  }

  run(spec: Record<string, unknown>): Promise<unknown> {
    this.foreground.push(spec)
    return Promise.resolve({
      exitCode: this.exitCode,
      signal: null,
      timedOut: false,
      aborted: false,
      timeoutMs: 1_000,
      stdout: { text: this.stdout, truncated: false },
      stderr: { text: this.stderr, truncated: false },
    })
  }

  start(spec: Record<string, unknown>): FakeProcess {
    this.background.push(spec)
    const process = new FakeProcess()
    this.processes.push(process)
    return process
  }
}

interface Harness {
  readonly ctx: Context
  readonly registry: TestTargetRegistry
  readonly workspaces: TestWorkspaces
  readonly deployment: TestDeployment
  readonly shell: TestShell
  readonly provider: TestTargetProvider
}

/** Compose the seams the provider consumes and mount it over them. */
async function setup(config: Partial<ProviderPlugin.Config> = {}): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(TestTargetRegistry)
  await ctx.plugin(TestWorkspaces)
  await ctx.plugin(TestDeployment)
  await ctx.plugin(TestShell)
  await ctx.plugin(ProviderPlugin, resolveConfig(config))
  const registry = ctx.get('testTarget') as unknown as TestTargetRegistry
  const provider = registry.provider
  if (provider === undefined) throw new Error('the provider did not register')
  return {
    ctx,
    registry,
    workspaces: ctx.get('workspaceRegistry') as unknown as TestWorkspaces,
    deployment: ctx.get('projectDeployment') as unknown as TestDeployment,
    shell: ctx.get('shell') as unknown as TestShell,
    provider,
  }
}

/** Fill the deployment policy's defaults for the fields a test does not state. */
function resolveConfig(config: Partial<ProviderPlugin.Config>): ProviderPlugin.Config {
  return ProviderPlugin.Config(config as ProviderPlugin.Config)
}

/** One start request, defaulting what a test does not exercise. */
function request(overrides: Partial<TestTargetStartRequest> = {}): TestTargetStartRequest {
  return {
    sessionId: SESSION,
    cwd: '/workspace',
    addresses: [{ role: 'app', url: 'http://localhost:3000' }],
    sandboxPolicy: undefined,
    signal: new AbortController().signal,
    report: () => {},
    ...overrides,
  }
}

describe('test-target-deployment', () => {
  it('launches the workspace start step in its own directory with its own variables', async () => {
    const harness = await setup()
    harness.deployment.steps = [step({ workingDirectory: 'frontend' })]
    const reported: string[] = []

    const result = await harness.provider.start(request({ report: line => reported.push(line) }))

    expect(harness.shell.background).toHaveLength(1)
    expect(harness.shell.background[0]).toMatchObject({
      command: 'npm run dev',
      workdir: '/workspace/frontend',
      env: { DATABASE_URL: 'postgres://local' },
      sandboxPolicy: undefined,
    })
    expect(harness.shell.background[0]?.signal).toBeInstanceOf(AbortSignal)
    expect(harness.shell.foreground).toEqual([])
    expect(result.services).toHaveLength(1)
    expect(result.services[0]?.description).toBe('Start the dev server')
    expect(result.services[0]?.command).toBe('npm run dev')
    expect(reported).toEqual(['Start the dev server…'])
  })

  it('registers under the name a deployment gave it', async () => {
    expect((await setup()).provider.name).toBe('project-deployment')
    expect((await setup({ providerName: 'compose' })).provider.name).toBe('compose')
  })

  it('launches every start step a monorepo states', async () => {
    const harness = await setup()
    harness.deployment.steps = [
      step({ description: 'Start the API', command: 'uvicorn app.main:app', workingDirectory: 'backend' }),
      step({ workingDirectory: 'frontend' }),
    ]

    const result = await harness.provider.start(request())

    expect(result.services.map(service => service.command))
      .toEqual(['uvicorn app.main:app', 'npm run dev'])
  })

  it('runs a preparatory step to completion before launching what follows it', async () => {
    const harness = await setup({ stepKinds: ['install', 'start'] })
    harness.deployment.steps = [
      step({ kind: 'install', description: 'Install dependencies', command: 'npm ci' }),
      step(),
    ]

    await harness.provider.start(request())

    expect(harness.shell.foreground).toHaveLength(1)
    expect(harness.shell.foreground[0]).toMatchObject({
      command: 'npm ci',
      workdir: '/workspace',
      env: { DATABASE_URL: 'postgres://local' },
      sandboxPolicy: undefined,
      timeoutMs: 600_000,
    })
    expect(harness.shell.background).toHaveLength(1)
  })

  it('skips a step whose kind this deployment does not run', async () => {
    const harness = await setup()
    harness.deployment.steps = [step({ kind: 'install', command: 'npm ci' }), step()]

    await harness.provider.start(request())

    expect(harness.shell.foreground).toEqual([])
    expect(harness.shell.background).toHaveLength(1)
  })

  it('stops what it already launched when a later step fails', async () => {
    const harness = await setup({ stepKinds: ['start', 'migrate'] })
    harness.deployment.steps = [step(), step({ kind: 'migrate', command: 'alembic upgrade head' })]
    harness.shell.exitCode = 1
    harness.shell.stderr = 'alembic: no such revision'

    await expect(harness.provider.start(request())).rejects.toThrow(
      'alembic upgrade head exited 1.\nalembic: no such revision',
    )
    expect(harness.shell.processes[0]?.kills).toBe(1)
  })

  it('explains a failed step from its stdout when it wrote nothing to stderr', async () => {
    const harness = await setup({ stepKinds: ['migrate'] })
    harness.deployment.steps = [step({ kind: 'migrate', command: 'alembic upgrade head' })]
    harness.shell.exitCode = 2
    harness.shell.stdout = 'target database is not up to date'

    await expect(harness.provider.start(request())).rejects.toThrow(
      'alembic upgrade head exited 2.\ntarget database is not up to date',
    )
  })

  it('refuses a session that belongs to no workspace', async () => {
    const harness = await setup()
    harness.workspaces.entries = []

    await expect(harness.provider.start(request())).rejects.toThrow(
      /this session belongs to no workspace/,
    )
  })

  it('carries through a configuration that could not be read', async () => {
    const harness = await setup()
    harness.deployment.refusal = 'the workspace directory is gone'

    await expect(harness.provider.start(request())).rejects.toThrow(
      "the workspace's deployment configuration could not be read: the workspace directory is gone",
    )
  })

  it('refuses a workspace that states no step of a kind it runs', async () => {
    const harness = await setup()
    harness.deployment.steps = [step({ kind: 'build', command: 'npm run build' })]

    await expect(harness.provider.start(request())).rejects.toThrow(
      'the workspace states no start step, so there is nothing to start. '
      + 'Add one under Deployment in the workspace menu.',
    )
  })

  it('names every kind it would have run when none is stated', async () => {
    const harness = await setup({ stepKinds: ['install', 'start'] })
    harness.deployment.steps = []

    await expect(harness.provider.start(request())).rejects.toThrow(
      /states no install or start step/,
    )
  })

  it('withdraws the provider with its fiber', async () => {
    const ctx = new Context()
    await ctx.plugin(TestTargetRegistry)
    await ctx.plugin(TestWorkspaces)
    await ctx.plugin(TestDeployment)
    await ctx.plugin(TestShell)
    const fiber = await ctx.plugin(ProviderPlugin, resolveConfig({}))
    const registry = ctx.get('testTarget') as unknown as TestTargetRegistry
    expect(registry.provider).toBeDefined()

    await fiber.dispose()
    expect(registry.provider).toBeUndefined()
  })
})

describe('a launched service', () => {
  /** Start one service and hand back it and the process behind it. */
  async function launched(): Promise<{ service: StartedTestService; process: FakeProcess; harness: Harness }> {
    const harness = await setup({ outputMaxBytes: 16 })
    const result = await harness.provider.start(request())
    const service = result.services[0]
    const process = harness.shell.processes[0]
    if (service === undefined || process === undefined) throw new Error('nothing was launched')
    return { service, process, harness }
  }

  it('accumulates the output of consecutive consuming reads', async () => {
    const { service, process } = await launched()
    process.pending = ['ready ', 'on 3000']

    expect(service.output()).toBe('ready ')
    expect(service.output()).toBe('ready on 3000')
  })

  it('keeps the tail of output that outgrew its bound', async () => {
    const { service, process } = await launched()
    process.pending = ['0123456789abcdefghij']

    expect(service.output()).toBe('456789abcdefghij')
  })

  it('treats a launcher that exited cleanly as having done its job', async () => {
    const { service, process } = await launched()
    expect(service.failed).toBe(false)
    process.status = 'completed'
    expect(service.failed).toBe(false)
  })

  it('reports a service that died and one that was killed', async () => {
    const { service, process } = await launched()
    process.status = 'completed'
    process.exitCode = 3
    expect(service.failed).toBe(true)
    process.status = 'killed'
    process.exitCode = null
    expect(service.failed).toBe(true)
  })

  it('kills the process group and waits for it to close', async () => {
    const { service, process } = await launched()
    await service.stop()
    expect(process.kills).toBe(1)
  })
})
