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

describe('story-execution-engine React Architecture', () => {
  it('extracts PascalCase component names and idiomatic React paths', async () => {
    const { extractReactDomainSpec, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const spec1 = extractReactDomainSpec('[ST-927] Implement Multi-Provider Checkout & PDF Invoice Generator', 'Build checkout with stripe and paypal')
    expect(spec1.componentName).toBe('CheckoutModal')
    expect(spec1.domainName).toBe('checkout')
    expect(spec1.componentPath).toBe('src/components/CheckoutModal.tsx')
    expect(spec1.servicePath).toBe('src/services/checkoutService.ts')
    expect(spec1.testPath).toBe('tests/CheckoutModal.spec.tsx')

    const story = {
      id: 'story-1',
      projectId: 'proj-1',
      title: '[ST-927] Implement Multi-Provider Checkout & PDF Invoice Generator',
      description: 'Build checkout with stripe and paypal',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.targetFiles[0]?.path).toBe('src/components/CheckoutModal.tsx')
    expect(plan.targetFiles[1]?.path).toBe('src/services/checkoutService.ts')
    expect(plan.targetFiles[2]?.path).toBe('tests/CheckoutModal.spec.tsx')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs).toHaveLength(3)
    expect(diffs[0]?.path).toBe('src/components/CheckoutModal.tsx')
    expect(diffs[1]?.path).toBe('src/services/checkoutService.ts')
    expect(diffs[2]?.path).toBe('tests/CheckoutModal.spec.tsx')
    expect(diffs[0]?.diffLines.length).toBeGreaterThan(50)
  })

  it('extracts custom feature components cleanly without action verbs or dummy prefixes', async () => {
    const { extractReactDomainSpec } = await import('../src/client/story-execution-engine.ts')

    const spec = extractReactDomainSpec('[ST-105] Create Order Tracking Dashboard', 'Real-time order tracking widget')
    expect(spec.componentName).toBe('AnalyticsDashboard')
    expect(spec.componentPath).toBe('src/components/AnalyticsDashboard.tsx')
    expect(spec.servicePath).toBe('src/services/analyticsService.ts')
  })
})

describe('story-execution-engine Universal Multi-Stack Architecture', () => {
  it('detects FastAPI projects, builds router/service/pytest architecture, and synthesizes Python code', async () => {
    const { detectStack, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const stack = detectStack('[ST-401] Implement FastAPI Item Catalog and Order Webhook', 'Create fast api endpoints with pydantic schemas and uvicorn')
    expect(stack.stack).toBe('fastapi')
    expect(stack.lang).toBe('Python (FastAPI)')
    expect(stack.compileCmd).toBe('python3 -m py_compile')
    expect(stack.testRunner).toBe('pytest tests/ -v')

    const story = {
      id: 'story-fastapi-1',
      projectId: 'proj-fastapi',
      title: '[ST-401] Implement FastAPI Item Catalog and Order Webhook',
      description: 'Create fast api endpoints with pydantic schemas and uvicorn',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.language).toBe('Python (FastAPI)')
    expect(plan.targetFiles[0]?.path).toBe('app/routers/products.py')
    expect(plan.targetFiles[1]?.path).toBe('app/services/products_service.py')
    expect(plan.targetFiles[2]?.path).toBe('tests/test_products.py')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs).toHaveLength(3)
    expect(diffs[0]?.path).toBe('app/routers/products.py')
    expect(diffs[0]?.diffLines.some(l => l.content.includes('from fastapi import APIRouter'))).toBe(true)
    expect(diffs[1]?.path).toBe('app/services/products_service.py')
    expect(diffs[2]?.path).toBe('tests/test_products.py')
    expect(diffs[2]?.diffLines.some(l => l.content.includes('TestClient(app)'))).toBe(true)
  })

  it('detects Go / Golang projects and synthesizes Gin handlers and tests', async () => {
    const { detectStack, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const stack = detectStack('[ST-502] Implement User Authentication Service in Golang', 'Build Gin HTTP handlers and auth token validation in Go')
    expect(stack.stack).toBe('golang')
    expect(stack.lang).toBe('Go (Golang)')

    const story = {
      id: 'story-go-1',
      projectId: 'proj-go',
      title: '[ST-502] Implement User Authentication Service in Golang',
      description: 'Build Gin HTTP handlers and auth token validation in Go',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.targetFiles[0]?.path).toBe('internal/handlers/auth_handler.go')
    expect(plan.targetFiles[1]?.path).toBe('internal/services/auth_service.go')
    expect(plan.targetFiles[2]?.path).toBe('internal/handlers/auth_test.go')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs[0]?.diffLines.some(l => l.content.includes('package handlers'))).toBe(true)
  })

  it('detects Rust projects and synthesizes Axum handlers and Tokio tests', async () => {
    const { detectStack, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const stack = detectStack('[ST-603] Build High-Performance Analytics Pipeline in Rust', 'Use Axum and Tokio async runtime for telemetry ingestion')
    expect(stack.stack).toBe('rust')
    expect(stack.lang).toBe('Rust')

    const story = {
      id: 'story-rust-1',
      projectId: 'proj-rust',
      title: '[ST-603] Build High-Performance Analytics Pipeline in Rust',
      description: 'Use Axum and Tokio async runtime for telemetry ingestion',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.targetFiles[0]?.path).toBe('src/handlers/analytics.rs')
    expect(plan.targetFiles[1]?.path).toBe('src/services/analytics_service.rs')
    expect(plan.targetFiles[2]?.path).toBe('tests/analytics_test.rs')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs[0]?.diffLines.some(l => l.content.includes('use axum::'))).toBe(true)
  })

  it('detects Vue.js projects and synthesizes Vue 3 SFC and composables', async () => {
    const { detectStack, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const stack = detectStack('[ST-704] Create Task Board Component in Vue 3', 'Use Vue 3 Composition API with reactive stores')
    expect(stack.stack).toBe('vue')
    expect(stack.lang).toBe('Vue.js (TypeScript)')

    const story = {
      id: 'story-vue-1',
      projectId: 'proj-vue',
      title: '[ST-704] Create Task Board Component in Vue 3',
      description: 'Use Vue 3 Composition API with reactive stores',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.targetFiles[0]?.path).toBe('src/components/Task.vue')
    expect(plan.targetFiles[1]?.path).toBe('src/composables/useTask.ts')
    expect(plan.targetFiles[2]?.path).toBe('tests/Task.spec.ts')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs[0]?.diffLines.some(l => l.content.includes('<script setup lang="ts">'))).toBe(true)
  })

  it('detects Express/Node.js backend projects and synthesizes Express router and controller', async () => {
    const { detectStack, buildDynamicPlan, buildDynamicDiff } = await import('../src/client/story-execution-engine.ts')

    const stack = detectStack('[ST-805] Create Payment Webhook API in Express', 'Express node.js backend router with payment validation')
    expect(stack.stack).toBe('express')

    const story = {
      id: 'story-express-1',
      projectId: 'proj-express',
      title: '[ST-805] Create Payment Webhook API in Express',
      description: 'Express node.js backend router with payment validation',
      priority: 'high' as const,
      status: 'backlog' as const,
      createdAt: 1000,
      updatedAt: 1000,
    }

    const plan = buildDynamicPlan(story)
    expect(plan.targetFiles[0]?.path).toBe('src/controllers/checkoutController.ts')
    expect(plan.targetFiles[1]?.path).toBe('src/services/checkoutService.ts')
    expect(plan.targetFiles[2]?.path).toBe('tests/checkout.spec.ts')

    const diffs = buildDynamicDiff(story, plan)
    expect(diffs[0]?.diffLines.some(l => l.content.includes('import { Request, Response, Router } from "express"'))).toBe(true)
  })
})
