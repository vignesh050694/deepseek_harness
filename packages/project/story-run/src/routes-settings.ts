/**
 * The settings section behind {@link STORY_RUN_ROUTES_SETTINGS_NAMESPACE}: its
 * schema, and the installation that hands the pipeline a live reader.
 *
 * Split from `./routes.ts` because that module is read by the browser half and
 * this one is not: it pulls the settings package and the schema runtime, which
 * the client bundle-purity check forbids.
 *
 * @module @deepseek-ai/dsh-story-run/src/routes-settings
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { STORY_RUN_ROUTES_SETTINGS_NAMESPACE } from './routes.ts'
import type { StoryRunPhaseRoute, StoryRunRouteSettings } from './routes.ts'

/** Schema of one phase's route; a half-written pair is read as unpinned. */
const phaseRouteSchema: z<StoryRunPhaseRoute> = z.object({
  provider: z.string(),
  model: z.string(),
})

/** Schema of the per-phase routing settings section. */
export const STORY_RUN_ROUTES_SETTINGS_SCHEMA: z<StoryRunRouteSettings> = z.object({
  plan: phaseRouteSchema,
  code: phaseRouteSchema,
  review: phaseRouteSchema,
  adversarial: phaseRouteSchema,
})

/**
 * Install the routing settings section and hand back a live reader.
 *
 * Read through the returned function on every request rather than captured
 * once: the settings document is served live, so a route chosen on the screen
 * reaches the next phase without restarting the harness — the same contract
 * `agentDefaultModel` already keeps for the default selection.
 * @param ctx - the host context the section installs on.
 * @returns a function answering the current routes; `{}` until a settings
 * provider is mounted, and `{}` forever in a deployment that composes none.
 */
export function installStoryRunRoutes(ctx: Context): () => StoryRunRouteSettings {
  const entry: StoryRunRouteSettings = {}
  let source: () => StoryRunRouteSettings = () => entry
  installSettingsSection(
    ctx,
    settingsNamespace(STORY_RUN_ROUTES_SETTINGS_NAMESPACE),
    STORY_RUN_ROUTES_SETTINGS_SCHEMA,
    entry,
    {
      setSource: (current) => { source = current },
      // Every read goes through the returned closure, so nothing derived at
      // registration time needs rebuilding when the document changes.
      onChange: () => {},
    },
  )
  return () => source()
}
