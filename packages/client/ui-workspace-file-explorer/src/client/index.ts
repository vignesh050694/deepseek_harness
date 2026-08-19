/**
 * Workspace file explorer plugin, browser half: registers a read-only
 * IDE-style file explorer as a conversation view tab. The tree view shows
 * the workspace directory structure with lazy-loaded expansion and
 * `.gitignore` filtering; the preview pane renders text with syntax
 * highlighting, markdown as formatted content, and images inline.
 *
 * When "Show Changes" is active, the explorer highlights files that were
 * modified during the session, shows which message triggered each change,
 * and provides a summary panel grouped by message.
 */
import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the 'conversation.view' SlotMap row (declared by the slot's
// owning package) into the program for the register call to type.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the generated `remote.sessionChangeset` namespace (the
// client API assembly mounts it at runtime) into this program.
import type {} from '@deepseek-ai/dsh-session-changeset/remote'
import { en, NS, type ExplorerKey } from './locales.ts'
import { ExplorerView, type ExplorerChangesetResult, type ExplorerViewInjected } from './ExplorerView.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The workspace file explorer view copy. */
    explorer: ExplorerKey
  }
}

/**
 * Required services: the conversation slot, runtime, locale, and the
 * `sessionChangeset` Remote namespace. Cordis refuses a namespace property
 * the plugin did not inject, so naming `remote` alone leaves every
 * `ctx.remote.sessionChangeset` read throwing.
 */
export const inject = ['slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.sessionChangeset']

/**
 * Client plugin body: register the explorer view tab. The registration rides
 * the slot service's effect wrapper, so plugin unload removes the tab.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en }), 'ui-workspace-file-explorer: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view',
    id: 'explore',
    order: 15,
    locale: NS,
    label: () => t('view.explorer'),
    inject: (_sessionId: SessionId): ExplorerViewInjected => ({
      listEntries: (workspaceId, path, signal) => ctx.workspaces.listFiles(workspaceId, path, signal),
      readFile: (workspaceId, path, signal) => ctx.workspaces.readFile(workspaceId, path, signal),
      // Two envelopes unwrap here: the Remote face folds carrier failures into
      // its own error branch, and the Host method reports `session-not-found`
      // inside the value it carries.
      readChangeset: async (sessionId: SessionId): Promise<ExplorerChangesetResult> => {
        try {
          const call = await ctx.remote.sessionChangeset.read({ sessionId })
          if (!call.ok) return { ok: false, message: call.error.message }
          return call.value.ok
            ? { ok: true, changeset: call.value.value }
            : { ok: false, message: `${call.value.error.code}: ${call.value.error.sessionId}` }
        } catch (error: unknown) {
          return { ok: false, message: error instanceof Error ? error.message : String(error) }
        }
      },
    }),
  }, ExplorerView))
}
