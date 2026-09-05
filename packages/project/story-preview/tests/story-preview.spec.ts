/**
 * The story-preview domain's decisions, exercised where they are made: what a
 * checkout is judged to run, the exact shell a sandbox is asked to execute,
 * the bytes the tunnel actually carries, and the refusals `start` and `stop`
 * owe an operator.
 */

import { createServer, connect } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { StoryPreviewService } from '../src/index.ts'
import { StoryPreviewError } from '../src/runtime.ts'
import { checkoutFacts, detectPreviewCommand, portIsMovable, renderCommand, DEFAULT_PREVIEW_PORT } from '../src/detect.ts'
import { freePortScript, launchScript, livenessScript, logScript, portProbeScript, stopScript } from '../src/script.ts'
import { openTunnel, probePort, waitForPort } from '../src/tunnel.ts'
import type { StoryPreview } from '../src/types.ts'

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

    expect(proposal?.command).toBe('npm run start -- --host 127.0.0.1 --port {{port}}')
    expect(proposal?.command).not.toContain('PORT=')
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

  it('kills children before the shell that spawned them', () => {
    expect(script.indexOf('pkill -TERM -P')).toBeLessThan(script.indexOf('kill -TERM "$preview_pid"'))
  })

  it('escalates to KILL and always exits zero', () => {
    expect(script).toContain('pkill -KILL -P')
    expect(script.trim().endsWith('exit 0')).toBe(true)
  })

  it('survives a checkout that is already gone', () => {
    expect(script).toContain('|| exit 0')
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
