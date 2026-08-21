import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import type { DomainChanged } from '@deepseek-ai/dsh-storage-domain'
import * as DeploymentInvariant from '../src/invariant.ts'

/** Boot the invariant service plus this package's companion. */
async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry)
  await ctx.plugin(DeploymentInvariant)
  return ctx
}

const put = (value: unknown, domain = 'project_deployment'): DomainChanged => ({
  domain,
  table: 'configs',
  key: 'ws-1',
  operation: 'put',
  value,
})

const deleted = (): DomainChanged => ({
  domain: 'project_deployment',
  table: 'configs',
  key: 'ws-1',
  operation: 'deleted',
})

describe('the durable record\'s variable names', () => {
  it('accepts names a credential reference can be derived from', async () => {
    const ctx = await setup()

    expect(() => { ctx.emit('domain/changed', put({ variableKeys: ['DATABASE_URL', '_TOKEN'] })) }).not.toThrow()
  })

  it('fails a record holding a name no reference can address', async () => {
    const ctx = await setup()

    expect(() => { ctx.emit('domain/changed', put({ variableKeys: ['DATABASE-URL'] })) })
      .toThrow(/bypassed ctx.projectDeployment/)
    expect(() => { ctx.emit('domain/changed', put({ variableKeys: [7] })) })
      .toThrow(/bypassed ctx.projectDeployment/)
  })

  it('ignores another domain\'s writes, a deletion, and a record without the field', async () => {
    const ctx = await setup()

    expect(() => { ctx.emit('domain/changed', put({ variableKeys: ['BAD-NAME'] }, 'workspace')) }).not.toThrow()
    expect(() => { ctx.emit('domain/changed', deleted()) }).not.toThrow()
    expect(() => { ctx.emit('domain/changed', put({ steps: null })) }).not.toThrow()
    expect(() => { ctx.emit('domain/changed', put(null)) }).not.toThrow()
  })
})
