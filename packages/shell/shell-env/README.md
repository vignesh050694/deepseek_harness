# @deepseek-ai/dsh-shell-env

The tool-independent shell environment plugin: owns the `ctx.shellEnv` registry of trusted, per-execution `DSH_*` variables that the model-facing shell tools (`dsh-tool-bash`, `dsh-tool-pwsh`) collect into every shell call's environment. Built-in shell facts (`DSH_HOME`, `DSH_SHELL=1`, `DSH_SESSION_ID`) are owned by the registry itself; other plugins register additional enumerable facts with effect-scoped disposal, and duplicate ownership or undeclared runtime keys fail loudly.

The package root exports the Cordis plugin contract (`name`, `inject`, `Config`, `apply`) plus the `ShellEnvRegistry` service class and its contributor types; consumers use `ctx.shellEnv` after loading this plugin.

## Config

```yaml
- id: shell-env
  name: '@deepseek-ai/dsh-shell-env'
  config:
    dshHome: C:\Users\me\.dsh   # default: $DSH_HOME, then ~/.dsh
```

## Managed environment

Every foreground and background model shell call receives a newly collected trusted `DSH_*` environment. `DSH_HOME` is the absolute Harness home resolved by [`@deepseek-ai/dsh-home-paths`](../../util/home-paths/README.md) (`dshHome` config, then ambient `$DSH_HOME`, then `~/.dsh`) and `DSH_SHELL=1` identifies the managed child. Agent calls additionally receive `DSH_SESSION_ID=agent.session.header.id`; when the active persistence seam locates a JSONL artifact they also receive `DSH_SESSION_JSONL=<absolute target path>`. The JSONL path is a location hint: it may not exist before the first flush or contain the current buffered turn, and it is not an authorization credential.

`ctx.shellEnv` owns collection. Other plugins can register an effect-scoped contributor with a stable name, declared keys/descriptions, and `resolve(execution: ToolExecution)`; duplicate ownership and undeclared runtime keys fail loudly, while `list()` enumerates declarations without executing providers. Harness built-ins reserve `DSH_HOME`, `DSH_SHELL`, and `DSH_SESSION_ID`; this plugin's persistence translator owns `DSH_SESSION_JSONL` by reading the backend-neutral `sessionPersistence.locate()` seam.

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-shell-env'

export const inject = ['shellEnv']

export function apply(ctx: Context): void {
  ctx.shellEnv.register({
    name: 'deployment-region',
    variables: { DSH_DEPLOYMENT_REGION: { description: 'Current deployment region.' } },
    resolve: execution => execution.agent === undefined ? {} : { DSH_DEPLOYMENT_REGION: 'cn-north' },
  })
}
```

The overlay is computed from the current `ToolExecution` and passed through the dedicated `ShellExecRequest.dshEnv` channel. The local executors remove all inherited `DSH_*` before merging that snapshot, so nested harnesses and concurrent parent/child agents cannot leak stale identities. `process.env` is never modified. The shell tools' descriptions teach the generic `$DSH_*` convention rather than naming persistence-specific variables or adding a permanent system-prompt section.

## Ordinary environment

A second, separate channel carries variables that are **not** `DSH_*`: the ones a person configured for one workspace, which a command needs set by their real names. `registerOrdinary(contributor)` takes a stable name and an async `resolve(execution)` returning `{ env, secrets }`; `collectOrdinary(execution)` merges every contributor's answer.

The two channels stay separate on purpose. The managed channel declares its keys up front and validates every one against the `DSH_` namespace, which is what makes a managed fact trustworthy; ordinary names come from configuration a person edits, so they cannot be declared at load and are checked when the values are collected instead. Two contributors supplying one name fail loudly rather than one silently winning — these values decide which database a command talks to. A contributor returning a `DSH_`-prefixed name fails for the same reason the managed channel reserves its built-ins.

`secrets` are the values that must not survive into anything read back. The consuming tool passes `env` through `ShellExecRequest.env`, which merges after the subprocess credential scrub and **before** `dshEnv`, so an ordinary entry can never displace a managed fact — and runs its captured stdout and stderr through `redactSecrets(text, secrets)` before the result is rendered or logged. The child process gets the real value, because a command handed a masked one fails; the transcript gets `••••••`.

[`dsh-project-deployment-env`](../../workspace/project-deployment-env/README.md) is the contributor this repository ships.

## Model Experience

Indirectly, through the shell tools (`dsh-tool-bash`, `dsh-tool-pwsh`), which collect this registry's managed `DSH_*` snapshot and its ordinary entries into every shell-tool call, and which remove every collected secret from the output they return.

#### KV Cache effect

No direct invalidation; the named consumers own any request-prefix changes.

## Known Limitations and Deferred Work

- **Ordinary entries are not enumerable** — `list()` covers the managed channel only, because an ordinary contributor declares no keys before it resolves; there is no way to ask what a command will receive without resolving it.
- **Redaction is exact-substring** — `redactSecrets` removes values as written, so a command that re-encodes one before printing it (base64, URL-encoding, a line break in the middle) still surfaces it.
- **`list()` enumerates contributor-declared variables only** — registry-owned built-ins (`DSH_HOME`, `DSH_SHELL`, `DSH_SESSION_ID`) are not included, so diagnostics, prompt, or UI code must not treat `list()` as an exhaustive environment catalog.
