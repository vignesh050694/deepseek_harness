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
import type { ProjectView } from './controller.ts'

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

export interface ProjectsInjected {
  onCreate: (request: CreateProjectRequest) => Promise<AddProjectResult>
  onDelete: (id: string) => Promise<RemoveProjectResult>
  onCreateStory: (request: CreateStoryRequest) => Promise<AddStoryResult>
  onUpdateStoryStatus: (request: UpdateStoryStatusRequest) => Promise<UpdateStoryResult>
  onDeleteStory: (request: DeleteStoryRequest) => Promise<RemoveStoryResult>
  onLoad: () => void
  onGithubStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  onGithubRepos: () => Promise<RemoteResult<GithubListReposResult>>
  onGithubBranches: (fullName: string) => Promise<RemoteResult<{ branches: readonly string[] }>>
  onGithubConnectToken?: (token: string) => Promise<RemoteResult<{ account: unknown }>>
  onGithubStartDeviceFlow?: () => Promise<RemoteResult<GithubDeviceFlowStart>>
  onGithubPollDeviceFlow?: () => Promise<RemoteResult<GithubDevicePollResult>>
  onGithubDisconnect?: () => Promise<RemoteResult<GithubDisconnectResult>>
  onGithubCreatePullRequest: (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => Promise<RemoteResult<{ ok: boolean; prUrl?: string; prNumber?: number; message?: string }>>
  hooks: {
    projects: HostObservable<ProjectView>
  }
}

export type ProjectsPageInjected = ProjectsInjected
export type { ProjectView }
