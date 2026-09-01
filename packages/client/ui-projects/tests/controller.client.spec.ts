import { describe, expect, it } from 'vitest'
import { ProjectController } from '../src/client/controller.ts'
import type { ProjectRemote } from '../src/client/slots.ts'
import type {
  CreateProjectRequest, CreateProjectResult, CreateStoryRequest, CreateStoryResult,
  DeleteProjectResult, DeleteStoryRequest, DeleteStoryResult, Project, ProjectListResult,
  UpdateStoryStatusRequest, UpdateStoryStatusResult,
} from '@deepseek-ai/dsh-project-management/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

function mockProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    name: 'Test Project',
    description: 'A test project description',
    repositories: [{ fullName: 'org/repo-a' }, { fullName: 'org/repo-b' }],
    stories: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  }
}

function fakeRemote(script: {
  list?: () => Promise<RemoteResult<ProjectListResult>>
  create?: (req: CreateProjectRequest) => Promise<RemoteResult<CreateProjectResult>>
  delete?: (req: { id: string }) => Promise<RemoteResult<DeleteProjectResult>>
  createStory?: (req: CreateStoryRequest) => Promise<RemoteResult<CreateStoryResult>>
  updateStoryStatus?: (req: UpdateStoryStatusRequest) => Promise<RemoteResult<UpdateStoryStatusResult>>
  deleteStory?: (req: DeleteStoryRequest) => Promise<RemoteResult<DeleteStoryResult>>
} = {}) {
  const calls: string[] = []
  const remote: ProjectRemote = {
    list: async () => {
      calls.push('list')
      return script.list ? script.list() : { ok: true, value: { projects: [] } }
    },
    create: async (req) => {
      calls.push('create')
      return script.create ? script.create(req) : { ok: true, value: { project: mockProject(req) } }
    },
    delete: async (req) => {
      calls.push('delete')
      return script.delete ? script.delete(req) : { ok: true, value: { ok: true } }
    },
    createStory: async (req) => {
      calls.push('createStory')
      return script.createStory ? script.createStory(req) : {
        ok: true,
        value: {
          story: {
            id: 'story-1',
            projectId: req.projectId,
            title: req.title,
            priority: req.priority ?? 'medium',
            status: 'backlog',
            createdAt: 1000,
            updatedAt: 1000,
          },
        },
      }
    },
    updateStoryStatus: async () => {
      calls.push('updateStoryStatus')
      if (script.updateStoryStatus) {
        return script.updateStoryStatus({} as unknown as UpdateStoryStatusRequest)
      }
      return { ok: true, value: { ok: true } }
    },
    deleteStory: async () => {
      calls.push('deleteStory')
      if (script.deleteStory) {
        return script.deleteStory({} as unknown as DeleteStoryRequest)
      }
      return { ok: true, value: { ok: true } }
    },
  }
  return { remote, calls }
}

describe('ProjectController', () => {
  it('starts idle and loads projects list on ensure', async () => {
    const p = mockProject()
    const { remote, calls } = fakeRemote({
      list: async () => ({ ok: true, value: { projects: [p] } }),
    })
    const controller = new ProjectController(remote)

    expect(controller.getSnapshot()).toEqual({ status: 'idle', projects: [] })
    await controller.ensure()

    expect(controller.getSnapshot()).toEqual({ status: 'ready', projects: [p] })
    expect(calls).toEqual(['list'])
  })

  it('creates project and adds it optimistically to snapshot', async () => {
    const created = mockProject({ id: 'proj-2', name: 'New Project' })
    const { remote, calls } = fakeRemote({
      create: async () => ({ ok: true, value: { project: created } }),
    })
    const controller = new ProjectController(remote)

    const res = await controller.create({ name: 'New Project' })
    expect(res.ok).toBe(true)
    expect(calls).toEqual(['create'])
    expect(controller.getSnapshot().projects).toEqual([created])
  })

  it('deletes project by id', async () => {
    const p1 = mockProject({ id: 'proj-1' })
    const p2 = mockProject({ id: 'proj-2', name: 'Second' })
    const { remote, calls } = fakeRemote({
      list: async () => ({ ok: true, value: { projects: [p1, p2] } }),
      delete: async () => ({ ok: true, value: { ok: true } }),
    })
    const controller = new ProjectController(remote)
    await controller.ensure()

    expect(controller.getSnapshot().projects).toHaveLength(2)

    const res = await controller.delete('proj-1')
    expect(res.ok).toBe(true)
    expect(calls).toEqual(['list', 'delete'])
    expect(controller.getSnapshot().projects).toEqual([p2])
  })

  it('handles remote list failure gracefully', async () => {
    const { remote } = fakeRemote({
      list: async () => ({ ok: false, error: { code: 'FAIL', message: 'Database connection failed', details: {} } }),
    })
    const controller = new ProjectController(remote)
    await controller.ensure()

    expect(controller.getSnapshot()).toEqual({
      status: 'error',
      projects: [],
      error: 'Database connection failed',
    })
  })
})
