/**
 * Story-run agent routing copy.
 * @module @deepseek-ai/dsh-client-ui-story-run-agents/client/locales
 */

/** Locale namespace the routing copy registers under. */
export const NS = 'storyRunAgents'

/** English dictionary. */
export const en = {
  'nav.label': 'Story run agents',
  'section.title': 'Story run agents',
  'section.intro': 'A story run drives four agent phases. Give any phase its own provider and model, or leave it on the default set in Models.',

  'column.phase': 'Phase',
  'column.provider': 'Provider',
  'column.model': 'Model',
  'column.resolved': 'Resolves to',

  'phase.plan': 'Plan',
  'phase.plan.hint': 'Reads the checkout and writes the step breakdown.',
  'phase.code': 'Code',
  'phase.code.hint': 'Implements the plan in the checkout and commits the result.',
  'phase.review': 'Review',
  'phase.review.hint': 'Reads the diff for correctness defects.',
  'phase.adversarial': 'Adversarial',
  'phase.adversarial.hint': 'Hunts the inputs and states under which the change fails.',

  'provider.default': 'Use default',
  'model.none': '—',
  'model.empty': 'No models configured',
  'model.emptyHint': 'This provider declares no models yet. Add one on the Models page.',

  'resolved.pinned': 'pinned on this screen',
  'resolved.inherited': 'inherited from Models',
  'resolved.unresolved': 'No default is configured, so this phase cannot run.',

  'status.loading': 'Loading…',
  'status.unavailable': 'This deployment stores no settings, so routes cannot be saved here.',
  'status.readonly': 'Settings are read-only in this session.',
  'error.load': 'Could not read the providers: {message}',
  'error.save': 'Could not save that route: {message}',
} satisfies Record<string, string>

/** Every copy key this package's surface renders. */
export type StoryRunAgentsKey = keyof typeof en
