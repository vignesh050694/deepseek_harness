/**
 * The ordinary-environment channel of `@deepseek-ai/dsh-shell-env`: contributor
 * registration and disposal, collection ownership and key validation, and the
 * redaction every consumer applies to captured output.
 */

import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { CallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { redactSecrets, ShellEnvRegistry } from '@deepseek-ai/dsh-shell-env'
import type { ShellOrdinaryEnvironment } from '@deepseek-ai/dsh-shell-env'

const testToolSignal = new AbortController().signal

function execution(): ToolExecution {
  return {
    signal: testToolSignal,
    token: Symbol('ordinary-env-test') as ToolExecution['token'],
    callId: CallId('ordinary-env-call'),
    rootCallId: CallId('ordinary-env-call'),
    name: 'bash',
    arguments: { command: 'true' },
  }
}

/** A contributor answering with one fixed environment. */
function contributor(name: string, answer: ShellOrdinaryEnvironment) {
  return { name, resolve: () => Promise.resolve(answer) }
}

describe('the ordinary environment of one shell call', () => {
  it('is empty while nothing contributes', async () => {
    const registry = new ShellEnvRegistry(new Context())

    expect(await registry.collectOrdinary(execution())).toEqual({ env: {}, secrets: [] })
  })

  it('merges every contributor\'s entries and collects their secrets', async () => {
    const registry = new ShellEnvRegistry(new Context())
    registry.registerOrdinary(contributor('workspace', { env: { DATABASE_URL: 'postgres://db' }, secrets: ['postgres://db'] }))
    registry.registerOrdinary(contributor('deployment', { env: { REGION: 'cn-north' }, secrets: [] }))

    expect(await registry.collectOrdinary(execution())).toEqual({
      env: { DATABASE_URL: 'postgres://db', REGION: 'cn-north' },
      secrets: ['postgres://db'],
    })
  })

  it('refuses two contributors supplying one name', async () => {
    const registry = new ShellEnvRegistry(new Context())
    registry.registerOrdinary(contributor('first', { env: { TOKEN: 'a' }, secrets: [] }))
    registry.registerOrdinary(contributor('second', { env: { TOKEN: 'b' }, secrets: [] }))

    await expect(registry.collectOrdinary(execution())).rejects.toThrow(/already supplied by contributor "first"/)
  })

  it('refuses a name outside the environment grammar and the managed namespace', async () => {
    const registry = new ShellEnvRegistry(new Context())
    const invalid = new ShellEnvRegistry(new Context())
    registry.registerOrdinary(contributor('bad-name', { env: { 'DATABASE-URL': 'x' }, secrets: [] }))
    invalid.registerOrdinary(contributor('managed', { env: { DSH_HOME: '/tmp' }, secrets: [] }))

    await expect(registry.collectOrdinary(execution())).rejects.toThrow(/invalid key "DATABASE-URL"/)
    await expect(invalid.collectOrdinary(execution())).rejects.toThrow(/invalid key "DSH_HOME"/)
  })

  it('refuses a second registration of one contributor name and a blank one', () => {
    const registry = new ShellEnvRegistry(new Context())
    registry.registerOrdinary(contributor('workspace', { env: {}, secrets: [] }))

    expect(() => registry.registerOrdinary(contributor('workspace', { env: {}, secrets: [] })))
      .toThrow(/already registered/)
    expect(() => registry.registerOrdinary(contributor('  ', { env: {}, secrets: [] }))).toThrow(/non-empty/)
  })

  it('drops a contribution when its registration is disposed', async () => {
    const registry = new ShellEnvRegistry(new Context())
    const dispose = registry.registerOrdinary(contributor('workspace', { env: { TOKEN: 'a' }, secrets: [] }))

    expect((await registry.collectOrdinary(execution())).env).toEqual({ TOKEN: 'a' })
    dispose()
    expect((await registry.collectOrdinary(execution())).env).toEqual({})
  })
})

describe('redacting injected values from captured output', () => {
  it('replaces every occurrence, longest value first', () => {
    const text = 'connecting to postgres://user:pw@db and token pw'

    expect(redactSecrets(text, ['pw', 'postgres://user:pw@db']))
      .toBe('connecting to •••••• and token ••••••')
  })

  it('leaves text alone when nothing was injected and skips an empty value', () => {
    expect(redactSecrets('nothing to hide', [])).toBe('nothing to hide')
    expect(redactSecrets('nothing to hide', [''])).toBe('nothing to hide')
  })
})
