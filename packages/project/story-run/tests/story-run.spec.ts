/**
 * The story-run domain's decisions, exercised where they are made: the
 * provisioning script a sandbox is asked to run, the parse each phase's answer
 * must survive, and the refusals `start` and `answer` owe an operator.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { StoryRunService } from '../src/index.ts'
import { storyRunSchema } from '../src/spec.ts'
import { StoryRunError } from '../src/runtime.ts'
import {
  buildFixPrompt,
  buildPlanPrompt,
  buildReviewPrompt,
  extractJson,
  findingsToFix,
  nextReviewPass,
  outstandingFindings,
  worstFirst,
  openDecisionQuestions,
  renderClarifications,
  specDigest,
} from '../src/prompts.ts'
import {
  joinRemote,
  lockfileExclusions,
  parentOf,
  pathSegment,
  provisionScript,
  parseDiffStat,
  pushFailureMessage,
  GENERATED_LOCKFILES,
} from '../src/sandbox.ts'
import { STORY_RUN_AGENT_PHASES, routeFor } from '../src/routes.ts'
import { SANDBOX_BASH_NAME, createSandboxBashTool } from '../src/tool.ts'
import {
  goldenSetFailures, latestAcceptance, noChangesMessage, normalizeFinding, normalizeQuestion,
  storyStatusFor, turnFailure, validateAnswers,
} from '../src/pipeline.ts'
import type { ClarificationRound, StoryReview, StoryRunListValue } from '../src/types.ts'

class MockDomainHandle {
  private state: StoryRunListValue = { runs: [] }
  global = {
    get: () => this.state,
    set: async (next: StoryRunListValue) => { this.state = next },
  }

  close = async () => {}
}

interface HarnessScript {
  stories?: readonly {
    id: string
    projectId: string
    title: string
    repository?: string
  }[]
  hosts?: readonly { id: string; name: string }[]
  /** The project's repositories; a run works in every one of them. */
  repositories?: readonly { fullName: string; defaultBranch?: string }[]
  /** Leave provisioning hanging, so a test can act on a run that is genuinely live. */
  hangProvisioning?: boolean
  /** What the provider catalogue publishes per model, for the pricing surface. */
  catalogueRates?: Readonly<Record<string, { input: number; output: number; cacheRead?: number }>>
}

/** A context carrying just enough of each injected service for the Remote surface. */
function harness(script: HarnessScript = {}) {
  const ctx = new Context()
  const handle = new MockDomainHandle()
  ctx.provide('storageDomain', { open: async () => handle })
  ctx.provide('projects', {
    list: async () => ({
      projects: [{
        id: 'proj-1',
        name: 'Demo',
        repositories: script.repositories ?? [{ fullName: 'acme/api' }],
        stories: script.stories ?? [],
        createdAt: 0,
        updatedAt: 0,
      }],
    }),
    updateStoryStatus: vi.fn(async () => ({ ok: true })),
  })
  ctx.provide('remoteHosts', {
    list: async () => ({ hosts: script.hosts ?? [] }),
    bindSession: () => () => {},
    connect: async () => { throw new Error('not reached in these tests') },
  })
  ctx.provide('github', {
    checkoutCredentials: script.hangProvisioning === true
      ? async () => await new Promise<never>(() => {})
      : async () => { throw new Error('not reached') },
  })
  ctx.provide('agents', { create: async () => { throw new Error('not reached') } })
  ctx.provide('llm', {
    stream: () => { throw new Error('not reached') },
    resolveModelInfo: async (provider: string, model: string) => {
      const rates = script.catalogueRates?.[model]
      if (rates === undefined) throw new Error(`no such model "${model}" on "${provider}"`)
      return { provider, id: model, name: model, rates }
    },
  })
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'openrouter', model: 'stealth/ox-alpha' }),
  })
  return { ctx, handle }
}

async function service(script: HarnessScript = {}): Promise<StoryRunService> {
  const { ctx } = harness(script)
  const instance = new StoryRunService(ctx, {})
  // `Service.init` is the protocol slot the runtime calls; a test drives it
  // directly rather than booting a Loader tree around one Remote surface.
  const init = (instance as unknown as Record<symbol, () => Promise<void>>)[Service.init]
  await init?.call(instance)
  return instance
}

const STORY = { id: 'story-1', projectId: 'proj-1', title: 'Add rate limiting', repository: 'acme/api' }
const HOST = { id: 'rh-1', name: 'build-box' }

describe('StoryRunService.start', () => {
  it('refuses a project that holds no repository, which a story cannot make up for', async () => {
    // The story no longer names one: a run works in every repository its
    // project holds, so an empty project is the only thing left to refuse.
    const instance = await service({
      stories: [{ id: 'story-1', projectId: 'proj-1', title: 'No repo' }],
      hosts: [HOST],
      repositories: [],
    })
    await expect(instance.start({ projectId: 'proj-1', storyId: 'story-1' }))
      .rejects.toThrow(StoryRunError)
  })

  it('starts a story that names no repository, because the project names them', async () => {
    const instance = await service({
      stories: [{ id: 'story-1', projectId: 'proj-1', title: 'Spans both' }],
      hosts: [HOST],
      repositories: [{ fullName: 'acme/web' }, { fullName: 'acme/api' }],
      hangProvisioning: true,
    })

    const started = await instance.start({ projectId: 'proj-1', storyId: 'story-1' })

    expect(started.run.phase).toBe('provisioning')
  })

  it('refuses when the deployment has configured no sandbox', async () => {
    const instance = await service({ stories: [STORY], hosts: [] })
    await expect(instance.start({ projectId: 'proj-1', storyId: 'story-1' }))
      .rejects.toThrow(/no sandbox is configured/)
  })

  it('refuses to guess between several sandboxes', async () => {
    const instance = await service({
      stories: [STORY],
      hosts: [HOST, { id: 'rh-2', name: 'other-box' }],
    })
    await expect(instance.start({ projectId: 'proj-1', storyId: 'story-1' }))
      .rejects.toThrow(/more than one sandbox/)
  })

  it('records the machine before provisioning, so a failed clone still names it', async () => {
    const instance = await service({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    const started = await instance.start({ projectId: 'proj-1', storyId: 'story-1' })

    expect(started.run.phase).toBe('provisioning')
    expect(started.run.sandbox?.sandboxName).toBe('build-box')
    expect(started.run.sandbox?.repositories).toEqual([])
  })

  it('refuses a second run while one is unfinished', async () => {
    const instance = await service({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    await instance.start({ projectId: 'proj-1', storyId: 'story-1' })
    await expect(instance.start({ projectId: 'proj-1', storyId: 'story-1' }))
      .rejects.toThrow(/already has a run in progress/)
  })

  it('refuses a story the project does not carry', async () => {
    const instance = await service({ stories: [], hosts: [HOST] })
    await expect(instance.start({ projectId: 'proj-1', storyId: 'ghost' }))
      .rejects.toThrow(StoryRunError)
  })
})

describe('StoryRunService.answer', () => {
  it('refuses a run with no open round', async () => {
    const instance = await service({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    const started = await instance.start({ projectId: 'proj-1', storyId: 'story-1' })
    await expect(instance.answer({ runId: started.run.id, round: 1, answers: [] }))
      .rejects.toThrow(/no open clarification round/)
  })

  it('refuses an unknown run', async () => {
    const instance = await service()
    await expect(instance.answer({ runId: 'nope', round: 1, answers: [] }))
      .rejects.toThrow(/no story run/)
  })
})

describe('StoryRunService.cancel', () => {
  it('puts a live run in the terminal failed phase with a cancellation cause', async () => {
    const instance = await service({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    const started = await instance.start({ projectId: 'proj-1', storyId: 'story-1' })
    const cancelled = await instance.cancel({ runId: started.run.id })

    expect(cancelled.run.phase).toBe('failed')
    expect(cancelled.run.failure?.code).toBe('STORY_RUN_CANCELLED')
  })

  it('leaves an already-finished run alone', async () => {
    const instance = await service({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    const started = await instance.start({ projectId: 'proj-1', storyId: 'story-1' })
    await instance.cancel({ runId: started.run.id })
    const again = await instance.cancel({ runId: started.run.id })

    expect(again.run.failure?.code).toBe('STORY_RUN_CANCELLED')
  })
})

describe('provisionScript', () => {
  const request = {
    workdir: '/runs/proj/story-abc',
    remoteUrl: 'https://github.com/acme/api.git',
    baseBranch: 'main',
    workBranch: 'story/rate-limit',
    token: 'ghp_secret',
    committerName: 'Cadence Factory',
    committerEmail: 'bot@example.com',
  }

  it('never puts the token in the script it sends', () => {
    expect(provisionScript(request)).not.toContain('ghp_secret')
  })

  it('reads the credential off stdin and exports it for the git helper', () => {
    const script = provisionScript(request)
    expect(script).toContain('IFS= read -r DSH_STORY_RUN_TOKEN')
    expect(script).toContain('export DSH_STORY_RUN_TOKEN')
    expect(script).toContain('credential.helper')
  })

  it('refuses an occupied directory instead of cloning into it', () => {
    expect(provisionScript(request)).toContain('already exists')
  })

  it('clones the named base branch and opens the work branch', () => {
    const script = provisionScript(request)
    expect(script).toContain("--branch 'main'")
    expect(script).toContain("git checkout -q -b 'story/rate-limit'")
  })

  it('asks the remote what it has before deciding how to check out', () => {
    const script = provisionScript(request)
    const listed = script.indexOf('ls-remote --heads')
    const cloned = script.indexOf('clone --quiet')

    expect(listed).toBeGreaterThan(-1)
    expect(listed).toBeLessThan(cloned)
  })

  it('creates and pushes the base branch when the remote has no branches at all', () => {
    // GitHub reports default_branch "main" for a repository that has never been
    // pushed to, so the run arrives asking for a branch that does not exist.
    const script = provisionScript(request)

    expect(script).toContain('if [ -z "$DSH_REMOTE_REFS" ]; then')
    expect(script).toContain("git symbolic-ref HEAD 'refs/heads/main'")
    expect(script).toContain("git commit --quiet --allow-empty -m 'Initial commit'")
    expect(script).toContain("push --quiet --set-upstream origin 'main'")
  })

  it('refuses rather than orphaning a branch when the remote has other branches', () => {
    // Creating the base branch here would put a root commit beside real history
    // and hand the coding phase an empty tree, so this case must stay a failure.
    const script = provisionScript(request)

    expect(script).toContain("grep -Fqx 'refs/heads/main'")
    expect(script).toContain('has no branch')
    expect(script).toContain('exit 5')
  })

  it('does not let an unreadable remote look like an empty one', () => {
    // `VAR=$(git ... | cut)` would take `cut`'s exit status, so a refused
    // listing would fall through to the empty-repository path.
    const script = provisionScript(request)
    const assignment = script.split('\n').find(line => line.startsWith('DSH_REMOTE_REFS='))
    expect(assignment).toBeDefined()
    const substitution = assignment!.slice(assignment!.indexOf('$(') + 2, assignment!.lastIndexOf(')'))

    expect(substitution).toContain('ls-remote')
    expect(substitution).not.toContain('|')
    // The field is cut on its own line instead, off the captured variable.
    expect(script).toContain('DSH_REMOTE_HEADS=$(printf')
    expect(script).toContain('could not list branches')
    expect(script).toContain('exit 4')
  })
})

describe('routeFor', () => {
  it('answers the route a phase was pinned to', () => {
    const settings = { code: { provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' } }

    expect(routeFor(settings, 'code'))
      .toEqual({ provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' })
  })

  it('leaves every other phase to the caller, which is what an absent entry means', () => {
    const settings = { code: { provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' } }

    expect(routeFor(settings, 'plan')).toBeUndefined()
    expect(routeFor(settings, 'review')).toBeUndefined()
    expect(routeFor(settings, 'adversarial')).toBeUndefined()
    expect(routeFor({}, 'code')).toBeUndefined()
  })

  it('treats a half-written entry as unpinned rather than as a route', () => {
    // The settings document is a file a person can edit; a provider with no
    // model names nothing a request could be sent on.
    expect(routeFor({ plan: { provider: 'openrouter', model: '' } }, 'plan')).toBeUndefined()
    expect(routeFor({ plan: { provider: '', model: 'minimax/minimax-m3:free' } }, 'plan')).toBeUndefined()
    expect(routeFor({ plan: { provider: '  ', model: '  ' } }, 'plan')).toBeUndefined()
  })

  it('trims what it answers, so stray whitespace never reaches a provider', () => {
    expect(routeFor({ review: { provider: ' openrouter ', model: ' gpt-5.1-codex ' } }, 'review'))
      .toEqual({ provider: 'openrouter', model: 'gpt-5.1-codex' })
  })

  it('routes the two reviewers apart, which is the point of the phase list', () => {
    const settings = {
      review: { provider: 'openrouter', model: 'minimax/minimax-m3:free' },
      adversarial: { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
    }

    expect(routeFor(settings, 'review')?.model).toBe('minimax/minimax-m3:free')
    expect(routeFor(settings, 'adversarial')?.model).toBe('nvidia/nemotron-3-ultra-550b-a55b:free')
  })

  it('lists every routable phase in the order a run reaches them', () => {
    expect(STORY_RUN_AGENT_PHASES).toEqual(['plan', 'code', 'review', 'adversarial'])
  })
})

describe('noChangesMessage', () => {
  it('reads a completed turn that wrote nothing as a judgement about the work', () => {
    expect(noChangesMessage(undefined))
      .toBe('the coding agent finished without changing any file, so there is nothing to review or publish')
  })

  it('names the failure that cut the turn off, which is the part worth acting on', () => {
    const message = noChangesMessage('the model request failed (PI_AI_ERROR): Provider returned error')

    expect(message).toContain('stopped before writing anything')
    expect(message).toContain('Provider returned error')
  })
})

describe('pushFailureMessage', () => {
  const outcome = (stderr: string) => ({
    command: 'git push',
    exitCode: 128,
    stdout: '',
    stderr,
  })

  it('names the write-access remedy when GitHub authenticated the account and refused it', () => {
    const message = pushFailureMessage('acme/api', outcome(
      'remote: Permission to acme/api.git denied to octocat.\n'
      + "fatal: unable to access 'https://github.com/acme/api.git/': The requested URL returned error: 403",
    ))

    expect(message).toContain('can read acme/api but cannot push to it')
    expect(message).toContain('"repo" scope')
    expect(message).toContain('denied to octocat')
  })

  it('names the reconnect remedy when GitHub would not accept the token at all', () => {
    const message = pushFailureMessage('acme/api', outcome(
      'remote: Invalid username or token.\nfatal: Authentication failed',
    ))

    expect(message).toContain('refused the connected token')
    expect(message).toContain('Sign in to GitHub again')
  })

  it('passes an unrecognised failure through untouched', () => {
    expect(pushFailureMessage('acme/api', outcome('error: failed to push some refs')))
      .toBe('error: failed to push some refs')
  })
})

describe('remote path helpers', () => {
  it('answers in POSIX regardless of the host platform', () => {
    expect(joinRemote('/runs', 'proj', 'story')).toBe('/runs/proj/story')
    expect(joinRemote('/runs/', '/proj/', 'story')).toBe('/runs/proj/story')
    expect(parentOf('/runs/proj/story')).toBe('/runs/proj')
    expect(parentOf('/runs/')).toBe('/')
    expect(parentOf('/runs')).toBe('/')
  })

  it('reduces arbitrary titles to a usable segment, falling back when nothing survives', () => {
    expect(pathSegment('Add Rate-Limiting!', 'x')).toBe('add-rate-limiting')
    expect(pathSegment('限流', 'story-7')).toBe('story-7')
    expect(pathSegment('---', 'fallback')).toBe('fallback')
  })
})

describe('extractJson', () => {
  it('prefers the last fenced block, which is where a phase is told to put it', () => {
    const text = '```json\n{"a":1}\n```\nthen\n```json\n{"a":2}\n```'
    expect(extractJson(text)).toStrictEqual({ a: 2 })
  })

  it('accepts a bare object rather than failing a phase over a missing fence', () => {
    expect(extractJson('Here it is: {"verdict":"approved","findings":[]}'))
      .toStrictEqual({ verdict: 'approved', findings: [] })
  })

  it('is not confused by braces inside strings', () => {
    expect(extractJson('{"summary":"use { and } carefully"}'))
      .toStrictEqual({ summary: 'use { and } carefully' })
  })

  it('answers undefined when there is no JSON at all', () => {
    expect(extractJson('no json here')).toBeUndefined()
    expect(extractJson('```json\nnot json\n```')).toBeUndefined()
  })
})

describe('clarification handling', () => {
  const round: ClarificationRound = {
    round: 1,
    askedAt: 0,
    questions: [
      {
        id: 'store',
        prompt: 'Which store backs the counter?',
        control: { kind: 'single', options: [{ id: 'redis', label: 'Redis' }, { id: 'memory', label: 'In-memory' }] },
        allowCustom: true,
      },
      {
        id: 'routes',
        prompt: 'Which routes are limited?',
        control: { kind: 'multiple', options: [{ id: 'auth', label: '/auth' }, { id: 'api', label: '/api' }] },
        allowCustom: false,
      },
      {
        id: 'budget',
        prompt: 'What is the per-minute budget?',
        control: { kind: 'text' },
        allowCustom: false,
      },
    ],
  }

  it('accepts answers that name real options', () => {
    expect(validateAnswers(round, [
      { questionId: 'store', selected: ['redis'] },
      { questionId: 'routes', selected: ['auth', 'api'] },
      { questionId: 'budget', selected: [], text: '60' },
    ])).toBeUndefined()
  })

  it('refuses an option that was never offered', () => {
    expect(validateAnswers(round, [{ questionId: 'store', selected: ['postgres'] }]))
      .toMatch(/not an option/)
  })

  it('refuses a question that was never asked', () => {
    expect(validateAnswers(round, [{ questionId: 'ghost', selected: [] }]))
      .toMatch(/no question/)
  })

  it('refuses two choices on an exclusive question', () => {
    expect(validateAnswers(round, [{ questionId: 'store', selected: ['redis', 'memory'] }]))
      .toMatch(/accepts one option/)
  })

  it('renders answers as the labels the person chose', () => {
    const rendered = renderClarifications([{
      ...round,
      answeredAt: 1,
      answers: [
        { questionId: 'store', selected: ['redis'] },
        { questionId: 'routes', selected: ['auth'], text: 'and /admin' },
        { questionId: 'budget', selected: [], text: '60' },
      ],
    }])
    expect(rendered).toContain('Redis')
    expect(rendered).toContain('/auth; and /admin')
    expect(rendered).toContain('60')
  })

  it('renders nothing while no round has been answered', () => {
    expect(renderClarifications([round])).toBe('')
  })
})

describe('normalization of model output', () => {
  it('omits absent optional keys rather than storing undefined', () => {
    const question = normalizeQuestion({
      id: 'q',
      prompt: 'p',
      rationale: undefined,
      allowCustom: true,
      control: { kind: 'single', options: [{ id: 'a', label: 'A', detail: undefined }] },
    })
    expect('rationale' in question).toBe(false)
    expect(question.control.kind === 'single' && 'detail' in question.control.options[0]!).toBe(false)
  })

  it('clears the custom flag on a free-text question', () => {
    const question = normalizeQuestion({
      id: 'q',
      prompt: 'p',
      allowCustom: true,
      control: { kind: 'text', placeholder: undefined },
    })
    expect(question.allowCustom).toBe(false)
    expect('placeholder' in question.control).toBe(false)
  })

  it('keeps a finding location only when it has one', () => {
    expect(normalizeFinding({
      id: 'f1', severity: 'major', summary: 's', detail: 'd', file: undefined, line: undefined,
    })).toStrictEqual({ id: 'f1', severity: 'major', summary: 's', detail: 'd' })
  })
})

describe('review outcomes', () => {
  const reviews = [
    {
      kind: 'code-review' as const,
      pass: 1,
      verdict: 'changes-requested' as const,
      completedAt: 0,
      findings: [
        { id: 'a', severity: 'blocker' as const, summary: 'wrong', detail: 'd' },
        { id: 'b', severity: 'minor' as const, summary: 'nit', detail: 'd' },
      ],
    },
    {
      kind: 'adversarial' as const,
      pass: 1,
      verdict: 'approved' as const,
      completedAt: 0,
      findings: [],
    },
  ]

  it('sends back what meets the configured severity, and nothing below it', () => {
    expect(findingsToFix(reviews, 'blocker').map(finding => finding.id)).toStrictEqual(['a'])
    expect(findingsToFix(reviews, 'major').map(finding => finding.id)).toStrictEqual(['a'])
    expect(findingsToFix(reviews, 'minor').map(finding => finding.id)).toStrictEqual(['a', 'b'])
  })

  it('can restrict to one pass, so an answered pass is not re-sent', () => {
    expect(findingsToFix(reviews, 'minor', 1).map(finding => finding.id)).toStrictEqual(['a', 'b'])
    expect(findingsToFix(reviews, 'minor', 2)).toStrictEqual([])
  })

  it('carries forward findings a cancelled pass never accounted for', () => {
    // What a deadline-cancelled pass leaves behind: '(all)', which names no
    // finding, so 'a' and 'b' were never answered by anyone.
    const cancelled = [{
      pass: 2,
      fixed: [],
      unresolved: [{ findingId: '(all)', note: 'the turn was cancelled' }],
      at: 0,
    }]
    const round2 = [...reviews, {
      kind: 'code-review' as const,
      pass: 2,
      verdict: 'changes-requested' as const,
      completedAt: 0,
      findings: [{ id: 'c', severity: 'blocker' as const, summary: 'new', detail: 'd' }],
    }]
    expect(outstandingFindings(round2, cancelled, 'minor', 2).map(f => f.id))
      .toStrictEqual(['a', 'b', 'c'])
  })

  it('retires a finding the pass answered, refusals included', () => {
    const answered = [{
      pass: 2,
      fixed: [{ findingId: 'a', note: 'fixed it' }],
      unresolved: [{ findingId: 'b', note: 'disagree: this is intentional' }],
      at: 0,
    }]
    const round2 = [...reviews, {
      kind: 'code-review' as const,
      pass: 2,
      verdict: 'changes-requested' as const,
      completedAt: 0,
      findings: [{ id: 'c', severity: 'blocker' as const, summary: 'new', detail: 'd' }],
    }]
    // A reasoned refusal is an outcome; re-offering it would loop the run
    // against the same argument until the pass ceiling.
    expect(outstandingFindings(round2, answered, 'minor', 2).map(f => f.id)).toStrictEqual(['c'])
  })

  it('orders a batch worst first, so a nit is what waits for the next pass', () => {
    const mixed = [
      { id: 'n1', severity: 'minor' as const, summary: 'nit', detail: 'd' },
      { id: 'b1', severity: 'blocker' as const, summary: 'crash', detail: 'd' },
      { id: 'm1', severity: 'major' as const, summary: 'bug', detail: 'd' },
      { id: 'n2', severity: 'minor' as const, summary: 'nit two', detail: 'd' },
    ]
    expect(worstFirst(mixed).map(f => f.id)).toStrictEqual(['b1', 'm1', 'n1', 'n2'])
    // Ties keep the order they arrived in, so a batch is reproducible.
    expect(worstFirst(mixed).slice(0, 2).map(f => f.id)).toStrictEqual(['b1', 'm1'])
  })

  it('numbers the next round off the highest pass, not the review count', () => {
    expect(nextReviewPass([])).toBe(1)
    // Three reviewers in a round is what a Sonar-configured deployment has;
    // counting by length would call this round 2 and renumber everything after.
    const round1 = ['code-review', 'adversarial', 'sonarqube'].map(kind => ({
      kind: kind as 'code-review' | 'adversarial' | 'sonarqube',
      pass: 1,
      verdict: 'approved' as const,
      completedAt: 0,
      findings: [],
    }))
    expect(nextReviewPass(round1)).toBe(2)
  })

  it('keeps a deferred finding outstanding until a pass actually answers it', () => {
    // The batch took 'a'; 'b' never reached an agent, so it is still owed.
    const partial = [{
      pass: 2,
      fixed: [{ findingId: 'a', note: 'fixed' }],
      unresolved: [],
      at: 0,
    }]
    expect(outstandingFindings(reviews, partial, 'minor', 1).map(f => f.id)).toStrictEqual(['b'])
  })

  it('states the location of a blocking finding in the fix task', () => {
    const prompt = buildFixPrompt([
      { id: 'a', severity: 'blocker', summary: 'wrong', detail: 'd', file: 'src/x.ts', line: 12 },
    ])
    expect(prompt).toContain('src/x.ts:12')
    expect(prompt).toContain('Do not commit')
  })
})

describe('storyStatusFor', () => {
  it('mirrors a live phase onto the board column that matches it', () => {
    expect(storyStatusFor('provisioning')).toBe('planning')
    expect(storyStatusFor('coding')).toBe('coding')
    expect(storyStatusFor('reviewing')).toBe('testing')
    expect(storyStatusFor('done')).toBe('done')
  })

  it('leaves a failed run where the operator last put its card', () => {
    expect(storyStatusFor('failed')).toBeUndefined()
  })
})

describe('the run-scoped sandbox shell', () => {
  /** A context whose remote-host service resolves the given binding, if any. */
  function toolContext(binding: { id: string; name: string; workdir?: string } | undefined) {
    const ctx = new Context()
    ctx.provide('remoteHosts', {
      resolveForSession: () => binding,
      connect: async () => { throw new Error('connect must not be reached without a workdir') },
    })
    return ctx
  }

  const REPOS = [{ repository: 'acme/api', directory: 'api' }]

  it('names itself bash, because that is what runs on the sandbox', () => {
    const tool = createSandboxBashTool(toolContext(undefined), REPOS, 'story/x', {
      maxBytes: 1024,
      timeoutMs: 1000,
    })
    expect(tool.name).toBe(SANDBOX_BASH_NAME)
  })

  it('tells the model which checkout and branch it is working in', () => {
    const tool = createSandboxBashTool(toolContext(undefined), REPOS, 'story/rate-limit', {
      maxBytes: 1024,
      timeoutMs: 1000,
    })
    expect(tool.description).toContain('acme/api')
    expect(tool.description).toContain('story/rate-limit')
    expect(tool.description).toContain('no file-editing tool')
  })

  it('names every checkout and its directory, so the agent can reach both', () => {
    const tool = createSandboxBashTool(
      toolContext(undefined),
      [
        { repository: 'acme/web', directory: 'web' },
        { repository: 'acme/api', directory: 'api' },
      ],
      'story/checkout-flow',
      { maxBytes: 1024, timeoutMs: 1000 },
    )

    // A full-stack story reaches two trees from one shell, so the description
    // has to say which directory is which; the model cannot infer it.
    expect(tool.description).toContain('one per repository')
    expect(tool.description).toContain('- web/ — acme/web')
    expect(tool.description).toContain('- api/ — acme/api')
  })

  it('speaks of one checkout when the story names one repository', () => {
    const tool = createSandboxBashTool(toolContext(undefined), REPOS, 'story/x', {
      maxBytes: 1024,
      timeoutMs: 1000,
    })

    expect(tool.description).toContain("this story's checkout:")
    expect(tool.description).not.toContain('one per repository')
  })

  it('refuses rather than running anywhere when the session has no checkout', async () => {
    const tool = createSandboxBashTool(toolContext(undefined), REPOS, 'story/x', {
      maxBytes: 1024,
      timeoutMs: 1000,
    })
    await expect(tool.execute({ command: 'ls', description: 'list' }, { signal: new AbortController().signal } as never))
      .rejects.toThrow(/not bound to a story-run checkout/)
  })

  it('refuses a binding that names a machine but no directory on it', async () => {
    const tool = createSandboxBashTool(
      toolContext({ id: 'rh-1', name: 'build-box' }),
      REPOS,
      'story/x',
      { maxBytes: 1024, timeoutMs: 1000 },
    )
    await expect(tool.execute({ command: 'ls', description: 'list' }, { signal: new AbortController().signal } as never))
      .rejects.toThrow(/nowhere on the sandbox to run/)
  })
})

describe('the model route', () => {
  // A service registers itself on construction, so each case needs its own
  // context rather than a shared one.
  const construct = (config: ConstructorParameters<typeof StoryRunService>[1]) =>
    () => new StoryRunService(harness().ctx, config)

  it('refuses a half-stated route at load rather than at the first phase', () => {
    expect(construct({ provider: 'openrouter' })).toThrow(/set together or not at all/)
    expect(construct({ model: 'stealth/ox-alpha' })).toThrow(/set together or not at all/)
  })

  it('accepts a deployment that states both, and one that states neither', () => {
    expect(construct({})).not.toThrow()
    expect(construct({ provider: 'openrouter', model: 'stealth/ox-alpha' })).not.toThrow()
  })
})

describe('resuming after a restart', () => {
  it('picks up a run the previous process left mid-phase', async () => {
    const { ctx, handle } = harness({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    // The record a killed process leaves behind: a live phase with no driver.
    await handle.global.set({
      runs: [{
        id: 'stranded', projectId: 'proj-1', storyId: 'story-1', phase: 'planning',
        clarifications: [], reviews: [], fixes: [], checks: [], usage: [], events: [], sessions: {}, startedAt: 0, updatedAt: 0,
      }],
    } as never)
    const instance = new StoryRunService(ctx, {})
    const init = (instance as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    await init?.call(instance)

    // `start` for that story is refused because the resumed run holds it.
    await expect(instance.start({ projectId: 'proj-1', storyId: 'story-1' }))
      .rejects.toThrow(/already has a run in progress/)
  })

  it('leaves a run parked on an open round for the person who owns it', async () => {
    const { ctx, handle } = harness({ stories: [STORY], hosts: [HOST], hangProvisioning: true })
    await handle.global.set({
      runs: [{
        id: 'parked', projectId: 'proj-1', storyId: 'story-1', phase: 'clarifying',
        clarifications: [{ round: 1, questions: [], askedAt: 0 }],
        reviews: [], fixes: [], checks: [], usage: [], events: [], sessions: {}, startedAt: 0, updatedAt: 0,
      }],
    } as never)
    const instance = new StoryRunService(ctx, {})
    const init = (instance as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    await init?.call(instance)

    const listed = await instance.list({})
    expect(listed.runs[0]?.phase).toBe('clarifying')
  })
})

describe('how one phase agent turn ended', () => {
  /** One `turn/end` event carrying the reason under test. */
  const ended = (reason: unknown) =>
    [{ type: 'turn/end', seq: 1, time: 0, data: { turn: 1, reason } }] as never

  it('lets a completed turn speak for itself', () => {
    expect(turnFailure(ended({ kind: 'completed' }))).toBeUndefined()
  })

  it('names the provider failure a phase would otherwise report as bad formatting', () => {
    // The failure this pipeline used to record as "did not answer with the
    // agreed JSON": the request never ran, so the model never had a chance to
    // answer in any format at all.
    const failure = turnFailure(ended({
      kind: 'error',
      error: { code: 'RATE_LIMIT', message: '402: in_flight_budget_exhausted' },
    }))
    expect(failure).toContain('RATE_LIMIT')
    expect(failure).toContain('in_flight_budget_exhausted')
  })

  it('distinguishes a truncated answer, a cancelled turn, and a turn never opened', () => {
    expect(turnFailure(ended({ kind: 'max-tokens' }))).toContain('output-token ceiling')
    // The phase deadline cancels through this path, and the sentence it wrote
    // when it fired is the one a reader gets back.
    expect(turnFailure(ended({
      kind: 'aborted',
      reason: { kind: 'hook', reason: 'story-run: the 2700000ms phase deadline passed' },
    }))).toContain('2700000ms phase deadline passed')
    expect(turnFailure(ended({ kind: 'aborted', reason: { kind: 'user' } }))).toContain('cancelled (user)')
    expect(turnFailure(ended({ kind: 'blocked' }))).toContain('blocked')
    expect(turnFailure([])).toContain('never opened a turn')
  })
})

describe('what usage is priced at', () => {
  /** A service whose store already holds one run that spent on `model`. */
  async function priced(
    config: ConstructorParameters<typeof StoryRunService>[1],
    model: string,
    catalogueRates: NonNullable<HarnessScript['catalogueRates']>,
  ) {
    const { ctx, handle } = harness({ stories: [STORY], hosts: [HOST], catalogueRates })
    await handle.global.set({
      runs: [{
        id: 'spent', projectId: 'proj-1', storyId: 'story-1', phase: 'done',
        clarifications: [], reviews: [], fixes: [], checks: [], events: [], sessions: {}, startedAt: 0, updatedAt: 0,
        usage: [{ role: 'code', provider: 'openrouter', model, inputTokens: 10, outputTokens: 5, at: 0 }],
      }],
    } as never)
    const instance = new StoryRunService(ctx, config)
    const init = (instance as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    await init?.call(instance)
    return instance
  }

  it('prices a run from the provider catalogue, with no rate table to maintain', async () => {
    const instance = await priced({}, 'anthropic/claude-sonnet-4.5', {
      'anthropic/claude-sonnet-4.5': { input: 3, output: 15, cacheRead: 0.3 },
    })
    const { pricing } = await instance.pricing()
    expect(pricing['anthropic/claude-sonnet-4.5'])
      .toEqual({ input: 3, output: 15, cacheRead: 0.3, source: 'catalogue' })
  })

  it('lets a deployment override the catalogue, because a negotiated rate is only theirs to know', async () => {
    const instance = await priced(
      { modelPricing: { 'anthropic/claude-sonnet-4.5': { input: 1.5, output: 7.5 } } },
      'anthropic/claude-sonnet-4.5',
      { 'anthropic/claude-sonnet-4.5': { input: 3, output: 15 } },
    )
    const { pricing } = await instance.pricing()
    expect(pricing['anthropic/claude-sonnet-4.5'])
      .toEqual({ input: 1.5, output: 7.5, source: 'configured' })
  })

  it('leaves a model nobody prices out, rather than giving it a guessed rate', async () => {
    const instance = await priced({}, 'stealth/ox-alpha', {})
    const { pricing } = await instance.pricing()
    expect(pricing['stealth/ox-alpha']).toBeUndefined()
  })
})

/* ------------------------------------------------- specification packets */

describe('a run whose clone never happened', () => {
  /** Exactly what `start` writes before provisioning has created anything. */
  const unprovisioned = {
    id: 'r9', projectId: 'p1', storyId: 's1', phase: 'failed' as const,
    sandbox: {
      sandboxId: 'rh-1', sandboxName: 'build-box',
      workdir: '', workBranch: '', repositories: [],
    },
    clarifications: [], reviews: [], fixes: [], checks: [], usage: [], events: [], sessions: {},
    startedAt: 1, updatedAt: 2,
  }

  it('still loads, because the whole run list is parsed as one document', () => {
    // The failure this guards: `start` stamps the machine immediately and the
    // checkout's own facts only at provisioning, so a run that failed before
    // its clone carries empty strings. Requiring them non-empty made ONE such
    // run refuse the domain — and with it the entire harness — at boot.
    const parsed = storyRunSchema.parse(unprovisioned) as { sandbox: { workdir: string } }
    expect(parsed.sandbox.workdir).toBe('')
  })

  it('keeps the machine that refused the clone, which is why the stub is written at all', () => {
    const parsed = storyRunSchema.parse(unprovisioned) as {
      sandbox: { sandboxName: string; repositories: readonly unknown[] }
    }
    expect(parsed.sandbox.sandboxName).toBe('build-box')
    // Which repositories the run takes is resolved at provisioning, so a run
    // that failed before its clone names none — and must still load.
    expect(parsed.sandbox.repositories).toEqual([])
  })

  it('still refuses a record naming no machine at all', () => {
    expect(() => storyRunSchema.parse({
      ...unprovisioned,
      sandbox: { ...unprovisioned.sandbox, sandboxId: '' },
    })).toThrow()
  })
})

describe('specDigest', () => {
  const packet = {
    key: 'pcr-builder-01',
    title: 'PCR builder',
    status: 'draft',
    shape: 'artifact-generator',
    riskTier: 'high',
    transactions: [
      { id: 'T-1', name: 'open-or-create', endpoints: ['GET /builder/part/{n}'], ac: ['AC-OPEN-01'] },
    ],
    guards: [
      { id: 'G-PCB-01', mode: 'hard', on: ['T-1'], rule: 'one PCR per part' },
      { id: 'G-PP-04', mode: 'warn', on: ['T-6'], rule: 'releaser must not be the author' },
    ],
    stateMachines: [
      { entity: 'document_lifecycle', states: ['draft', 'in_review', 'released'], terminal: ['released'] },
    ],
    screens: ['pcr-builder'],
    protectedPaths: ['builder/migrations/'],
    openDecisions: [
      { id: 'OD-1', decision: 'which migration binds release', loadBearing: false, ruling: 'a new column' },
      { id: 'OD-2', decision: 'where the queue lives', loadBearing: true },
    ],
    doneWhen: 'all AC ids green',
  }

  it('gives transactions and guards in full, because they are the contract', () => {
    const digest = specDigest(packet)
    expect(digest).toContain('T-1 open-or-create — GET /builder/part/{n}  [AC-OPEN-01]')
    expect(digest).toContain('G-PCB-01 (hard on T-1): one PCR per part')
    expect(digest).toContain('G-PP-04 (warn on T-6)')
  })

  it('names protected paths so the coding agent knows what not to touch', () => {
    expect(specDigest(packet)).toContain('builder/migrations/')
  })

  it('carries a settled decision as settled, and never repeats an unsettled one as guidance', () => {
    const digest = specDigest(packet)
    expect(digest).toContain('OD-1: which migration binds release → a new column')
    expect(digest).not.toContain('OD-2')
  })

  it('states the packet own completion condition', () => {
    expect(specDigest(packet)).toContain('all AC ids green')
  })

  it('states the declared lifecycle, so no phase invents a state name', () => {
    const digest = specDigest(packet)
    expect(digest).toContain('document_lifecycle: draft | in_review | released')
    expect(digest).toContain('terminal: released')
    // Blunt on purpose: the failure this prevents is an agent answering
    // "completed" where the packet said "done", which then fails every guard.
    expect(digest).toContain('never invent or rename one')
  })

  it('omits every section a packet did not fill in', () => {
    const bare = specDigest({
      key: 'k', title: 't', transactions: [], guards: [], stateMachines: [], screens: [],
      protectedPaths: [], openDecisions: [],
    })
    expect(bare).toBe('')
  })
})

describe('openDecisionQuestions', () => {
  const decisions = [
    { id: 'OD-1', decision: 'settled already', loadBearing: true, ruling: 'do it this way' },
    { id: 'OD-2', decision: 'genuinely open and load-bearing', loadBearing: true },
    { id: 'OD-3', decision: 'open but not load-bearing', loadBearing: false },
  ]

  it('asks only the open, load-bearing decisions', () => {
    const questions = openDecisionQuestions(decisions, 5)
    expect(questions.map(question => question.id)).toEqual(['OD-2'])
    expect(questions[0]?.prompt).toBe('genuinely open and load-bearing')
  })

  it('asks as free text, because a ruling is not a menu', () => {
    const [question] = openDecisionQuestions(decisions, 5)
    expect(question?.control.kind).toBe('text')
    expect(question?.allowCustom).toBe(false)
  })

  it('respects the round ceiling', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      id: `OD-${String(index)}`, decision: 'open', loadBearing: true,
    }))
    expect(openDecisionQuestions(many, 3)).toHaveLength(3)
  })

  it('asks nothing when the packet settled everything that matters', () => {
    expect(openDecisionQuestions([decisions[0] as never, decisions[2] as never], 5)).toEqual([])
  })
})

describe('acceptance gating', () => {
  const spec = {
    packetId: 'p1',
    packetKey: 'pcr-builder-01',
    title: 'PCR builder',
    directory: '.dsh/spec/pcr-builder-01',
    paths: ['.dsh/spec/pcr-builder-01/SPEC.md'],
    acceptanceIds: ['AC-1', 'AC-2', 'AC-3'],
    goldenSet: ['AC-1', 'AC-2'],
  }

  const review = (
    pass: number,
    acceptance: readonly { id: string; status: 'pass' | 'fail' | 'unverified'; note: string }[],
  ): StoryReview => ({
    kind: 'code-review', pass, findings: [], verdict: 'approved', acceptance, completedAt: pass,
  })

  it('takes the newest verdict, because a later pass judged a later branch', () => {
    const reviews = [
      review(1, [{ id: 'AC-1', status: 'fail', note: 'missing' }]),
      review(2, [{ id: 'AC-1', status: 'pass', note: 'fixed' }]),
    ]
    expect(latestAcceptance(reviews, 'AC-1')?.status).toBe('pass')
    expect(latestAcceptance(reviews, 'AC-9')).toBeUndefined()
  })

  it('treats an unjudged golden criterion as unmet, not as fine', () => {
    const reviews = [review(1, [{ id: 'AC-1', status: 'pass', note: '' }])]
    expect(goldenSetFailures(spec, reviews)).toEqual(['AC-2'])
  })

  it('treats an unverified criterion as unmet, because nobody could check it', () => {
    const reviews = [review(1, [
      { id: 'AC-1', status: 'pass', note: '' },
      { id: 'AC-2', status: 'unverified', note: 'needs a running system' },
    ])]
    expect(goldenSetFailures(spec, reviews)).toEqual(['AC-2'])
  })

  it('is satisfied only when every golden id passes', () => {
    const reviews = [review(1, [
      { id: 'AC-1', status: 'pass', note: '' },
      { id: 'AC-2', status: 'pass', note: '' },
      { id: 'AC-3', status: 'fail', note: 'not golden, does not block' },
    ])]
    expect(goldenSetFailures(spec, reviews)).toEqual([])
  })

  it('gates nothing for a run with no packet or no golden set', () => {
    expect(goldenSetFailures(undefined, [])).toEqual([])
    expect(goldenSetFailures({ ...spec, goldenSet: [] }, [])).toEqual([])
  })
})

describe('a packet-backed prompt', () => {
  const brief = {
    title: 'Build the PCR builder',
    description: 'also please use tabs',
    acceptanceCriteria: '',
    repositories: ['acme/erp'],
    spec: {
      key: 'pcr-builder-01',
      title: 'PCR builder',
      digest: '### Transactions\n- T-1 open',
      documents: [
        { role: 'spec', path: '.dsh/spec/pcr-builder-01/SPEC.md' },
        { role: 'scenarios', path: '.dsh/spec/pcr-builder-01/scenarios.yaml' },
      ],
      acceptanceIds: ['AC-1', 'AC-2'],
      goldenSet: ['AC-1'],
    },
  }

  it('points the agent at the files rather than inlining the specification', () => {
    const prompt = buildPlanPrompt('brief', brief, [])
    expect(prompt).toContain('.dsh/spec/pcr-builder-01/SPEC.md')
    expect(prompt).toContain('IN THIS WORKING COPY')
    expect(prompt).toContain('### Transactions')
  })

  it('subordinates the story description to the packet instead of averaging them', () => {
    const prompt = buildPlanPrompt('brief', brief, [])
    expect(prompt).toContain('also please use tabs')
    expect(prompt).toContain('ADDENDUM to the packet')
    expect(prompt.indexOf('specification packet pcr-builder-01'))
      .toBeLessThan(prompt.indexOf('also please use tabs'))
  })

  it('asks a review for a verdict per criterion, marking which ones block', () => {
    const plan = { summary: 's', steps: [], markdown: '', producedAt: 0 }
    const prompt = buildReviewPrompt('brief', brief, plan, 'diff')
    expect(prompt).toContain('- AC-1   [GOLDEN — a failure here blocks the change]')
    expect(prompt).toContain('- AC-2')
    expect(prompt).toContain('"acceptance":[{"id":"AC-XXX-01"')
    expect(prompt).toContain('scenarios.yaml')
  })

  it('never asks a packet-less review for a criteria table it would have to invent', () => {
    const plan = { summary: 's', steps: [], markdown: '', producedAt: 0 }
    const { spec: _dropped, ...plain } = brief
    const prompt = buildReviewPrompt('brief', plain, plan, 'diff')
    expect(prompt).not.toContain('"acceptance"')
    expect(prompt).toContain('### Requirement')
  })
})

/** Whether this machine has git, to exercise a pathspec against instead of asserting on it. */
function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const GIT = hasGit()

describe('lockfileExclusions', () => {
  it('names every lockfile it claims to, with glob magic', () => {
    const spec = lockfileExclusions()
    for (const name of GENERATED_LOCKFILES) expect(spec).toContain(`:(exclude,glob)**/${name}`)
  })
})

describe.skipIf(!GIT)('lockfileExclusions, executed', () => {
  it('drops lockfiles at any depth and keeps everything else', () => {
    // Run against real git, because a pathspec that is subtly wrong does not
    // error — it silently stops excluding, and the diff quietly goes back to
    // being mostly lockfile.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-lockspec-'))
    const git = (...args: readonly string[]): string =>
      execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'test')
    writeFileSync(join(dir, 'README.md'), 'base\n', 'utf8')
    git('add', '-A')
    git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD').trim()

    mkdirSync(join(dir, 'apps', 'web'), { recursive: true })
    for (const [path, body] of [
      ['package-lock.json', '{"lock":1}\n'],
      ['apps/web/package-lock.json', '{"lock":2}\n'],
      ['apps/web/yarn.lock', 'yarn\n'],
      // Hand-written and NOT a lockfile: the whole reason for glob magic, since
      // git's bare `*` matches across directory separators.
      ['my-package-lock.json', 'mine\n'],
      ['package.json', '{"deps":1}\n'],
      ['apps/web/main.ts', 'export const a = 1\n'],
    ] as const) {
      writeFileSync(join(dir, path), body, 'utf8')
    }
    git('add', '-A')

    const args = GENERATED_LOCKFILES.map(name => `:(exclude,glob)**/${name}`)
    const changed = git('diff', base, '--name-only', '--', ...args).split('\n').filter(Boolean).sort()

    expect(changed).toStrictEqual(['apps/web/main.ts', 'my-package-lock.json', 'package.json'])
  })
})

describe('parseDiffStat', () => {
  const SPLIT = '---dsh-diff-stat-split---'

  it('pairs each file counts with its status', () => {
    const entries = parseDiffStat([
      '17\t0\t.editorconfig',
      '3\t2\tsrc/app.ts',
      SPLIT,
      'A\t.editorconfig',
      'M\tsrc/app.ts',
      '',
    ].join('\n'))

    expect(entries).toStrictEqual([
      { path: '.editorconfig', status: 'added', additions: 17, deletions: 0, binary: false },
      { path: 'src/app.ts', status: 'modified', additions: 3, deletions: 2, binary: false },
    ])
  })

  it('reads a binary change as binary rather than as no change', () => {
    // git writes `-` for both counts. Zero would say the file is untouched.
    const [entry] = parseDiffStat(`-\t-\tpublic/logo.png\n${SPLIT}\nA\tpublic/logo.png\n`)
    expect(entry?.binary).toBe(true)
    expect(entry?.additions).toBe(0)
    expect(entry?.status).toBe('added')
  })

  it('calls a file modified when no status line names it', () => {
    const [entry] = parseDiffStat('1\t1\tsrc/app.ts\n')
    expect(entry?.status).toBe('modified')
  })

  it('skips a line it cannot read instead of losing the inventory', () => {
    const entries = parseDiffStat(`nonsense\n5\t1\tsrc/app.ts\n${SPLIT}\nM\tsrc/app.ts\n`)
    expect(entries.map(entry => entry.path)).toStrictEqual(['src/app.ts'])
  })

  it('yields nothing for empty output', () => {
    expect(parseDiffStat('')).toStrictEqual([])
  })
})

describe.skipIf(!GIT)('parseDiffStat, over real git output', () => {
  it('reads what git actually prints, including a deletion and a binary file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-diffstat-'))
    const git = (...args: readonly string[]): string =>
      execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'test')
    writeFileSync(join(dir, 'keep.md'), 'one\ntwo\n', 'utf8')
    writeFileSync(join(dir, 'gone.md'), 'bye\n', 'utf8')
    git('add', '-A')
    git('commit', '-qm', 'base')
    const base = git('rev-parse', 'HEAD').trim()

    writeFileSync(join(dir, 'keep.md'), 'one\ntwo\nthree\n', 'utf8')
    rmSync(join(dir, 'gone.md'))
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1\n', 'utf8')
    // A real binary blob, so git reports `-` counts rather than lines.
    writeFileSync(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0xff]))
    git('add', '-A')

    const stat = [
      git('diff', base, '--numstat', '--no-renames'),
      '---dsh-diff-stat-split---\n',
      git('diff', base, '--name-status', '--no-renames'),
    ].join('')

    const entries = parseDiffStat(stat)
    const byPath = new Map(entries.map(entry => [entry.path, entry]))

    expect(byPath.get('keep.md')).toMatchObject({ status: 'modified', additions: 1, deletions: 0 })
    expect(byPath.get('gone.md')?.status).toBe('deleted')
    expect(byPath.get('src/app.ts')).toMatchObject({ status: 'added', additions: 1 })
    expect(byPath.get('logo.png')).toMatchObject({ status: 'added', binary: true })
  })
})
