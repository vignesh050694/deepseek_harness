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
import type {
  GetStoryPreviewResult, StartStoryPreviewResult, StopStoryPreviewResult,
} from '@deepseek-ai/dsh-story-preview/client'
import type {
  CreateSpecStoriesResult, GetSpecBundleResult, GetSpecPacketFilesResult,
  ImportSpecBundleResult, ListSpecBundlesResult, SpecStorySelection,
} from '@deepseek-ai/dsh-spec-packet/client'
import type { ProjectView } from './controller.ts'
import type { StoryRunView } from './story-run-controller.ts'
import type { StoryPreviewView } from './story-preview-controller.ts'
import type { SpecBundleView, StorySpecView } from './spec-packet-controller.ts'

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
  /**
   * The rates, keyed by model id. Takes NO argument: the host verb declares
   * none, so the generated contract declares none, and every other zero-
   * argument remote in this client is called the same way.
   */
  pricing: () => Promise<RemoteResult<ModelPricingResult>>
}

/** The spec-packet Remote as this surface calls it. */
export interface SpecPacketRemote {
  list: (request: { projectId?: string }) => Promise<RemoteResult<ListSpecBundlesResult>>
  import: (request: {
    projectId: string
    name: string
    dataBase64: string
  }) => Promise<RemoteResult<ImportSpecBundleResult>>
  createStories: (request: {
    bundleId: string
    selections: readonly SpecStorySelection[]
  }) => Promise<RemoteResult<CreateSpecStoriesResult>>
  get: (request: { bundleId: string }) => Promise<RemoteResult<GetSpecBundleResult>>
  files: (request: { packetId: string }) => Promise<RemoteResult<GetSpecPacketFilesResult>>
}

/**
 * The outcome of one bundle operation. Refusals carry the host's own message —
 * "no packet.yaml was found anywhere in the archive", "the archive expands past
 * the ceiling" — because each names a thing about the upload itself.
 */
export type SpecPacketActionResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

/** The story-preview Remote as this surface calls it. */
export interface StoryPreviewRemote {
  get: (request: { runId: string }) => Promise<RemoteResult<GetStoryPreviewResult>>
  start: (request: {
    runId: string
    command?: string
    remotePort?: number
  }) => Promise<RemoteResult<StartStoryPreviewResult>>
  stop: (request: { runId: string }) => Promise<RemoteResult<StopStoryPreviewResult>>
}

/**
 * The outcome of one preview mutation. Refusals carry the host's own message —
 * "nothing in this checkout names a way to run it", "nothing accepted a
 * connection" — because each one names a thing the operator must decide about.
 */
export type StoryPreviewActionResult =
  | { ok: true }
  | { ok: false; error: { code: string; message: string } }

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
  onOpenSpecBundles: (projectId: string | undefined) => void
  onImportSpecBundle: (file: File) => Promise<SpecPacketActionResult>
  onCreateSpecStories: (selections: readonly SpecStorySelection[]) => Promise<SpecPacketActionResult>
  onSelectSpecBundle: (bundleId: string) => Promise<SpecPacketActionResult>
  onClearSpecBundle: () => void
  onOpenStorySpec: (bundleId: string | undefined, packetId: string | undefined) => void
  onOpenStoryPreview: (runId: string | undefined) => void
  onStartStoryPreview: (runId: string, command: string) => Promise<StoryPreviewActionResult>
  onStopStoryPreview: (runId: string) => Promise<StoryPreviewActionResult>
  hooks: {
    projects: HostObservable<ProjectView>
    storyRuns: HostObservable<StoryRunView>
    storyPreviews: HostObservable<Readonly<Record<string, StoryPreviewView>>>
    specBundles: HostObservable<SpecBundleView>
    storySpec: HostObservable<StorySpecView>
  }
}

export type ProjectsPageInjected = ProjectsInjected
export type { ProjectView }
export type { StoryRunView }
export type { StoryPreviewView }
export type { SpecBundleView }
export type { StorySpecView }
