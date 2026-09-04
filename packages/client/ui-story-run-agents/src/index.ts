/**
 * Story-run agent routing surface plugin, node half. Pure UI plugin: the empty
 * apply exists so the plugin appears in the host cordis.yml / Loader; the
 * browser half ships via exports["./client"], discovered through the
 * package.json dsh.client declaration.
 *
 * The routes this surface edits are owned by the story-run domain, which
 * installs their settings namespace and reads it live. Nothing host-side
 * belongs here.
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
