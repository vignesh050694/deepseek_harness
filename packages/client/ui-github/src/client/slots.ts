/**
 * The contracts of this package's two registrations: the injected business
 * face of the `settings.section` entry, and the face of the repository chooser
 * that occupies ui-workspace's GitHub-flow holes. Both target slots are
 * declared elsewhere (the settings shell and ui-workspace), so no SlotMap merge
 * lives here. Connection facts flow through the Remote, returned as
 * {@link RemoteResult}; the components own their transient state locally.
 */

import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  GithubConnectionStatus,
  GithubConnectTokenRequest,
  GithubConnectTokenResult,
  GithubDeviceFlowStart,
  GithubDevicePollResult,
  GithubDisconnectResult,
  GithubListReposResult,
  ProvisionGithubRepoRequest,
  ProvisionGithubRepoResult,
  PullGithubRepoRequest,
  PullGithubRepoResult,
} from '@deepseek-ai/dsh-github/client'
import type { Translate } from '@deepseek-ai/dsh-client-locale/client'
import type { GithubKey } from './locales.ts'

/** The GitHub Remote calls the settings surface needs. */
export interface GithubRemote {
  /** Read the current connection facts. */
  status: () => Promise<RemoteResult<GithubConnectionStatus>>
  /** Begin one OAuth device flow. */
  startDeviceFlow: () => Promise<RemoteResult<GithubDeviceFlowStart>>
  /** Advance the in-flight device flow. */
  pollDeviceFlow: () => Promise<RemoteResult<GithubDevicePollResult>>
  /** Connect an account from a token the operator supplied. */
  connectToken: (request: GithubConnectTokenRequest) => Promise<RemoteResult<GithubConnectTokenResult>>
  /** Disconnect the current account. */
  disconnect: () => Promise<RemoteResult<GithubDisconnectResult>>
  /** List the connected account's repos. */
  listRepos: () => Promise<RemoteResult<GithubListReposResult>>
  /** Clone one repo as a local working copy. */
  provision: (request: ProvisionGithubRepoRequest) => Promise<RemoteResult<ProvisionGithubRepoResult>>
  /** Fast-forward one existing working copy. */
  pull: (request: PullGithubRepoRequest) => Promise<RemoteResult<PullGithubRepoResult>>
}

/**
 * Injected business face of the GitHub settings section: the Remote verbs a
 * person drives to connect, inspect, list, and disconnect.
 */
export interface GithubSettingsInjected {
  /** Read the current connection facts. */
  onStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  /** Begin one OAuth device flow. */
  onStartDeviceFlow: () => Promise<RemoteResult<GithubDeviceFlowStart>>
  /** Advance the in-flight device flow. */
  onPollDeviceFlow: () => Promise<RemoteResult<GithubDevicePollResult>>
  /** Connect an account from a token the operator supplied. */
  onConnectToken: (request: GithubConnectTokenRequest) => Promise<RemoteResult<GithubConnectTokenResult>>
  /** Disconnect the current account. */
  onDisconnect: () => Promise<RemoteResult<GithubDisconnectResult>>
  /** List the connected account's repos. */
  onListRepos: () => Promise<RemoteResult<GithubListReposResult>>
}

/**
 * Injected face of the repository chooser: the connect verbs it shares with the
 * settings surface, plus listing, cloning, and refreshing. The locale seat is
 * injected rather than composed, because the occupant renders inside another
 * package's slot and therefore carries no `locale:` declaration of its own.
 */
export interface GithubRepoFlowInjected {
  /** Read the current connection facts. */
  onStatus: () => Promise<RemoteResult<GithubConnectionStatus>>
  /** Begin one OAuth device flow. */
  onStartDeviceFlow: () => Promise<RemoteResult<GithubDeviceFlowStart>>
  /** Advance the in-flight device flow. */
  onPollDeviceFlow: () => Promise<RemoteResult<GithubDevicePollResult>>
  /** Connect an account from a token the operator supplied. */
  onConnectToken: (request: GithubConnectTokenRequest) => Promise<RemoteResult<GithubConnectTokenResult>>
  /** List the connected account's repos. */
  onListRepos: () => Promise<RemoteResult<GithubListReposResult>>
  /** Clone one repo as a local working copy. */
  onProvision: (request: ProvisionGithubRepoRequest) => Promise<RemoteResult<ProvisionGithubRepoResult>>
  /** Fast-forward one existing working copy. */
  onPull: (request: PullGithubRepoRequest) => Promise<RemoteResult<PullGithubRepoResult>>
  /** Localized copy of this package's namespace. */
  t: Translate<GithubKey>
}
