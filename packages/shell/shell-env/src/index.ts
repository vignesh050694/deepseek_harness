/**
 * Tool-independent shell environment plugin: owns the `ctx.shellEnv` registry of
 * trusted, per-execution `DSH_*` variables consumed by the model-facing shell
 * tools (`dsh-tool-bash`, `dsh-tool-pwsh`). Built-in shell facts are owned by
 * the registry itself while plugins can register additional, enumerable facts
 * with effect-scoped disposal.
 *
 * @module @deepseek-ai/dsh-shell-env
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DSH_ENV_PREFIX } from '@deepseek-ai/dsh-shell'
import type { DshEnvironment, DshEnvironmentKey } from '@deepseek-ai/dsh-shell'
import { DSH_HOME_ENV, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-session-persistence'

declare module '@deepseek-ai/cordis' {
  interface Context {
    shellEnv: ShellEnvRegistry
  }
}

export const name = 'shell-env'
export const inject: string[] = []

/** Plugin config (all optional — the built-in facts resolve without defaults). */
export interface Config {
  /** DeepSeek Harness home directory exposed as `DSH_HOME`; defaults to `$DSH_HOME` or `~/.dsh`. */
  dshHome?: string
}

/** Runtime configuration schema for the shell-env plugin. */
export const Config: z<Config> = z.object({
  dshHome: z.string(),
})

/** Model-visible metadata for one managed `DSH_*` environment variable. */
export interface BashEnvVariable {
  /** Concise description of the environment fact represented by the variable. */
  description: string
}

/**
 * A plugin contribution to the managed environment of each model shell call.
 * Declared keys make ownership conflicts detectable before the first command;
 * `resolve` computes only the values available for the current execution.
 */
export interface BashEnvContributor {
  /** Stable contributor name used in diagnostics and duplicate detection. */
  name: string
  /** Complete set of `DSH_*` keys this contributor may return. */
  variables: Readonly<Record<DshEnvironmentKey, BashEnvVariable>>
  /**
   * Resolve this contributor's available values for one tool execution.
   * @param execution - the shell tool execution and its optional calling agent.
   * @returns a partial map containing only keys declared in {@link variables}.
   */
  resolve(execution: ToolExecution): Readonly<Partial<Record<DshEnvironmentKey, string>>>
}

/** An enumerable declaration returned by {@link ShellEnvRegistry.list}. */
export interface BashEnvVariableInfo extends BashEnvVariable {
  /** Contributor that owns the variable. */
  contributor: string
  /** Declared `DSH_*` environment variable name. */
  key: DshEnvironmentKey
}

/**
 * One shell call's ordinary environment: the entries the command sees, and the
 * values that must not survive into anything a person or a model reads back.
 */
export interface ShellOrdinaryEnvironment {
  /** Entries merged into the command's environment, keyed by the name it sees. */
  readonly env: Readonly<Record<string, string>>
  /**
   * Values a consumer redacts from captured output before rendering or logging
   * it. A value is here because the command needs it set, not because anything
   * downstream may read it — the two are different questions, and this is the
   * one channel that answers both at once.
   */
  readonly secrets: readonly string[]
}

/**
 * A plugin contribution to the ordinary (non-`DSH_*`) environment of one shell
 * call. Unlike {@link BashEnvContributor}, keys are not declared up front: a
 * contributor's names come from configuration a person edits, so ownership is
 * checked when the values are collected rather than when the plugin loads.
 */
export interface ShellOrdinaryEnvContributor {
  /** Stable contributor name used in diagnostics and duplicate detection. */
  name: string
  /**
   * Resolve this contributor's entries for one tool execution.
   * @param execution - the shell tool execution and its optional calling agent.
   * @returns the entries to merge and the values to keep out of captured output.
   */
  resolve(execution: ToolExecution): Promise<ShellOrdinaryEnvironment>
}

const ORDINARY_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

const DSH_SHELL_KEY = `${DSH_ENV_PREFIX}SHELL` as const
const DSH_SESSION_ID_KEY = `${DSH_ENV_PREFIX}SESSION_ID` as const
const DSH_SESSION_JSONL_KEY = `${DSH_ENV_PREFIX}SESSION_JSONL` as const
const RESERVED_BASH_ENV_KEYS = new Set<DshEnvironmentKey>([
  DSH_HOME_ENV,
  DSH_SHELL_KEY,
  DSH_SESSION_ID_KEY,
])
const BASH_ENV_KEY_SUFFIX = /^[A-Z][A-Z0-9_]*$/

/**
 * Registry (`ctx.shellEnv`) for trusted, per-execution `DSH_*` variables.
 * The namespace is rebuilt for every model shell call: ambient `DSH_*` values
 * are discarded by the executor, then the registry's current snapshot is
 * injected. Built-in shell facts remain owned by the registry itself while
 * plugins can register additional, enumerable facts with effect-scoped
 * disposal.
 */
export class ShellEnvRegistry extends Service {
  private readonly contributors = new Map<string, BashEnvContributor>()
  private readonly ordinaryContributors = new Map<string, ShellOrdinaryEnvContributor>()
  private readonly keyOwners = new Map<DshEnvironmentKey, string>()
  private readonly dshHome: string

  /**
   * Create and install the `ctx.shellEnv` service.
   * @param ctx - Cordis context that owns the service and registrations.
   * @param config - home-directory configuration for the built-in variables.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'shellEnv')
    this.dshHome = resolveDshHome(config.dshHome)
  }

  /**
   * Register one environment contributor. Names and keys are unique; built-in
   * keys are reserved. Registration is disposed with the calling plugin fiber.
   * @param contributor - declared key ownership and per-execution resolver.
   * @returns the disposer that unregisters the contribution.
   */
  register(contributor: BashEnvContributor): () => void {
    const dispose = this.ctx.effect(function* (this: ShellEnvRegistry) {
      if (contributor.name.trim().length === 0) {
        throw new Error('bash env contributor name must be non-empty')
      }
      if (this.contributors.has(contributor.name)) {
        throw new Error(`bash env contributor "${contributor.name}" is already registered`)
      }

      const variables = Object.entries(contributor.variables) as [DshEnvironmentKey, BashEnvVariable][]
      for (const [key, variable] of variables) {
        if (!key.startsWith(DSH_ENV_PREFIX)
          || !BASH_ENV_KEY_SUFFIX.test(key.slice(DSH_ENV_PREFIX.length))) {
          throw new Error(`bash env contributor "${contributor.name}" declared invalid key "${key}"`)
        }
        if (RESERVED_BASH_ENV_KEYS.has(key)) {
          throw new Error(`bash env contributor "${contributor.name}" cannot own reserved key "${key}"`)
        }
        if (variable.description.trim().length === 0) {
          throw new Error(`bash env contributor "${contributor.name}" must describe "${key}"`)
        }
        const owner = this.keyOwners.get(key)
        if (owner !== undefined) {
          throw new Error(`bash env key "${key}" is already owned by contributor "${owner}"; contributor "${contributor.name}" cannot also own it`)
        }
      }

      this.contributors.set(contributor.name, contributor)
      for (const [key] of variables) this.keyOwners.set(key, contributor.name)
      yield () => {
        this.contributors.delete(contributor.name)
        for (const [key] of variables) this.keyOwners.delete(key)
      }
    }.bind(this), 'bashEnv.register()')
    return () => void dispose()
  }

  /**
   * Build the trusted `DSH_*` snapshot for one shell tool execution.
   * @param execution - the current tool execution.
   * @returns an immutable environment overlay containing built-ins and current contributions.
   */
  collect(execution: ToolExecution): DshEnvironment {
    const values: Record<DshEnvironmentKey, string> = {
      [DSH_HOME_ENV]: this.dshHome,
      [DSH_SHELL_KEY]: '1',
    }
    if (execution.agent !== undefined) {
      values[DSH_SESSION_ID_KEY] = execution.agent.session.header.id
    }

    for (const contributor of [...this.contributors.values()].sort((left, right) => left.name.localeCompare(right.name))) {
      const resolved = contributor.resolve(execution)
      for (const [rawKey, value] of Object.entries(resolved)) {
        const key = rawKey as DshEnvironmentKey
        if (!Object.hasOwn(contributor.variables, key)) {
          throw new Error(`bash env contributor "${contributor.name}" returned undeclared key "${key}"`)
        }
        if (typeof value !== 'string') {
          throw new Error(`bash env contributor "${contributor.name}" returned a non-string value for "${key}"`)
        }
        values[key] = value
      }
    }

    return Object.freeze(Object.fromEntries(Object.entries(values).sort(([left], [right]) => left.localeCompare(right))))
  }

  /**
   * Register one ordinary-environment contributor. Names are unique, and the
   * registration is disposed with the calling plugin fiber.
   * @param contributor - the per-execution resolver.
   * @returns the disposer that unregisters the contribution.
   */
  registerOrdinary(contributor: ShellOrdinaryEnvContributor): () => void {
    const dispose = this.ctx.effect(function* (this: ShellEnvRegistry) {
      if (contributor.name.trim().length === 0) {
        throw new Error('shell ordinary env contributor name must be non-empty')
      }
      if (this.ordinaryContributors.has(contributor.name)) {
        throw new Error(`shell ordinary env contributor "${contributor.name}" is already registered`)
      }
      this.ordinaryContributors.set(contributor.name, contributor)
      yield () => { this.ordinaryContributors.delete(contributor.name) }
    }.bind(this), 'shellEnv.registerOrdinary()')
    return () => void dispose()
  }

  /**
   * Build the ordinary environment for one shell tool execution.
   *
   * Two entries with the same name fail loudly rather than picking a winner:
   * these values come from configuration a person edits, and a silently
   * dropped one is a command running against the wrong database. The `DSH_`
   * namespace is refused here for the same reason the managed channel owns
   * it — a fact the harness guarantees cannot be shadowed by a contributor.
   * @param execution - the current tool execution.
   * @returns the merged entries and every value to keep out of captured output.
   */
  async collectOrdinary(execution: ToolExecution): Promise<ShellOrdinaryEnvironment> {
    const env: Record<string, string> = {}
    const owners = new Map<string, string>()
    const secrets: string[] = []
    const ordered = [...this.ordinaryContributors.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const contributor of ordered) {
      const resolved = await contributor.resolve(execution)
      for (const [key, value] of Object.entries(resolved.env)) {
        if (!ORDINARY_KEY.test(key) || key.startsWith(DSH_ENV_PREFIX)) {
          throw new Error(`shell ordinary env contributor "${contributor.name}" returned invalid key "${key}"`)
        }
        const owner = owners.get(key)
        if (owner !== undefined) {
          throw new Error(`shell ordinary env key "${key}" is already supplied by contributor "${owner}"; contributor "${contributor.name}" cannot also supply it`)
        }
        owners.set(key, contributor.name)
        env[key] = value
      }
      secrets.push(...resolved.secrets)
    }
    return Object.freeze({ env: Object.freeze(env), secrets: Object.freeze(secrets) })
  }

  // TODO(bash-env-list-builtins): Include registry-owned built-ins before diagnostics,
  // prompt, or UI code treats list() as an exhaustive environment catalog.
  /**
   * Enumerate plugin-contributed variables without executing their resolvers.
   * @returns declarations sorted by environment variable name.
   */
  list(): BashEnvVariableInfo[] {
    return [...this.contributors.values()]
      .flatMap(contributor => Object.entries(contributor.variables).map(([key, variable]) => ({
        contributor: contributor.name,
        description: variable.description,
        key: key as DshEnvironmentKey,
      })))
      .sort((left, right) => left.key.localeCompare(right.key))
  }
}

/** What a redacted value is replaced with, whatever its length. */
const REDACTION = '••••••'

/**
 * Remove every known secret value from one piece of captured output.
 *
 * The command's own environment holds real values, because a command given a
 * masked one fails; what a person or a model reads back must not. Replacement
 * is by exact substring, longest value first, so a value that contains another
 * is not left half-visible. An empty value is skipped — it matches everywhere.
 * @param text - captured output, as the tool would render it.
 * @param secrets - the values to remove, from {@link ShellEnvRegistry.collectOrdinary}.
 * @returns the text with every occurrence replaced.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text
  for (const secret of [...secrets].filter(value => value.length > 0).sort((left, right) => right.length - left.length)) {
    redacted = redacted.split(secret).join(REDACTION)
  }
  return redacted
}

/**
 * Load the shell-env plugin: register the `ctx.shellEnv` service and the
 * shell-agnostic persistence contributor (`DSH_SESSION_JSONL`).
 * @param ctx - Cordis context that owns the service and registrations.
 * @param config - home-directory configuration for the built-in variables.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const registry = new ShellEnvRegistry(ctx, config)
  registry.register({
    name: 'session-persistence',
    variables: {
      [DSH_SESSION_JSONL_KEY]: {
        description: 'Absolute target path of the current session JSONL when the active persistence backend provides one.',
      },
    },
    resolve(execution) {
      const agent = execution.agent
      if (agent === undefined) return {}
      const location = ctx.get('sessionPersistence')?.locate(agent.session.header)
      return location?.kind === 'jsonl' ? { [DSH_SESSION_JSONL_KEY]: location.path } : {}
    },
  })
}
