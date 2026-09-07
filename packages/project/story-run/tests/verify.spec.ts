/**
 * The machine checks a run runs against its own work: what a checkout is
 * judged to build and run with, the exact shell a sandbox is asked to execute,
 * and the verdict read back off it.
 *
 * The script tests RUN the rendered shell rather than asserting on its text.
 * That is deliberate and it is a scar: this repository has shipped a composed
 * script carrying `$((probe_port + '64'))` — a quoted operand in arithmetic is
 * a syntax error, not a safer literal — with a passing test that asserted the
 * broken string verbatim. Text assertions cannot see a syntax error. They are
 * kept here only for the properties execution cannot show, like which branch
 * an unreachable machine takes.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildCheckScript,
  detectRuntimeCheck,
  detectVerifyCommand,
  latestCheckRound,
  nextCheckPass,
  readCheckVerdict,
  renderCheckCommand,
  runtimeCheckScript,
  verifyFactsFrom,
} from '../src/verify.ts'
import { buildCheckFixPrompt } from '../src/prompts.ts'
import type { StoryRunCheck } from '../src/types.ts'

/** Whether this machine has a POSIX shell to run a composed script in. */
function hasShell(): boolean {
  try {
    execFileSync('sh', ['-c', 'exit 0'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const SHELL = hasShell()

/** Run one composed script and answer everything it printed. */
function runScript(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-check-'))
  const file = join(dir, 'check.sh')
  writeFileSync(file, script, 'utf8')
  try {
    return execFileSync('sh', [file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const failure = error as { stdout?: string }
    return failure.stdout ?? ''
  }
}

/* ------------------------------------------------------------------- facts */

describe('verifyFactsFrom', () => {
  it('reads scripts, both dependency blocks, and the lockfile', () => {
    const facts = verifyFactsFrom(
      JSON.stringify({
        scripts: { build: 'ng build', start: 'ng serve', broken: 42 },
        dependencies: { '@angular/core': '^20' },
        devDependencies: { typescript: '~5.8' },
      }),
      ['package.json', 'package-lock.json', 'src'],
    )

    expect(facts.scripts).toEqual(['build', 'start'])
    expect(facts.dependencies).toEqual(['@angular/core', 'typescript'])
    expect(facts.hasNpmLock).toBe(true)
  })

  it('degrades an absent or malformed manifest to empty facts', () => {
    // A checkout this cannot read is one to skip the check on, never one to
    // fail the run over.
    for (const manifest of [undefined, '', '   ', '{ not json', 'null', '"a string"', '[]']) {
      const facts = verifyFactsFrom(manifest, [])
      expect(facts.scripts).toEqual([])
      expect(facts.dependencies).toEqual([])
    }
  })
})

/* --------------------------------------------------------------- detection */

describe('detectVerifyCommand', () => {
  it('installs the way a fresh clone does when a lockfile is committed', () => {
    // The defect this check exists to surface is a lockfile nobody can
    // reproduce, and only `npm ci` fails on one.
    const command = detectVerifyCommand(verifyFactsFrom(
      JSON.stringify({ scripts: { build: 'ng build' } }),
      ['package-lock.json'],
    ))

    expect(command?.command).toBe('npm ci --no-audit --no-fund && npm run build')
  })

  it('resolves dependencies when no lockfile is committed, because ci refuses', () => {
    const command = detectVerifyCommand(verifyFactsFrom(
      JSON.stringify({ scripts: { build: 'vite build' } }),
      [],
    ))

    expect(command?.command).toBe('npm install --no-audit --no-fund && npm run build')
  })

  it('proposes nothing for a checkout with no build', () => {
    expect(detectVerifyCommand(verifyFactsFrom(JSON.stringify({ scripts: { test: 'x' } }), [])))
      .toBeUndefined()
  })
})

describe('detectRuntimeCheck', () => {
  it('gives Angular --port, because ng serve ignores a PORT variable', () => {
    const runtime = detectRuntimeCheck(verifyFactsFrom(
      JSON.stringify({ scripts: { start: 'ng serve' }, dependencies: { '@angular/core': '^20' } }),
      [],
    ))

    expect(runtime?.command).toBe('npm run start -- --host 127.0.0.1 --port {{port}}')
    expect(runtime?.command).not.toContain('PORT=')
    // ng serve rejects it, so pinning the port that way aborts the server.
    expect(runtime?.command).not.toContain('--strictPort')
  })

  it('pins the Vite port, or it walks to the next free one and the check loads nothing', () => {
    const runtime = detectRuntimeCheck(verifyFactsFrom(
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^7' } }),
      [],
    ))

    expect(runtime?.command).toContain('--strictPort')
  })

  it('leaves a checkout it cannot pin a port on unclaimed', () => {
    // A check that loads the wrong port reports a failure the change did not
    // cause, so an unrecognised framework skips rather than guesses.
    expect(detectRuntimeCheck(verifyFactsFrom(
      JSON.stringify({ scripts: { start: 'node server.js' } }),
      [],
    ))).toBeUndefined()
  })

  it('substitutes the port placeholder', () => {
    expect(renderCheckCommand('a {{port}} b {{port}}', 4321)).toBe('a 4321 b 4321')
  })
})

/* ----------------------------------------------------------------- verdict */

describe('readCheckVerdict', () => {
  it('reads the three verdicts and the reason token', () => {
    expect(readCheckVerdict('noise\ndsh-check: passed\n')).toEqual({ verdict: 'passed' })
    expect(readCheckVerdict('dsh-check: failed console\nline')).toEqual({ verdict: 'failed', reason: 'console' })
    expect(readCheckVerdict('dsh-check: skipped no-browser')).toEqual({ verdict: 'skipped', reason: 'no-browser' })
  })

  it('treats a missing or unknown verdict as a failure, never a pass', () => {
    // Silence is the one answer that must not read as success: a script killed
    // by its deadline prints nothing, and calling that clean would publish the
    // very thing the check exists to stop.
    expect(readCheckVerdict('').verdict).toBe('failed')
    expect(readCheckVerdict('dsh-check: probably-fine').verdict).toBe('failed')
  })
})

/* ------------------------------------------------------------------ rounds */

describe('latestCheckRound and nextCheckPass', () => {
  const check = (pass: number, verdict: StoryRunCheck['verdict']): StoryRunCheck => ({
    kind: 'build', pass, verdict, command: 'x', output: '', at: 0,
  })

  it('answers the newest round only', () => {
    // Reading every check ever recorded would re-send a failure a later round
    // already cleared.
    const round = latestCheckRound([check(1, 'failed'), check(2, 'passed'), check(2, 'skipped')])

    expect(round).toHaveLength(2)
    expect(round.every(entry => entry.pass === 2)).toBe(true)
  })

  it('counts the first round as 1 and then one past the highest', () => {
    expect(nextCheckPass([])).toBe(1)
    expect(nextCheckPass([check(1, 'failed')])).toBe(2)
    expect(nextCheckPass([check(1, 'failed'), check(2, 'failed')])).toBe(3)
  })
})

/* ------------------------------------------------------------------ prompt */

describe('buildCheckFixPrompt', () => {
  it('hands the agent the command and its output, not a summary of them', () => {
    const prompt = buildCheckFixPrompt([{
      kind: 'build',
      pass: 1,
      verdict: 'failed',
      command: 'npm ci && npm run build',
      output: 'TS1136: Property assignment expected.',
      at: 0,
    }])

    expect(prompt).toContain('npm ci && npm run build')
    expect(prompt).toContain('TS1136: Property assignment expected.')
    // The first line of a stack is usually the whole answer, so it travels
    // verbatim rather than as a paraphrase.
    expect(prompt).toContain('machine')
  })

  it('says so when the command printed nothing, rather than showing an empty block', () => {
    const prompt = buildCheckFixPrompt([{
      kind: 'runtime', pass: 2, verdict: 'failed', reason: 'no-listener',
      command: 'npm start', output: '   ', at: 0,
    }])

    expect(prompt).toContain('no-listener')
    expect(prompt).toContain('the command printed nothing')
  })
})

/* ------------------------------------------------------- executed scripts */

describe.skipIf(!SHELL)('buildCheckScript, executed', () => {
  it('passes when the command exits zero', () => {
    expect(runScript(buildCheckScript(tmpdir(), 'true'))).toContain('dsh-check: passed')
  })

  it('fails when the command exits non-zero', () => {
    expect(runScript(buildCheckScript(tmpdir(), 'exit 3'))).toContain('dsh-check: failed')
  })

  it('skips a checkout that is not there rather than reporting a broken build', () => {
    const missing = join(tmpdir(), 'dsh-definitely-not-a-checkout-9f2a')
    expect(runScript(buildCheckScript(missing, 'true'))).toContain('dsh-check: skipped no-checkout')
  })

  it('survives a command carrying quotes and semicolons as one command', () => {
    // The whole thing is one `sh -c` argument; an embedded semicolon must not
    // become a second command of the check script.
    const script = buildCheckScript(tmpdir(), "sh -c 'exit 0' && echo 'a; b'")
    expect(runScript(script)).toContain('dsh-check: passed')
  })
})

describe.skipIf(!SHELL)('runtimeCheckScript, executed', () => {
  it('skips on a machine with no browser instead of failing the run', () => {
    // A missing binary is not evidence the change is broken, and reporting one
    // would make every run on such a sandbox unpublishable.
    const script = runtimeCheckScript({
      workdir: tmpdir(),
      command: 'true',
      port: 4321,
      path: '/',
      waitSeconds: 1,
    })

    expect(runScript(script)).toContain('dsh-check: skipped no-browser')
  })

  it('is syntactically valid shell', () => {
    // `sh -n` parses without running, which is the check that would have
    // caught the quoted-arithmetic bug this suite exists to remember.
    const script = runtimeCheckScript({
      workdir: tmpdir(), command: 'npm start', port: 4321, path: '/', waitSeconds: 5,
    })
    const dir = mkdtempSync(join(tmpdir(), 'dsh-syntax-'))
    const file = join(dir, 'probe.sh')
    writeFileSync(file, script, 'utf8')

    expect(() => execFileSync('sh', ['-n', file], { stdio: 'ignore' })).not.toThrow()
  })

  it('never quotes an operand inside arithmetic', () => {
    const script = runtimeCheckScript({
      workdir: tmpdir(), command: 'npm start', port: 4321, path: '/', waitSeconds: 5,
    })

    for (const expression of script.matchAll(/\$\(\((?<body>[^)]*)\)\)/g)) {
      expect(expression.groups?.body).not.toContain("'")
      expect(expression.groups?.body).not.toContain('"')
    }
  })
})
