/**
 * The tunnel that carries a preview from the sandbox to the operator's
 * browser.
 *
 * One listener on the HARNESS machine's loopback, and one SSH `direct-tcpip`
 * channel per accepted connection, forwarding to the dev server's loopback
 * port on the SANDBOX. Neither end is ever bound to a routable address, so a
 * preview is reachable from exactly one place: a browser on the machine
 * running the harness.
 *
 * Why raw TCP rather than an HTTP reverse proxy on the harness's own web
 * server: a dev server emits absolute URLs (`/@vite/client`, `/static/app.js`)
 * and opens its own WebSocket for hot reload. Proxying it under a path prefix
 * means rewriting HTML, CSS, JS and `Location` headers, and still losing every
 * URL the page computes at runtime. Forwarding the port instead gives the page
 * its own origin, so what the operator sees is what the dev server served,
 * byte for byte. The cost is that the browser must reach the harness's
 * loopback — true for a local harness, which is what this mode is for.
 *
 * @module @deepseek-ai/dsh-story-preview/src/tunnel
 */

import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import type { SshConnection } from '@deepseek-ai/dsh-remote-host'
import { StoryPreviewError } from './runtime.ts'

/** The address every listener and every forward target binds. */
export const LOOPBACK = '127.0.0.1'

/** One open tunnel. */
export interface PreviewTunnel {
  /** The loopback port on the harness machine the tunnel accepts on. */
  readonly localPort: number
  /** The loopback port on the sandbox it forwards to. */
  readonly remotePort: number
  /**
   * Stop accepting, and destroy every connection still open. Idempotent: a
   * tunnel closed with its session and again at service teardown must not
   * throw the second time.
   * @returns after the listener is closed.
   */
  close: () => Promise<void>
}

/**
 * Open one `direct-tcpip` channel to a port on the sandbox.
 * @param connection - the pooled SSH connection to that machine.
 * @param remotePort - the loopback port on the sandbox to reach.
 * @returns the duplex channel, which the caller owns and must destroy.
 * @throws {@link StoryPreviewError} when the server refuses the channel.
 */
function openChannel(connection: SshConnection, remotePort: number): Promise<Socket> {
  return new Promise<Socket>((resolve, reject) => {
    connection.client.forwardOut(LOOPBACK, 0, LOOPBACK, remotePort, (error, stream) => {
      if (error) {
        reject(new StoryPreviewError(
          `the sandbox refused a forward to 127.0.0.1:${String(remotePort)}: ${error.message}`,
          'STORY_PREVIEW_PORT_REFUSED',
        ))
        return
      }
      resolve(stream as unknown as Socket)
    })
  })
}

/**
 * Ask whether anything is listening on a port of the sandbox's loopback.
 *
 * Probes through the SSH transport rather than by running a command on the
 * sandbox: `curl`, `nc` and bash's `/dev/tcp` are each absent from some
 * machine this will run against, while a `direct-tcpip` channel is a property
 * of the SSH server itself. A refused channel is the answer, not an error.
 *
 * @param connection - the pooled SSH connection to that machine.
 * @param remotePort - the loopback port to probe.
 * @returns `true` when the port accepted a connection.
 */
export async function probePort(connection: SshConnection, remotePort: number): Promise<boolean> {
  try {
    const channel = await openChannel(connection, remotePort)
    channel.destroy()
    return true
  } catch {
    return false
  }
}

/**
 * Wait for a port on the sandbox to start accepting connections.
 * @param connection - the pooled SSH connection to that machine.
 * @param remotePort - the loopback port to wait on.
 * @param deadlineMs - how long to keep probing before giving up.
 * @param intervalMs - pause between probes.
 * @param signal - abandons the wait when it fires.
 * @returns `true` when the port answered inside the deadline.
 */
export async function waitForPort(
  connection: SshConnection,
  remotePort: number,
  deadlineMs: number,
  intervalMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const until = Date.now() + deadlineMs
  for (;;) {
    if (signal?.aborted === true) return false
    if (await probePort(connection, remotePort)) return true
    if (Date.now() >= until) return false
    await new Promise<void>((resolve) => { setTimeout(resolve, intervalMs) })
  }
}

/**
 * Open a tunnel from an operating-system-chosen loopback port on the harness
 * machine to one loopback port on the sandbox.
 *
 * The port is never configured. Two runs previewed at once must not contend
 * for one number, and a port a deployment pinned would collide with whatever
 * else the operator's machine is already running.
 *
 * @param connection - the pooled SSH connection to the sandbox.
 * @param remotePort - the sandbox's loopback port to forward to.
 * @returns the open tunnel, carrying the local port to point a browser at.
 * @throws {@link StoryPreviewError} when the listener cannot be opened.
 */
export async function openTunnel(
  connection: SshConnection,
  remotePort: number,
): Promise<PreviewTunnel> {
  const live = new Set<Socket>()
  let closed = false

  const server: Server = createServer((socket) => {
    live.add(socket)
    socket.on('close', () => { live.delete(socket) })
    // A browser that gives up mid-request resets the socket; that is ordinary
    // and must not reach the process as an unhandled 'error' event.
    socket.on('error', () => { socket.destroy() })

    openChannel(connection, remotePort).then(
      (channel) => {
        if (closed) {
          channel.destroy()
          socket.destroy()
          return
        }
        channel.on('error', () => { socket.destroy() })
        // Pipe both ways and let either end's close tear the pair down; a
        // half-open pair leaks a channel per abandoned request.
        socket.pipe(channel).pipe(socket)
      },
      () => { socket.destroy() },
    )
  })

  const localPort = await new Promise<number>((resolve, reject) => {
    server.once('error', (error: Error) => {
      reject(new StoryPreviewError(
        `could not open a local preview listener: ${error.message}`,
        'STORY_PREVIEW_TUNNEL_FAILED',
      ))
    })
    server.listen(0, LOOPBACK, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new StoryPreviewError(
          'the local preview listener reported no port',
          'STORY_PREVIEW_TUNNEL_FAILED',
        ))
        return
      }
      resolve(address.port)
    })
  })

  return {
    localPort,
    remotePort,
    close: () => new Promise<void>((resolve) => {
      if (closed) {
        resolve()
        return
      }
      closed = true
      for (const socket of live) socket.destroy()
      live.clear()
      server.close(() => { resolve() })
    }),
  }
}
