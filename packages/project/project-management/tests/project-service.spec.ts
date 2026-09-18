import { describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { ProjectService } from '../src/index.ts'
import { projectStorySchema } from '../src/spec.ts'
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
    await Reflect.get(service, Service.init).call(service)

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
    await Reflect.get(service, Service.init).call(service)

    await expect(service.create({ name: '   ' })).rejects.toThrow('project name must be a non-empty string')
  })
})

describe('story requirements', () => {
  /** A service with one project, ready to take stories. */
  async function seeded() {
    const ctx = new Context()
    const mockHandle = new MockDomainHandle()
    ctx.provide('storageDomain', { open: async () => mockHandle })
    const service = new ProjectService(ctx)
    await Reflect.get(service, Service.init).call(service)
    const { project } = await service.create({ name: 'Demo' })
    return { service, projectId: project.id }
  }

  it('refuses a story that carries no requirement at all', async () => {
    const { service, projectId } = await seeded()
    // Neither a description nor a packet: the pipeline would be left planning
    // against a title, which is not a requirement.
    await expect(service.createStory({ projectId, title: 'Do the thing' }))
      .rejects.toThrow(/needs a requirement/)
    await expect(service.createStory({ projectId, title: 'Do the thing', description: '   ' }))
      .rejects.toThrow(/needs a requirement/)
  })

  it('accepts a typed description as the requirement', async () => {
    const { service, projectId } = await seeded()
    const { story } = await service.createStory({
      projectId, title: 'Rate limiting', description: 'add a token bucket',
    })
    expect(story.description).toBe('add a token bucket')
    expect(story.specPacketId).toBeUndefined()
  })

  it('accepts a specification packet INSTEAD of a description', async () => {
    const { service, projectId } = await seeded()
    const { story } = await service.createStory({
      projectId,
      title: 'pcr-builder-01 — PCR builder',
      specBundleId: 'bundle-1',
      specPacketId: 'packet-1',
      specPacketKey: 'pcr-builder-01',
    })
    expect(story.description).toBeUndefined()
    expect(story.specPacketKey).toBe('pcr-builder-01')
  })

  it('keeps the module and dependency edges a board draws its columns from', async () => {
    const { service, projectId } = await seeded()
    const { story } = await service.createStory({
      projectId,
      title: 'wi-builder-01',
      specBundleId: 'b1',
      specPacketId: 'p2',
      moduleName: 'process-plan',
      dependsOn: ['story-1'],
      sources: [{ repository: 'acme/api', baseBranch: 'release/2' }],
    })
    // Each of these was previously dropped by the durable schema on reload.
    expect(story.moduleName).toBe('process-plan')
    expect(story.dependsOn).toEqual(['story-1'])
    expect(story.dependencyType).toBe('finish_to_start')
    expect(story.sources).toEqual([{ repository: 'acme/api', baseBranch: 'release/2' }])
  })

  // The service test above holds a mock store that never validates, so the
  // durable schema is the only place these fields can silently vanish — and
  // hydration runs `parse`, which drops unknown keys and throws on an enum
  // value it does not list.
  describe('durable story schema', () => {
    const baseStory = {
      id: 's1',
      projectId: 'p1',
      title: 'wi-builder-01',
      priority: 'medium',
      status: 'backlog',
      createdAt: 1,
      updatedAt: 1,
    }

    it('round-trips per-repository source branches', () => {
      const parsed = projectStorySchema.parse({
        ...baseStory,
        sources: [
          { repository: 'acme/api', baseBranch: 'ST-894/checkout' },
          { repository: 'acme/web', baseBranch: 'ST-894/checkout' },
        ],
      })
      expect(parsed.sources).toEqual([
        { repository: 'acme/api', baseBranch: 'ST-894/checkout' },
        { repository: 'acme/web', baseBranch: 'ST-894/checkout' },
      ])
    })

    it('accepts every dependency type the form offers', () => {
      for (const type of ['finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish'] as const) {
        const parsed = projectStorySchema.parse({ ...baseStory, dependsOn: ['s0'], dependencyType: type })
        expect(parsed.dependencyType).toBe(type)
        expect(parsed.dependsOn).toEqual(['s0'])
      }
    })
  })
})
