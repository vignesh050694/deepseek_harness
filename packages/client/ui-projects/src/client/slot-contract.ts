/**
 * The `cadence.models.page` slot type — the body of Cadence Factory's Models
 * tab, contributed by whichever plugin owns story-run model routing.
 *
 * Cadence Factory draws the tab, names the four phases and says what each one
 * is for; it does not own the editor that pins them. That editor belongs to the
 * story-run agents plugin, which already reads the provider directory and
 * writes the routing settings namespace, and the client bundle admits no
 * cross-plugin value import — so the component crosses as a slot contribution
 * rather than an import.
 *
 * Not reusing `settings.section`: a slot may be declared by exactly one owner,
 * and the settings shell declares that one. A second declaration throws at
 * registration. This is also the better contract — an entry here is answering
 * "what fills the Models tab", not "what is a settings section", and a
 * deployment can answer the two differently.
 *
 * TYPE HOME RATIONALE: the page declares this slot at runtime, so the type
 * lives with its declarer, as `settings.plugin.item` does with its tab.
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** The Models tab body in Cadence Factory (see module JSDoc). */
    'cadence.models.page': { kind: 'list'; scope: 'root'; owner: CadenceModelsPageOwnerProps }
  }
}

/**
 * Owner share of a Models-tab contribution.
 *
 * `close` mirrors the one affordance a settings section receives, so the same
 * component can serve both hosts without learning which one mounted it.
 */
export interface CadenceModelsPageOwnerProps {
  /** Leave the Models tab; the page owns which tab is open. */
  close: () => void
}
