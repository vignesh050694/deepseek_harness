/**
 * Slot injection shapes and interfaces for Projects surface.
 * @module @deepseek-ai/dsh-client-ui-projects/slots
 */

import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateProjectRequest, CreateProjectResult, CreateStoryRequest, CreateStoryResult,
  DeleteProjectResult, DeleteStoryRequest, DeleteStoryResult, ProjectListResult,
  UpdateStoryStatusRequest, UpdateStoryStatusResult,
} from '@deepseek-ai/dsh-project-management/client'
import type {
  GithubConnectionStatus, GithubDeviceFlowStart, GithubDevicePollResult,
  GithubDisconnectResult, GithubListReposResult,
} from '@deepseek-ai/dsh-github/client'
import type {
  AnswerClarificationRequest, AnswerClarificationResult, CancelStoryRunResult,
  GetStoryRunResult, ListStoryRunsResult, ModelPricingResult, StartStoryRunResult,
} from '@deepseek-ai/dsh-story-run/client'
import type { ProjectView } from './controller.ts'
import type { StoryRunView } from './story-run-controller.ts'

export interface ProjectRemote {
  list: () => Promise<RemoteResult<ProjectListResult>>
  create: (request: CreateProjectRequest) => Promise<RemoteResult<CreateProjectResult>>
  delete: (request: { id: string }) => Promise<RemoteResult<DeleteProjectResult>>
  createStory: (request: CreateStoryRequest) => Promise<RemoteResult<CreateStoryResult>>
  updateStoryStatus: (request: UpdateStoryStatusRequest) => Promise<RemoteResult<UpdateStoryStatusResult>>
  deleteStory: (request: DeleteStoryRequest) => Promise<RemoteResult<DeleteStoryResult>>
}

export type AddProjectResult =
  | { ok: true; value: CreateProjectResult }
  | { ok: false; error: { code: string; message: string } }

export type RemoveProjectResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

export type AddStoryResult =
  | { ok: true; value: CreateStoryResult }
  | { ok: false; error: { code: string; message: string } }

export type UpdateStoryResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

export type RemoveStoryResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

/** The story-run Remote as this surface calls it. */
export interface StoryRunRemote {
  list: (request: { projectId?: string }) => Promise<RemoteResult<ListStoryRunsResult>>
  get: (request: { runId: string }) => Promise<RemoteResult<GetStoryRunResult>>
  start: (request: {
    projectId: string
    storyId: string
    sandboxId?: string
  }) => Promise<RemoteResult<StartStoryRunResult>>
  answer: (request: AnswerClarificationRequest) => Promise<RemoteResult<AnswerClarificationResult>>
  cancel: (request: { runId: string }) => Promise<RemoteResult<CancelStoryRunResult>>
  pricing: (request: Record<string, never>) => Promise<RemoteResult<ModelPricingResult>>
}

/**
 * The outcome of one run mutation. Refusals carry the host's own message —
 * "no sandbox is configured", "this story names no repository" — because each
 * one names a thing the operator must go and fix.
 */
export type StoryRunActionResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

export interface ProjectsInjected {
  onCreate: (request: CreateProjectRequest) => Promise<AddProjectResult>
  onDelete: (id: string) => Promise<RemoveProjectResult>
  onCreateStory: (request: CreateStoryRequest) => Promise<AddStoryResult>
  onDeleteStory: (request: DeleteStoryRequest) => Promise<RemoveStoryResult>
  onLoad: () => void
  onGithubStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  onGithubRepos: () => Promise<RemoteResult<GithubListReposResult>>
  onGithubBranches: (fullName: string) => Promise<RemoteResult<{ branches: readonly string[] }>>
  onGithubConnectToken?: (token: string) => Promise<RemoteResult<{ account: unknown }>>
  onGithubStartDeviceFlow?: () => Promise<RemoteResult<GithubDeviceFlowStart>>
  onGithubPollDeviceFlow?: () => Promise<RemoteResult<GithubDevicePollResult>>
  onGithubDisconnect?: () => Promise<RemoteResult<GithubDisconnectResult>>
  onStartStoryRun: (projectId: string, storyId: string, sandboxId?: string) => Promise<StoryRunActionResult>
  onAnswerClarification: (request: AnswerClarificationRequest) => Promise<StoryRunActionResult>
  onCancelStoryRun: (runId: string) => Promise<StoryRunActionResult>
  onOpenStoryRuns: (projectId?: string) => void
  hooks: {
    projects: HostObservable<ProjectView>
    storyRuns: HostObservable<StoryRunView>
  }
}

export type ProjectsPageInjected = ProjectsInjected
export type { ProjectView }
export type { StoryRunView }
