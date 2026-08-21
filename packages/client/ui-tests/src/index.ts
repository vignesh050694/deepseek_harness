/**
 * Automated tests plugin, node half. Pure UI plugin: the empty apply exists so
 * the plugin appears in the host cordis.yml / Loader; the browser half ships
 * via exports["./client"], discovered through the package.json dsh.client
 * declaration. The suites and runs it presents live in
 * `@deepseek-ai/dsh-test-run` and reach the browser through that package's
 * Remote namespace.
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
