/**
 * Adversarial review plugin, node half. Pure UI plugin: the empty apply exists
 * so the plugin appears in the host cordis.yml / Loader; the browser half ships
 * via exports["./client"], discovered through the package.json dsh.client
 * declaration. The runs it presents live in `@deepseek-ai/dsh-adversarial-review`
 * and reach the browser through that package's Remote namespace.
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
