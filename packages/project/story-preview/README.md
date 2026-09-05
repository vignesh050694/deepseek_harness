# @deepseek-ai/dsh-story-preview

Runs a story run's checkout and shows it to the operator who has to judge it.

The story pipeline ends at a pull request and deliberately never deploys, which leaves whoever approves the work reading a diff to decide whether a screen is right. This package closes that gap without widening the pipeline's authority: it adds no phase, writes nothing into the checkout, and is not reachable by an agent. An operator asks for a preview; the repository's own dev command runs in the checkout the run already owns; one port comes back over the connection the run already uses.

## Service API

`ctx.storyPreviews` (`StoryPreviewService`), Remote namespace `storyPreviews`.

| Method | Purpose |
|---|---|
| `get({ runId })` | The stored session, and what this package would run if asked to start one now. |
| `start({ runId, command?, remotePort? })` | Launch the dev command, wait for its port, and open the tunnel. Resolves `ready` with a URL, or `failed` with the command's own log. |
| `stop({ runId })` | Close the tunnel, then kill the process tree on the sandbox. |

`get` serves the detection proposal beside the session rather than only when there is none, so a surface can show what a restart would run while the current preview is still up. A run with no checkout, or a sandbox that is down, yields a session with no proposal rather than an error — the record of what once ran is what the caller asked for.

## Where the command comes from

Precedence is `request.command` → `Config.command` → detection. A person who typed a command has just said the detector is wrong, so their text wins; a deployment whose repositories all start the same way states it once in `Config` instead of every operator retyping it. `StoryPreview.source` records which of the three applied, because an operator deciding whether to trust a command needs to know whether a person wrote it or this package guessed it.

Detection is pure over `PreviewCheckoutFacts` (root entries plus parsed `package.json`), so what a sandbox would be asked to run is decided — and tested — without a machine. Rules are ordered by specificity, not popularity: a repository that is both a Django project and an npm workspace is a Django project whose npm scripts build assets. A rule claims a repository only when it can also name the port; anything else is offered at `confidence: 'low'` for a person to correct, because a preview whose port is a guess is a preview that silently shows nothing.

Every rule binds the server to `127.0.0.1` explicitly rather than accepting a framework default. Several of these bind `0.0.0.0` when left alone, which would publish a run's in-progress code to every machine that can reach the sandbox.

## Reachability

The dev server binds the sandbox's loopback; the tunnel binds the harness machine's loopback; between them is one SSH `direct-tcpip` channel per connection. A preview is reachable from a browser on the machine running the harness and from nowhere else.

The local port is chosen by the operating system, never configured: two runs previewed at once must not contend for one number, and a pinned port would collide with whatever else the operator's machine already runs.

Forwarding the port rather than reverse-proxying it under a path prefix is deliberate. A dev server emits absolute URLs and opens its own hot-reload WebSocket; proxying under a prefix means rewriting HTML, CSS, JS and `Location` headers, and still losing every URL the page computes at runtime. Its own origin means what the operator sees is what the dev server served, byte for byte. The cost is stated under limitations.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `command` | — | Dev command for every preview, overriding detection. `{{port}}` is substituted. |
| `remotePort` | — | Loopback port that command binds on the sandbox. |
| `readyTimeoutMs` | `120000` | How long to wait for the port to accept a connection. |
| `probeIntervalMs` | `1000` | Pause between readiness probes. |
| `commandTimeoutMs` | `60000` | Deadline for the launch, stop, and log commands themselves. |
| `maxLogBytes` | `16384` | Ceiling on the stored tail of a preview's log. |

## Events

`story-preview/changed` fires after the write that recorded a session state resolves, carrying the session and whether this process holds an open tunnel for it. The package invariant checks exactly that pair: `ready` is not a description of the sandbox but a claim that the stored `url` answers, and a `ready` record with no tunnel names a port nothing listens on.

## Durability

One table keyed by run id. A preview is stored at all for one reason: a dev server is a process on another machine that outlives this one. A harness restarted mid-preview marks the session `stopped` — its tunnel is definitely gone — but keeps the record, because `start` reads its checkout path to reap the orphan before launching again.

## Model Experience

None, as the domain launches a dev server for an operator to look at; it registers no prompt, tool schema, result, or session event, and no agent can reach it.

#### KV Cache effect

Independent: nothing in this package enters a model request, so no prefix is appended, replaced, or invalidated by starting, reading, or stopping a preview.

## Known Limitations and Deferred Work

- **The browser must reach the harness machine's loopback** — the tunnel listens on `127.0.0.1` of the process running the harness, so a deployment whose operators browse to a remote harness cannot open the URL. Serving the preview through the harness's own web server under a path prefix would fix that, and needs the dev server started with a matching base path (`vite --base`, Next `basePath`) to keep its absolute URLs correct.
- **Hot reload is not proxied for a path-prefixed mode** — irrelevant today because the port is forwarded whole, but the constraint governs the remote-harness mode above: `WebServer.registerUpgrade` takes an exact path, so an HMR socket at an unknown path cannot be matched by prefix.
- **Liveness is not polled** — `livenessScript` exists and is exported, but no timer reconciles a `ready` session whose remote process died on its own. The operator sees a URL that refuses until they stop and start again.
- **No idle timeout** — a preview runs until it is stopped or the sandbox is. A deployment previewing many runs pays for every dev server left up.
- **A pinned port that is taken is a refusal, not a search** — the cleanup before a launch can only kill what the pid file in *this* run's directory names, so a dev server another run left behind keeps its port and the tunnel would show that story's application as though it were this one. After clearing its own leftovers, `start` settles the port: one a person pinned (`request.remotePort` or `Config.remotePort`) is probed and, if taken, refused with `STORY_PREVIEW_PORT_IN_USE` — moving it would falsify the answer they gave. An unpinned port came from detection or from the 5173 default and carries no such intent, so it walks up to 64 consecutive ports and takes the first free one. On a machine with neither `ss` nor `netstat` both paths proceed on the port originally chosen, because a missing tool is not evidence. What is still deferred: nothing reaps the abandoned dev server that caused the collision, so a long-lived sandbox accumulates them until someone stops the runs that own them.
- **The launch reads no shell profile** — the command runs under `nohup sh -c`, which is neither a login nor an interactive shell, so it sees only the sandbox's default `PATH`. A toolchain installed for interactive use only — nvm being the common case, an unpacked tarball under `/tmp` the other — is invisible here even though a phase agent, which sets its own `PATH` per command, could use it. The symptom is `sh: 1: npm: not found` and a launch that fails within its one-second grace period. Installing the toolchain where the default `PATH` already looks is the fix; prefixing `PATH=…` onto the configured `command` is the workaround. Sourcing a profile here is deliberately not done: it would make every preview depend on shell dotfiles that no test can see.
- **The Python module rule cannot know the port variable** — it proposes `PORT={{port}}` because that is what this pipeline's coding brief asks generated apps to read, and offers the proposal at low confidence so the operator checks it. An app reading any other name starts on its own default and the tunnel lands on nothing; the log shows a server running and the frame shows a refusal.
