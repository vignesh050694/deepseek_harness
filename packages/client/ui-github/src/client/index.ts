/**
 * GitHub surfaces plugin, browser half. Two registrations:
 *
 * - a `settings.section` entry that connects a GitHub account (device flow or a
 *   supplied token), shows the account and its accessible repositories, and
 *   disconnects.
 * - the repository chooser that occupies ui-workspace's two GitHub-flow holes,
 *   turning a chosen repository into a provisioned working copy the workspace
 *   surface adopts, and serving the row-driven refresh of one.
 *
 * All verbs ride the session-less `github` Remote; the components own their
 * transient state locally, so the plugin holds no store and no session binding.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the github Remote namespace merge (ctx.remote.github) and
// the generated Remote result vocabulary through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the settings shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the SlotMap merge declaring ui-workspace's GitHub-flow holes.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { GithubSettingsSection } from './GithubSettingsSection.tsx'
import { GithubRepoFlow } from './GithubRepoFlow.tsx'
import { en, NS, type GithubKey } from './locales.ts'
import type { GithubRepoFlowInjected, GithubSettingsInjected } from './slots.ts'

export { GithubSettingsSection } from './GithubSettingsSection.tsx'
export type { GithubSettingsSectionProps } from './GithubSettingsSection.tsx'
export { GithubRepoFlow } from './GithubRepoFlow.tsx'
export type { GithubRepoFlowProps } from './GithubRepoFlow.tsx'
export { useDeviceFlowPolling } from './device-flow.ts'
export type { DeviceFlowOutcome, DeviceFlowPolling } from './device-flow.ts'
export type { GithubRepoFlowInjected, GithubSettingsInjected, GithubRemote } from './slots.ts'
export { NS } from './locales.ts'
export type { GithubKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The GitHub settings-surface copy. */
    github: GithubKey
  }
}

/** Required services for the settings section and the github Remote. */
export const inject = ['slots', 'remote', 'remote.github', 'locale']

/**
 * Client plugin body: register the GitHub settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-github: dictionaries')

  const t = ctx.locale.bind(NS)

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'github',
    order: 60,
    label: () => t('nav.label'),
    locale: NS,
    inject: (): GithubSettingsInjected => ({
      onStatus: async () => await ctx.remote.github.status(),
      onStartDeviceFlow: async () => await ctx.remote.github.startDeviceFlow(),
      onPollDeviceFlow: async () => await ctx.remote.github.pollDeviceFlow(),
      onConnectToken: async request => await ctx.remote.github.connectToken(request),
      onDisconnect: async () => await ctx.remote.github.disconnect(),
      onListRepos: async () => await ctx.remote.github.listRepos(),
    }),
  }, GithubSettingsSection))

  const repoFlowInjected = (): GithubRepoFlowInjected => ({
    onStatus: async () => await ctx.remote.github.status(),
    onStartDeviceFlow: async () => await ctx.remote.github.startDeviceFlow(),
    onPollDeviceFlow: async () => await ctx.remote.github.pollDeviceFlow(),
    onConnectToken: async request => await ctx.remote.github.connectToken(request),
    onListRepos: async () => await ctx.remote.github.listRepos(),
    onProvision: async request => await ctx.remote.github.provision(request),
    onPull: async request => await ctx.remote.github.pull(request),
    t,
  })
  // Both hole lifetimes must be live before the pair installs; the generator
  // makes the two registrations one transactional effect, and either declaring
  // entry may activate later or replace its declaration.
  ctx.slots.inject('conversation.hero.workspace.githubFlow', () =>
    ctx.slots.inject('sidebar.workspaces.githubFlow', function* () {
      yield ctx.slots.register({
        name: 'conversation.hero.workspace.githubFlow', inject: repoFlowInjected,
      }, GithubRepoFlow)
      yield ctx.slots.register({
        name: 'sidebar.workspaces.githubFlow', inject: repoFlowInjected,
      }, GithubRepoFlow)
    }))
}
