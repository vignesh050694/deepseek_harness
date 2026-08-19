/**
 * Sandbox-environment surfaces plugin, browser half. Two registrations:
 *
 * - a `settings.section` entry that lists, adds, tests, and deletes the remote
 *   machines a workspace can execute on.
 * - the execution-target step that occupies ui-workspace's two
 *   execution-target holes, turning the add-workspace flow's directory into a
 *   Workspace stamped with where its commands run.
 *
 * Both verbs ride the session-less `remoteHosts` Remote; the components own
 * their transient state locally, so the plugin holds no store and no session
 * binding. Composing this plugin is what makes the choice exist at all: without
 * it ui-workspace's holes stay empty and every Workspace is created local.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the remoteHosts Remote namespace merge (ctx.remote.remoteHosts)
// and the generated Remote result vocabulary through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the settings shell's SlotMap merge (the 'settings.section' entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the SlotMap merge declaring ui-workspace's execution-target holes.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { SandboxSettingsSection } from './SandboxSettingsSection.tsx'
import { ExecutionTargetFlow } from './ExecutionTargetFlow.tsx'
import { en, NS, type RemoteHostKey } from './locales.ts'
import type { ExecutionTargetInjected, RemoteHostSettingsInjected } from './slots.ts'

export { SandboxSettingsSection } from './SandboxSettingsSection.tsx'
export type { SandboxSettingsSectionProps } from './SandboxSettingsSection.tsx'
export { ExecutionTargetFlow } from './ExecutionTargetFlow.tsx'
export type { ExecutionTargetFlowProps } from './ExecutionTargetFlow.tsx'
export type { ExecutionTargetInjected, RemoteHostRemote, RemoteHostSettingsInjected } from './slots.ts'
export { NS } from './locales.ts'
export type { RemoteHostKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The sandbox-environment settings and execution-target copy. */
    remoteHost: RemoteHostKey
  }
}

/** Required services for the settings section, the flow occupant, and the Remote. */
export const inject = ['slots', 'remote', 'remote.remoteHosts', 'locale']

/**
 * Client plugin body: register the sandbox settings section and the
 * execution-target step.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-remote-host: dictionaries')

  const t = ctx.locale.bind(NS)

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'sandboxes',
    order: 70,
    label: () => t('nav.label'),
    locale: NS,
    inject: (): RemoteHostSettingsInjected => ({
      onList: async () => await ctx.remote.remoteHosts.list(),
      onCreate: async request => await ctx.remote.remoteHosts.create(request),
      onDelete: async request => await ctx.remote.remoteHosts.delete(request),
      onTest: async request => await ctx.remote.remoteHosts.test(request),
    }),
  }, SandboxSettingsSection))

  const executionTargetInjected = (): ExecutionTargetInjected => ({
    onList: async () => await ctx.remote.remoteHosts.list(),
    t,
  })
  // Both hole lifetimes must be live before the pair installs; the generator
  // makes the two registrations one transactional effect, and either declaring
  // entry may activate later or replace its declaration.
  ctx.slots.inject('conversation.hero.workspace.executionTarget', () =>
    ctx.slots.inject('sidebar.workspaces.executionTarget', function* () {
      yield ctx.slots.register({
        name: 'conversation.hero.workspace.executionTarget', inject: executionTargetInjected,
      }, ExecutionTargetFlow)
      yield ctx.slots.register({
        name: 'sidebar.workspaces.executionTarget', inject: executionTargetInjected,
      }, ExecutionTargetFlow)
    }))
}
