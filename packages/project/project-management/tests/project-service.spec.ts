import { describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { ProjectService } from '../src/index.ts'
import type { ProjectListValue } from '../src/types.ts'

class MockDomainHandle {
  private state: ProjectListValue = { projects: [] }
  global = {
    get: () => this.state,
    set: async (next: ProjectListValue) => {
      this.state = next
    },
  }
  close = async () => {}
}

describe('ProjectService', () => {
  it('creates, lists, and deletes projects', async () => {
    const ctx = new Context()
    const mockHandle = new MockDomainHandle()
    ctx.provide('storageDomain', {
      open: async () => mockHandle,
    })

    const service = new ProjectService(ctx)
    const initFn = (service as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    if (initFn !== undefined) {
      await initFn()
    }

    const list1 = await service.list()
    expect(list1.projects).toEqual([])

    const created = await service.create({
      name: 'E-Commerce Suite',
      description: 'Online store and backend',
      repositories: [
        { fullName: 'scrapify/storefront' },
        { fullName: 'scrapify/inventory-api' },
      ],
    })

    expect(created.project.name).toBe('E-Commerce Suite')
    expect(created.project.repositories).toHaveLength(2)

    const list2 = await service.list()
    expect(list2.projects).toHaveLength(1)
    expect(list2.projects[0]!.id).toBe(created.project.id)

    const del = await service.delete({ id: created.project.id })
    expect(del.ok).toBe(true)

    const list3 = await service.list()
    expect(list3.projects).toHaveLength(0)
  })

  it('rejects empty project name', async () => {
    const ctx = new Context()
    const mockHandle = new MockDomainHandle()
    ctx.provide('storageDomain', {
      open: async () => mockHandle,
    })

    const service = new ProjectService(ctx)
    const initFn = (service as unknown as Record<symbol, () => Promise<void>>)[Service.init]
    if (initFn !== undefined) {
      await initFn()
    }

    await expect(service.create({ name: '   ' })).rejects.toThrow('project name must be a non-empty string')
  })
})
