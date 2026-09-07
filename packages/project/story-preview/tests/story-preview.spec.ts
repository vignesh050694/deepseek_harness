/**
 * The story-preview domain's decisions, exercised where they are made: what a
 * checkout is judged to run, the exact shell a sandbox is asked to execute,
 * the bytes the tunnel actually carries, and the refusals `start` and `stop`
 * owe an operator.
 */

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { StoryPreviewService } from '../src/index.ts'
import { StoryPreviewError } from '../src/runtime.ts'
import { checkoutFacts, detectPreviewCommand, portInCommand, portIsMovable, renderCommand, DEFAULT_PREVIEW_PORT } from '../src/detect.ts'
import {
  freePortScript,
  launchScript,
  livenessScript,
  logScript,
  portProbeScript,
  reclaimPortScript,
  stopScript,
} from '../src/script.ts'
import { openTunnel, probePort, waitForPort } from '../src/tunnel.ts'
import type { StoryPreview } from '../src/types.ts'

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

/* ------------------------------------------------------------------ detect */

describe('detectPreviewCommand', () => {
  it('claims a Django checkout from manage.py, ahead of any npm script', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['manage.py', 'package.json', 'requirements.txt'],
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^5' } }),
    ))
    expect(proposal?.command).toBe('python manage.py runserver 127.0.0.1:{{port}}')
    expect(proposal?.remotePort).toBe(8000)
    expect(proposal?.confidence).toBe('high')
  })

  it('claims a Python package run as a module, which no root listing can see', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['app', 'tests', 'README.md', 'app/main.py'],
      undefined,
    ))

    expect(proposal?.command).toBe('PORT={{port}} python3 -m app.main')
    expect(proposal?.evidence).toContain('app/main.py')
    // The port is a guess: nothing in the checkout says which variable the
    // app reads, so the operator is told to check before starting.
    expect(proposal?.confidence).toBe('low')
  })

  it('runs a package directly when its entry is __main__.py', () => {
    const proposal = detectPreviewCommand(checkoutFacts(['svc', 'svc/__main__.py'], undefined))

    expect(proposal?.command).toBe('PORT={{port}} python3 -m svc')
  })

  it('leaves a Flask checkout to the Flask rule, module entry or not', () => {
    const proposal = detectPreviewCommand(checkoutFacts(['app.py', 'app', 'app/main.py'], undefined))

    expect(proposal?.command).toContain('flask --app app')
  })

  it('proposes nothing for a checkout whose only main.py is at the root', () => {
    // A root main.py is not a package entry, and `python -m main` would be a
    // different command with different semantics.
    expect(detectPreviewCommand(checkoutFacts(['main.py', 'README.md'], undefined))).toBeUndefined()
  })

  it('pins the Vite port with --strictPort so the tunnel cannot land on nothing', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['package.json', 'src'],
      JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^5' } }),
    ))
    expect(proposal?.command).toContain('--strictPort')
    expect(proposal?.command).toContain('--host 127.0.0.1')
    expect(proposal?.remotePort).toBe(DEFAULT_PREVIEW_PORT)
  })

  it('gives Angular --port, because ng serve ignores a PORT variable', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['package.json', 'angular.json', 'src'],
      JSON.stringify({
        scripts: { start: 'ng serve', build: 'ng build' },
        dependencies: { '@angular/core': '^20.0.0' },
      }),
    ))

    expect(proposal?.command).toBe(
      'NG_FORCE_TTY=false npm run start -- --host 127.0.0.1 --port {{port}}',
    )
    expect(proposal?.command).not.toContain('PORT=')
    // A launched preview has no stdin, so ng serve's "use a different port?"
    // prompt reads EOF and takes the CLI down with an unhandled exception. The
    // port being taken is worth one readable line, not a stack trace.
    expect(proposal?.command).toContain('NG_FORCE_TTY=false')
    // ng serve rejects it outright, so pinning the port this way would abort
    // the server rather than bind it.
    expect(proposal?.command).not.toContain('--strictPort')
    expect(proposal?.confidence).toBe('high')
    expect(proposal?.remotePort).toBe(DEFAULT_PREVIEW_PORT)
  })

  it('keeps an Angular project that also declares vite on the Angular rule', () => {
    // Angular's builder runs Vite underneath, so the dependency can legitimately
    // be declared; --strictPort would then break the server it aims to pin.
    const proposal = detectPreviewCommand(checkoutFacts(
      ['package.json', 'angular.json'],
      JSON.stringify({
        scripts: { start: 'ng serve' },
        dependencies: { '@angular/core': '^20.0.0' },
        devDependencies: { vite: '^7' },
      }),
    ))

    expect(proposal?.command).not.toContain('--strictPort')
    expect(proposal?.evidence).toContain('@angular/core')
  })

  it('binds Next to loopback rather than accepting its routable default', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['package.json'],
      JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '^14' } }),
    ))
    expect(proposal?.command).toBe('npm run dev -- -H 127.0.0.1 -p {{port}}')
    expect(proposal?.remotePort).toBe(3000)
  })

  it('offers an unrecognised dev script at low confidence, because the port is a guess', () => {
    const proposal = detectPreviewCommand(checkoutFacts(
      ['package.json'],
      JSON.stringify({ scripts: { serve: 'node server.js' } }),
    ))
    expect(proposal?.confidence).toBe('low')
    expect(proposal?.command).toBe('PORT={{port}} npm run serve')
  })

  it('claims Flask from either conventional entry file', () => {
    expect(detectPreviewCommand(checkoutFacts(['app.py'], undefined))?.command)
      .toContain('--app app')
    expect(detectPreviewCommand(checkoutFacts(['wsgi.py'], undefined))?.command)
      .toContain('--app wsgi')
  })

  it('answers nothing for a checkout with no way to run it', () => {
    expect(detectPreviewCommand(checkoutFacts(['README.md', 'LICENSE'], undefined))).toBeUndefined()
    expect(detectPreviewCommand(checkoutFacts([], JSON.stringify({ name: 'x' })))).toBeUndefined()
  })
})

describe('checkoutFacts', () => {
  it('degrades a malformed manifest to no scripts rather than failing the preview', () => {
    const facts = checkoutFacts(['manage.py', 'package.json'], '{ not json')
    expect(facts.scripts).toEqual({})
    expect(facts.dependencies).toEqual([])
    // The Django rule still claims it, which is the point of degrading.
    expect(detectPreviewCommand(facts)?.remotePort).toBe(8000)
  })

  it('reads dependencies from both blocks and ignores non-string scripts', () => {
    const facts = checkoutFacts(['package.json'], JSON.stringify({
      scripts: { dev: 'vite', broken: 42 },
      dependencies: { react: '^18' },
      devDependencies: { vite: '^5' },
    }))
    expect(facts.dependencies).toEqual(['react', 'vite'])
    expect(facts.scripts).toEqual({ dev: 'vite' })
  })

  it('treats an absent, empty, or non-object manifest alike', () => {
    for (const manifest of [undefined, '', '   ', 'null', '"a string"']) {
      expect(checkoutFacts(['a'], manifest).dependencies).toEqual([])
    }
  })
})

describe('renderCommand', () => {
  it('substitutes every occurrence of the port placeholder', () => {
    expect(renderCommand('a {{port}} b {{port}}', 5173)).toBe('a 5173 b 5173')
  })
})

describe('portIsMovable', () => {
  it('may move an unpinned port when the command carries the placeholder', () => {
    expect(portIsMovable('npm start -- --port {{port}}', false)).toBe(true)
  })

  it('will not move a port a person pinned', () => {
    expect(portIsMovable('npm start -- --port {{port}}', true)).toBe(false)
  })

  it('will not move a port the command names in its own text', () => {
    // The case that actually happens: a surface shows the last RENDERED command
    // for editing and hands it straight back, placeholder already substituted.
    // Moving the port then binds the server to 5173 and points the tunnel at
    // 5174 — a preview that starts, looks healthy, and serves nothing.
    expect(portIsMovable('npm start -- --port 5173', false)).toBe(false)
    expect(portIsMovable('PORT=5173 npm start', false)).toBe(false)
  })
})

/* ------------------------------------------------------------------ script */

describe('portInCommand', () => {
  it('reads the port a rendered command names, because that is the port it will bind', () => {
    expect(portInCommand('npm run start -- --host 127.0.0.1 --port 5177')).toBe(5177)
  })

  it('answers nothing while the placeholder is still there, since no port is chosen yet', () => {
    expect(portInCommand('npm run start -- --host 127.0.0.1 --port {{port}}')).toBeUndefined()
  })

  it('reads a compound command from the stanza that starts the server, not the ones before it', () => {
    expect(portInCommand(
      'PATH=/tmp/node-v22.22.3-linux-x64/bin:$PATH; git fetch origin story/x'
      + ' && git checkout FETCH_HEAD && npm ci && npm run start -- --host 127.0.0.1 --port 5177',
    )).toBe(5177)
  })

  it('reads every form this package itself proposes', () => {
    expect(portInCommand('python manage.py runserver 127.0.0.1:8000')).toBe(8000)
    expect(portInCommand('npm run dev -- -H 127.0.0.1 -p 3000')).toBe(3000)
    expect(portInCommand('npm run dev -- --port=5188')).toBe(5188)
    expect(portInCommand('PORT=4321 npm run dev')).toBe(4321)
    expect(portInCommand('NG_FORCE_TTY=false npm run start -- --host 127.0.0.1 --port 5199')).toBe(5199)
  })

  it('reads the number whole, so a longer port is never read as a shorter one', () => {
    expect(portInCommand('npm run dev -- --port 51730')).toBe(51730)
  })

  it('answers nothing rather than guessing from a flag that is not a port', () => {
    expect(portInCommand('npm start')).toBeUndefined()
    expect(portInCommand('mkdir -p build && npm start')).toBeUndefined()
    expect(portInCommand('npm run dev -- --port 99999')).toBeUndefined()
  })
})

describe('portProbeScript', () => {
  const script = portProbeScript(5173)

  it('answers busy, free, or unknown and nothing else', () => {
    expect(script).toContain('echo busy')
    expect(script).toContain('echo free')
    expect(script).toContain('echo unknown')
  })

  it('degrades to unknown rather than claiming a port is free', () => {
    // A machine with neither ss nor netstat has told us nothing. Reporting
    // `free` there would reintroduce the silent wrong-application case this
    // probe exists to prevent.
    const branches = script.split(/\r?\n/).filter(line => line.trim().startsWith('echo '))

    expect(branches.at(-1)?.trim()).toBe('echo unknown')
  })

  it('does not match a port that merely contains the one asked about', () => {
    // `:51730` and `:15173` both contain `5173`; only `:5173` followed by
    // whitespace is this port.
    expect(script).toContain('[:.]${probe_port}[[:space:]]')
  })

  it('quotes the port instead of interpolating it into shell syntax', () => {
    expect(portProbeScript(4200)).toContain("probe_port='4200'")
  })
})

describe('freePortScript', () => {
  const script = freePortScript(5173, 64)

  it('walks upward from the base and stops at the first free port', () => {
    expect(script).toContain('probe_port=5173')
    expect(script).toContain('probe_end=5237')
    expect(script).toContain('probe_port=$((probe_port + 1))')
    expect(script).toContain('while [ "$probe_port" -lt "$probe_end" ]; do')
  })

  it('never quotes an operand inside arithmetic', () => {
    // `$((probe_port + '64'))` is a shell SYNTAX ERROR, not a safer literal.
    // It left probe_end unset, the loop never ran, and a sandbox with sixty
    // free ports reported none. Quoting numbers here is the bug, not the guard.
    for (const expression of script.matchAll(/\$\(\((?<body>[^)]*)\)\)/g)) {
      expect(expression.groups?.body).not.toContain("'")
      expect(expression.groups?.body).not.toContain('"')
    }
  })

  it('hands back the base unchanged when the machine has no tool to ask with', () => {
    // Not `none`: a missing ss and netstat is no evidence the port is taken,
    // and the launch must still behave as it did before this search existed.
    const branch = script.split(/\r?\n/).find(line => line.trim().startsWith('else printf'))

    expect(branch).toContain('"$probe_port"')
    expect(branch).toContain('exit 0')
  })

  it('says none when the whole span is occupied, rather than a wrong port', () => {
    // String.raw: the script text carries the two characters `\` and `n` for
    // printf to interpret, not a newline.
    expect(script.trimEnd().endsWith(String.raw`printf 'none\n'`)).toBe(true)
  })

  it('anchors the netstat match so a longer port cannot satisfy it', () => {
    expect(script).toContain('[:.]${probe_port}[[:space:]]')
  })
})

describe('launchScript', () => {
  const script = launchScript({ workdir: '/srv/run', command: 'npm run dev' })

  it('detaches every stream so the exec channel can close', () => {
    expect(script).toContain('< /dev/null')
    expect(script).toContain('>> .dsh/preview.log 2>&1 &')
  })

  it('runs the command in the named checkout while the log stays at the run root', () => {
    const nested = launchScript({ workdir: '/srv/run', directory: 'api', command: 'npm run dev' })

    // cd into the run directory first, so the log and pid land outside every
    // checkout and cannot reach a commit; the server itself runs in the repo.
    expect(nested).toContain("cd '/srv/run'")
    expect(nested).toContain("nohup sh -c 'cd '\\''api'\\'' && npm run dev'")
    expect(nested).toContain('>> .dsh/preview.log 2>&1 &')
  })

  it('runs in the run directory itself when no checkout is named', () => {
    expect(script).toContain("nohup sh -c 'npm run dev'")
  })

  it('passes the operator command as one quoted argument', () => {
    const quoted = launchScript({ workdir: '/srv/run', command: "sh -c 'a; b' && c" })
    // The whole command survives as a single sh -c argument: the embedded
    // semicolon must not become a second command of the launch script.
    expect(quoted).toContain("nohup sh -c 'sh -c '\\''a; b'\\'' && c'")
  })

  it('truncates the log so a reader is not handed the previous attempt', () => {
    expect(script).toContain(': > .dsh/preview.log')
  })

  it('fails the launch when the command dies immediately', () => {
    expect(script).toContain('if ! kill -0 "$preview_pid" 2>/dev/null; then')
    expect(script).toContain('exit 1')
  })

  it('prints the pid last, so the caller records what it must later kill', () => {
    expect(script.trim().split('\n').at(-1)).toBe('printf \'%s\\n\' "$preview_pid"')
  })

  it('exports configured environment before the command', () => {
    const withEnv = launchScript({ workdir: '/srv/run', command: 'x', env: { A: "b'c" } })
    expect(withEnv).toContain("export A='b'\\''c'")
    expect(withEnv.indexOf('export A=')).toBeLessThan(withEnv.indexOf('nohup'))
  })
})

describe('stopScript', () => {
  const script = stopScript('/srv/run')

  it('collects the whole descendant tree before it signals anything', () => {
    // The order is the point: every pid is known before the first kill, so the
    // reparenting each kill causes cannot move a process out of reach.
    expect(script).toContain('ps -eo pid=,ppid=')
    expect(script.indexOf('preview_tree="$preview_tree $preview_frontier"'))
      .toBeLessThan(script.indexOf('kill -TERM "$preview_target"'))
  })

  it('bounds the walk, so a parent cycle cannot spin the stop forever', () => {
    expect(script).toContain('[ "$preview_depth" -lt 16 ]')
  })

  it('falls back to one generation on a machine whose process table it cannot read', () => {
    expect(script).toContain('ps -eo pid=,ppid= >/dev/null 2>&1')
    expect(script.indexOf('pkill -TERM -P')).toBeLessThan(script.indexOf('kill -TERM "$preview_pid"'))
  })

  it('escalates to KILL and always exits zero', () => {
    expect(script).toContain('pkill -KILL -P')
    expect(script).toContain('kill -KILL "$preview_target"')
    expect(script.trim().endsWith('exit 0')).toBe(true)
  })

  it('survives a checkout that is already gone', () => {
    expect(script).toContain('|| exit 0')
  })
})

describe.skipIf(!SHELL)('stopScript, executed', () => {
  /**
   * Run a stop script against a stand-in process table, and answer what it
   * tried to kill.
   *
   * `ps`, `kill` and `sleep` are replaced by shell FUNCTIONS rather than by
   * files on PATH: `kill` is a shell builtin, so a file could never shadow it,
   * and a test that let the real builtin through would signal whatever pids the
   * table happens to name on the machine running the suite.
   *
   * @param table - the stand-in `pid ppid` lines the walk reads.
   * @param workdir - the directory holding the pid file.
   * @returns every line the script's kills produced, in order.
   */
  function runStop(table: readonly string[], workdir: string): string {
    // Echoed line by line: a printf format string would need an escape that
    // survives both this file and the shell, and there is nothing to gain by it.
    const emit = table.map(line => `echo "${line}"`).join('; ')
    const harnessScript = [
      `ps() { ${emit}; }`,
      'kill() { echo "kill $*"; }',
      'sleep() { :; }',
      `. "${workdir}/stop.sh"`,
    ].join('\n')
    const file = join(workdir, 'harness.sh')
    writeFileSync(file, `${harnessScript}\n`, 'utf8')
    return execFileSync('sh', [file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  }

  it('kills a grandchild, which is where a dev server actually lives', () => {
    // `sh -c` runs `npm run start`, npm runs a shell of its own, and that shell
    // runs the server holding the port. Signalling by parent reaches one
    // generation and leaves that server alive, still holding the port — which
    // is why a later launch is told the port it was given is already in use.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-stop-'))
    mkdirSync(join(dir, '.dsh'), { recursive: true })
    writeFileSync(join(dir, '.dsh', 'preview.pid'), '100\n', 'utf8')
    writeFileSync(join(dir, 'stop.sh'), `${stopScript(dir)}\n`, 'utf8')

    const killed = runStop(['100 1', '200 100', '300 200', '400 300', '500 1'], dir)

    // Only running it proves the walk reaches past the first generation; the
    // script's text says nothing about how deep `ps` actually goes.
    expect(killed).toContain('kill -TERM 400')
    expect(killed).toContain('kill -TERM 300')
    expect(killed).toContain('kill -TERM 200')
    expect(killed).toContain('kill -TERM 100')
    // Deepest first: a parent still alive when its child dies may replace it.
    expect(killed.indexOf('kill -TERM 400')).toBeLessThan(killed.indexOf('kill -TERM 100'))
    expect(killed).toContain('kill -KILL 400')
    expect(existsSync(join(dir, '.dsh', 'preview.pid'))).toBe(false)
  })

  it('signals nothing outside the tree it was asked to stop', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-stop-'))
    mkdirSync(join(dir, '.dsh'), { recursive: true })
    writeFileSync(join(dir, '.dsh', 'preview.pid'), '100\n', 'utf8')
    writeFileSync(join(dir, 'stop.sh'), `${stopScript(dir)}\n`, 'utf8')

    // 500 and its child 600 are another run's preview on the same sandbox.
    const killed = runStop(['100 1', '200 100', '500 1', '600 500'], dir)

    expect(killed).not.toContain(' 500')
    expect(killed).not.toContain(' 600')
  })

  it('parses on a POSIX shell, quoting and placeholders and all', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-syntax-'))
    const scripts: readonly (readonly [string, string])[] = [
      ['stop.sh', stopScript("/srv/it's run")],
      ['launch.sh', launchScript({ workdir: "/srv/it's run", command: 'npm run dev', env: { A: "b'c" } })],
      ['probe.sh', portProbeScript(5173)],
      ['free.sh', freePortScript(5173, 64)],
      ['live.sh', livenessScript('/srv/run')],
      ['log.sh', logScript('/srv/run', 2048)],
    ]
    for (const [name, text] of scripts) {
      const file = join(dir, name)
      writeFileSync(file, text, 'utf8')
      expect(() => execFileSync('sh', ['-n', file], { stdio: 'ignore' })).not.toThrow()
    }
  })
})


describe('reclaimPortScript', () => {
  const script = reclaimPortScript('/srv/run', 5177)

  it('decides ownership by the holder cwd, never by the port alone', () => {
    expect(script).toContain('readlink "/proc/$reclaim_pid/cwd"')
    expect(script).toContain('"$reclaim_root"|"$reclaim_root"/*)')
  })

  it('asks more than one way, and treats no answer as not mine', () => {
    expect(script).toContain('command -v ss')
    expect(script).toContain('command -v lsof')
    // An unreadable cwd falls to the `*)` arm, which only records `foreign`.
    expect(script.indexOf('reclaim_foreign=yes')).toBeGreaterThan(script.indexOf('reclaim_cwd='))
  })
})

describe.skipIf(!SHELL)('reclaimPortScript, executed', () => {
  /**
   * Run a reclaim against stand-in listeners.
   *
   * `ss` and `readlink` are files on PATH here rather than shell functions,
   * because the script reaches them through `command -v` — which a function
   * would satisfy without proving the real lookup works. `kill` stays the real
   * builtin, so what the script spares or reaps is observed on live processes
   * rather than taken from a trace.
   *
   * @param holders - the pids the port appears to be held by, and the cwd each reports.
   * @param root - the run directory that bounds what may be reaped.
   * @returns the verdict the script printed.
   */
  /**
   * Whether a pid still exists.
   * @param pid - the process to ask about.
   * @returns whether signalling it would reach something.
   */
  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  function runReclaim(holders: readonly { pid: number; cwd: string }[], root: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-reclaim-'))
    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })

    const users = holders.map(h => `("node",pid=${String(h.pid)},fd=23)`).join(',')
    writeFileSync(
      join(bin, 'ss'),
      `#!/bin/sh\necho 'LISTEN 0 511 127.0.0.1:5177 0.0.0.0:* users:(${users})'\n`,
      { encoding: 'utf8', mode: 0o755 },
    )
    const arms = holders.map(h => `  */${String(h.pid)}/cwd) echo "${h.cwd}" ;;`).join('\n')
    writeFileSync(
      join(bin, 'readlink'),
      `#!/bin/sh\ncase "$1" in\n${arms}\n  *) exit 1 ;;\nesac\n`,
      { encoding: 'utf8', mode: 0o755 },
    )
    // Shimmed even though ss already answered: on a machine that has lsof the
    // script would otherwise consult the real one and read its own sockets.
    writeFileSync(join(bin, 'lsof'), '#!/bin/sh\nexit 0\n', { encoding: 'utf8', mode: 0o755 })
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { encoding: 'utf8', mode: 0o755 })

    const file = join(dir, 'reclaim.sh')
    writeFileSync(file, `${reclaimPortScript(root, 5177)}\n`, 'utf8')
    return execFileSync('sh', [file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` },
    }).trim()
  }

  /**
   * A live process to stand in for a dev server holding a port.
   * @returns its pid, and a stop that is safe to call twice.
   */
  function listener(): { pid: number; stop: () => void } {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    return { pid: child.pid ?? 0, stop: () => { child.kill('SIGKILL') } }
  }

  it("reaps this run's own orphan, which nothing else can reach", () => {
    const mine = listener()
    try {
      // The whole point: the pid file names the LAST launch, so this process is
      // invisible to a stop and would hold the port for good.
      const verdict = runReclaim([{ pid: mine.pid, cwd: '/srv/run/checkout' }], '/srv/run')
      expect(verdict).toBe('reclaimed')
    } finally {
      mine.stop()
    }
  })

  it("leaves another run's server alone, and says so", () => {
    const theirs = listener()
    try {
      const verdict = runReclaim([{ pid: theirs.pid, cwd: '/srv/other-run/checkout' }], '/srv/run')
      expect(verdict).toBe('foreign')
      // Taking this one would show an operator a different story application as
      // though it were this one, which is worse than refusing the preview.
      expect(isAlive(theirs.pid)).toBe(true)
    } finally {
      theirs.stop()
    }
  })

  it('answers none when nothing holds the port', () => {
    expect(runReclaim([], '/srv/run')).toBe('none')
  })
})

describe('logScript and livenessScript', () => {
  it('bounds the log read to the caller budget, newest bytes first', () => {
    expect(logScript('/srv/run', 2048)).toContain('tail -c 2048')
  })

  it('answers dead rather than failing when there is no pid file', () => {
    expect(livenessScript('/srv/run')).toContain('echo dead')
  })
})

/* ------------------------------------------------------------------ tunnel */

/** Servers and sockets each tunnel test opened, torn down between cases. */
const opened: { servers: Server[]; sockets: Socket[] } = { servers: [], sockets: [] }

afterEach(() => {
  for (const socket of opened.sockets) socket.destroy()
  for (const server of opened.servers) server.close()
  opened.servers = []
  opened.sockets = []
})

/** A real TCP server that echoes what it is sent, standing in for a dev server. */
async function echoServer(): Promise<number> {
  const server = createServer((socket) => { socket.pipe(socket) })
  opened.servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/**
 * An SshConnection whose forwardOut is a real loopback connection, so the
 * tunnel's piping is exercised end to end rather than against a stub duplex.
 */
function fakeConnection(reachablePort: number | undefined) {
  return {
    hostKeyFingerprint: 'SHA256:test',
    client: {
      forwardOut: (
        _srcIp: string,
        _srcPort: number,
        _dstIp: string,
        dstPort: number,
        cb: (error: Error | undefined, stream?: unknown) => void,
      ) => {
        if (reachablePort === undefined || dstPort !== reachablePort) {
          cb(new Error('administratively prohibited'))
          return
        }
        const socket = connect(dstPort, '127.0.0.1', () => { cb(undefined, socket) })
        opened.sockets.push(socket)
        socket.on('error', () => { cb(new Error('connect failed')) })
      },
    },
  } as never
}

describe('probePort', () => {
  it('answers true for a port that accepts, false for one that refuses', async () => {
    const port = await echoServer()
    expect(await probePort(fakeConnection(port), port)).toBe(true)
    expect(await probePort(fakeConnection(port), port + 1)).toBe(false)
  })
})

describe('waitForPort', () => {
  it('returns false once the deadline passes without an answer', async () => {
    expect(await waitForPort(fakeConnection(undefined), 9999, 30, 10)).toBe(false)
  })

  it('abandons the wait when the signal fires', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await waitForPort(fakeConnection(undefined), 9999, 5000, 10, controller.signal)).toBe(false)
  })

  it('returns true as soon as the port answers', async () => {
    const port = await echoServer()
    expect(await waitForPort(fakeConnection(port), port, 1000, 10)).toBe(true)
  })
})

describe('openTunnel', () => {
  it('carries bytes from a local connection through to the remote port', async () => {
    const remotePort = await echoServer()
    const tunnel = await openTunnel(fakeConnection(remotePort), remotePort)

    const echoed = await new Promise<string>((resolve, reject) => {
      const socket = connect(tunnel.localPort, '127.0.0.1', () => { socket.write('ping') })
      opened.sockets.push(socket)
      socket.on('data', (chunk: Buffer) => { resolve(chunk.toString()) })
      socket.on('error', reject)
    })

    expect(echoed).toBe('ping')
    expect(tunnel.remotePort).toBe(remotePort)
    await tunnel.close()
  })

  it('listens on an operating-system-chosen port, never a fixed one', async () => {
    const remotePort = await echoServer()
    const first = await openTunnel(fakeConnection(remotePort), remotePort)
    const second = await openTunnel(fakeConnection(remotePort), remotePort)
    expect(first.localPort).not.toBe(second.localPort)
    await first.close()
    await second.close()
  })

  it('is closable twice, because a session and teardown both close it', async () => {
    const remotePort = await echoServer()
    const tunnel = await openTunnel(fakeConnection(remotePort), remotePort)
    await tunnel.close()
    await expect(tunnel.close()).resolves.toBeUndefined()
  })

  it('destroys a local connection the sandbox refuses to forward', async () => {
    const tunnel = await openTunnel(fakeConnection(undefined), 9999)
    const closed = await new Promise<boolean>((resolve) => {
      const socket = connect(tunnel.localPort, '127.0.0.1')
      opened.sockets.push(socket)
      socket.on('close', () => { resolve(true) })
      socket.on('error', () => { resolve(true) })
    })
    expect(closed).toBe(true)
    await tunnel.close()
  })
})

/* ----------------------------------------------------------------- service */

/** A domain handle exposing the one table the service opens. */
class MockDomainHandle {
  readonly rows = new Map<string, StoryPreview>()

  table = () => {
    const rows = this.rows
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      size: rows.size,
      put: async (key: string, value: StoryPreview) => { rows.set(key, value) },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, fn: (current: StoryPreview) => StoryPreview) => {
        const next = fn(rows.get(key) as StoryPreview)
        rows.set(key, next)
        return next
      },
    }
  }

  close = async () => {}
}

interface HarnessScript {
  /** The run `storyRuns.get` answers with, absent for a run that does not exist. */
  run?: { id: string; sandbox?: { sandboxId: string; sandboxName: string; workdir: string } }
  /** Stdout each sandbox command answers with, keyed by a substring of the command. */
  responses?: Readonly<Record<string, { stdout?: string; exitCode?: number }>>
  /** Rows already in the durable table when the service opens it. */
  seed?: readonly StoryPreview[]
}

/** A context carrying just enough of each injected service for the Remote surface. */
function harness(script: HarnessScript = {}) {
  const ctx = new Context()
  const handle = new MockDomainHandle()
  for (const row of script.seed ?? []) handle.rows.set(row.runId, row)

  ctx.provide('storageDomain', { open: async () => handle })
  ctx.provide('storyRuns', {
    get: async ({ runId }: { runId: string }) =>
      script.run !== undefined && script.run.id === runId ? { run: script.run } : {},
  })
  ctx.provide('remoteHosts', {
    connect: async () => ({
      connection: {
        hostKeyFingerprint: 'SHA256:test',
        client: {
          exec: (command: string, cb: (error: Error | undefined, stream: unknown) => void) => {
            const match = Object.entries(script.responses ?? {})
              .find(([needle]) => command.includes(needle))
            cb(new Error(`unscripted command: ${match === undefined ? command.slice(0, 60) : ''}`), undefined)
          },
        },
      },
    }),
  })
  return { ctx, handle }
}

/** Mount the service and wait for its durable domain to open. */
async function mount(script: HarnessScript = {}) {
  const { ctx, handle } = harness(script)
  const service = new StoryPreviewService(ctx, {})
  // `Service.init` is the protocol slot the runtime calls; a test drives it
  // directly rather than booting a Loader tree around one Remote surface.
  const init = (service as unknown as Record<symbol, () => Promise<void>>)[Service.init]
  await init?.call(service)
  return { ctx, handle, service }
}

describe('StoryPreviewService', () => {
  /**
   * Reach the private command resolution, which is where the port a preview
   * waits on is decided. The operator branch returns before it touches the
   * connection or the sandbox, so neither is needed to exercise it.
   * @param service - the mounted service.
   * @returns the resolver, bound.
   */
  function resolverOf(service: StoryPreviewService) {
    return (service as unknown as {
      resolveCommand: (request: {
        runId: string
        command?: string
        remotePort?: number
      }) => Promise<{ template: string; remotePort: number }>
    }).resolveCommand.bind(service)
  }

  it('waits on the port the command names, not on a default nobody chose', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    // Exactly what a second start receives: the surface offered the command
    // that RAN for editing, so its placeholder came back as a number. Resolving
    // the default here would probe 5173, find it free because nothing is there,
    // and then spend the whole readiness deadline waiting on silence while the
    // server ran on 5177.
    const resolved = await resolverOf(service)({
      runId: 'r1',
      command: 'npm run start -- --host 127.0.0.1 --port 5177',
    })
    expect(resolved.remotePort).toBe(5177)
  })

  it('keeps the resolved port for a command that still carries the placeholder', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    const resolved = await resolverOf(service)({
      runId: 'r1',
      command: 'npm run start -- --host 127.0.0.1 --port {{port}}',
    })
    expect(resolved.remotePort).toBe(DEFAULT_PREVIEW_PORT)
  })

  it('honours a pinned port over the default, as it always has', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    const resolved = await resolverOf(service)({
      runId: 'r1',
      command: 'npm run start -- --port {{port}}',
      remotePort: 4200,
    })
    expect(resolved.remotePort).toBe(4200)
  })

  it('refuses a command whose port contradicts the one pinned for it', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    // Both numbers cannot be right, and picking either silently gives a preview
    // that starts, reports itself healthy, and serves nothing.
    await expect(resolverOf(service)({
      runId: 'r1',
      command: 'npm run start -- --port 5177',
      remotePort: 5173,
    })).rejects.toThrow(/binds port 5177 but port 5173 was pinned/)
  })

  it('refuses a run it has never heard of, naming the run', async () => {
    const { service } = await mount()
    await expect(service.start({ runId: 'nope' })).rejects.toThrow(StoryPreviewError)
    await expect(service.start({ runId: 'nope' })).rejects.toThrow(/no story run "nope"/)
  })

  it('refuses a run whose checkout does not exist yet, and says what is missing', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    await expect(service.start({ runId: 'r1' })).rejects.toThrow(/no checkout yet/)
  })

  it('refuses to stop a preview that was never started', async () => {
    const { service } = await mount({ run: { id: 'r1' } })
    await expect(service.stop({ runId: 'r1' })).rejects.toThrow(/no preview has been started/)
  })

  it('serves a stored session even when the sandbox is unreachable', async () => {
    const seeded: StoryPreview = {
      id: 'p1' as StoryPreview['id'],
      runId: 'r1',
      state: 'failed',
      command: 'npm run dev',
      source: 'detected',
      remotePort: 5173,
      logPath: '/srv/run/.dsh/preview.log',
      log: 'EADDRINUSE',
      failure: 'nothing answered',
      startedAt: 1,
    }
    const { service } = await mount({ run: { id: 'r1' }, seed: [seeded] })
    const result = await service.get({ runId: 'r1' })
    // The machine is down, so there is no proposal — but the record of what
    // once ran, and why it failed, is exactly what the caller asked for.
    expect(result.preview?.failure).toBe('nothing answered')
    expect(result.proposal).toBeUndefined()
  })

  it('marks a session stranded by a restart as stopped, keeping its checkout path', async () => {
    const stranded: StoryPreview = {
      id: 'p1' as StoryPreview['id'],
      runId: 'r1',
      state: 'ready',
      command: 'npm run dev',
      source: 'detected',
      remotePort: 5173,
      localPort: 41_234,
      url: 'http://127.0.0.1:41234/',
      logPath: '/srv/run/.dsh/preview.log',
      log: '',
      startedAt: 1,
      readyAt: 2,
    }
    const { handle } = await mount({ run: { id: 'r1' }, seed: [stranded] })
    const repaired = handle.rows.get('r1')
    expect(repaired?.state).toBe('stopped')
    expect(repaired?.failure).toMatch(/harness restarted/)
    expect(repaired?.logPath).toBe('/srv/run/.dsh/preview.log')
  })

  it('reports a ready session with no tunnel through the change event', async () => {
    const { ctx, service } = await mount({ run: { id: 'r1' } })
    const seen = vi.fn()
    ctx.on('story-preview/changed', seen)
    await (service as unknown as {
      record: (preview: StoryPreview) => Promise<StoryPreview>
    }).record({
      id: 'p2' as StoryPreview['id'],
      runId: 'r1',
      state: 'ready',
      command: 'x',
      source: 'operator',
      remotePort: 1234,
      logPath: '/x/.dsh/preview.log',
      log: '',
      startedAt: 1,
    })
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ reachable: false }))
  })
})
