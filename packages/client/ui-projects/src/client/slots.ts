/**
 * Slot injection shapes and interfaces for Projects surface.
 * @module @deepseek-ai/dsh-client-ui-projects/slots
 */

import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateProjectRequest, CreateProjectResult, DeleteProjectResult, ProjectListResult,
} from '@deepseek-ai/dsh-project-management/client'
import type { GithubConnectionStatus, GithubListReposResult } from '@deepseek-ai/dsh-github/client'
import type { ProjectView } from './controller.ts'

export interface ProjectRemote {
  list: () => Promise<RemoteResult<ProjectListResult>>
  create: (request: CreateProjectRequest) => Promise<RemoteResult<CreateProjectResult>>
  delete: (request: { id: string }) => Promise<RemoteResult<DeleteProjectResult>>
}

export type AddProjectResult =
  | { ok: true; value: CreateProjectResult }
  | { ok: false; error: { code: string; message: string } }

export type RemoveProjectResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

export interface ProjectsInjected {
  onCreate: (request: CreateProjectRequest) => Promise<AddProjectResult>
  onDelete: (id: string) => Promise<RemoveProjectResult>
  onLoad: () => void
  onGithubStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  onGithubRepos: () => Promise<RemoteResult<GithubListReposResult>>
  hooks: {
    projects: HostObservable<ProjectView>
  }
}

export type ProjectsPageInjected = ProjectsInjected
export type { ProjectView }
