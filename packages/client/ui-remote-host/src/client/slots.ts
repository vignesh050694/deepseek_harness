/**
 * The contracts of this package's two registrations: the injected business
 * face of the `settings.section` entry that manages sandbox configurations,
 * and the face of the execution-target step that occupies ui-workspace's two
 * execution-target holes. Both target slots are declared elsewhere (the
 * settings shell and ui-workspace), so no SlotMap merge lives here.
 *
 * Every verb rides the session-less `remoteHosts` Remote and returns a
 * {@link RemoteResult}; the components own their transient state locally. No
 * verb here returns a credential — the domain's result types have no field one
 * could travel in — so a surface built on this face cannot display or log one.
 */

import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateRemoteHostRequest,
  RemoteHostListResult,
  RemoteHostMutationResult,
  RemoteHostRef,
  DeleteRemoteHostResult,
  TestRemoteHostRequest,
  TestRemoteHostResult,
} from '@deepseek-ai/dsh-remote-host/client'
import type { Translate } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteHostKey } from './locales.ts'

/** The remote-host Remote calls the sandbox surfaces need. */
export interface RemoteHostRemote {
  /** Read every stored sandbox configuration. */
  list: () => Promise<RemoteResult<RemoteHostListResult>>
  /** Store one configuration, after the host proves it connects. */
  create: (request: CreateRemoteHostRequest) => Promise<RemoteResult<RemoteHostMutationResult>>
  /** Delete one configuration and its credential. */
  delete: (request: RemoteHostRef) => Promise<RemoteResult<DeleteRemoteHostResult>>
  /** Test whether a stored configuration or an unsaved draft reaches its machine. */
  test: (request: TestRemoteHostRequest) => Promise<RemoteResult<TestRemoteHostResult>>
}

/**
 * Injected business face of the Sandbox Environments settings section: list,
 * add, test, and delete.
 */
export interface RemoteHostSettingsInjected {
  /** Read every stored sandbox configuration. */
  onList: () => Promise<RemoteResult<RemoteHostListResult>>
  /** Store one configuration. */
  onCreate: (request: CreateRemoteHostRequest) => Promise<RemoteResult<RemoteHostMutationResult>>
  /** Delete one configuration. */
  onDelete: (request: RemoteHostRef) => Promise<RemoteResult<DeleteRemoteHostResult>>
  /** Test a stored configuration or an unsaved draft. */
  onTest: (request: TestRemoteHostRequest) => Promise<RemoteResult<TestRemoteHostResult>>
}

/**
 * Injected face of the execution-target step. It needs only the list: the step
 * chooses between local execution and one already-configured sandbox, and
 * configuring a new one belongs to the Settings page that owns that form. The
 * locale seat is injected rather than composed, because the occupant renders
 * inside another package's slot and therefore carries no `locale:` declaration
 * of its own.
 */
export interface ExecutionTargetInjected {
  /** Read every stored sandbox configuration. */
  onList: () => Promise<RemoteResult<RemoteHostListResult>>
  /** Localized copy of this package's namespace. */
  t: Translate<RemoteHostKey>
}
