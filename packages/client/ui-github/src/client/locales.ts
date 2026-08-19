/**
 * GitHub settings-surface and repository-chooser copy.
 * @module @deepseek-ai/dsh-client-ui-github/client/locales
 */

/** Locale namespace the GitHub settings copy registers under. */
export const NS = 'github'

/** English dictionary (the key-set source of truth). */
export const en = {
  'nav.label': 'GitHub integration',
  'connect.title': 'Connect GitHub',
  'connect.hint': 'Link your GitHub account to execute user stories into a selected repository.',
  'connect.button': 'Connect GitHub',
  'connecting.title': 'Approve the device on GitHub',
  'connecting.open': 'Open verification page',
  'connecting.code.label': 'Code',
  'connecting.pending': 'Waiting for approval…',
  'connecting.authorized': 'Authorized',
  'connecting.expired': 'The verification expired; start over.',
  'connecting.error': 'Verification failed: {message}',
  'connected.title': 'Connected',
  'connected.account': 'Account',
  'disconnect.button': 'Disconnect',
  'repos.dialog': 'Add a workspace from GitHub',
  'repos.filter': 'Filter repositories',
  'repos.order': 'Order by',
  'repos.order.updated': 'Recently updated',
  'repos.order.name': 'Name',
  'repos.list': 'Accessible repositories',
  'repos.noMatches': 'No repositories match.',
  'repos.create': 'Create Workspace',
  'repos.cancel': 'Cancel',
  'repos.connecting': 'Checking the token…',
  'repos.cloning': 'Cloning {name}…',
  'pull.title': 'Pull latest changes',
  'pull.running': 'Pulling from GitHub…',
  'pull.dismiss': 'Close',
  'repos.title': 'Repositories',
  'repos.empty': 'No accessible repositories.',
  'repos.private': 'Private',
  'unconfigured': 'No GitHub OAuth client id is configured, so the device flow is unavailable.',
  'token.label': 'Personal access token',
  'token.placeholder': 'ghp_…',
  'token.connect': 'Connect with token',
  'token.hint': 'A classic token needs the repo scope to clone private repositories; the token is stored on this host only.',
  'loading': 'Loading…',
  'error': 'Something went wrong: {message}',
} satisfies Record<string, string>

/** Every copy key this package's surfaces render. */
export type GithubKey = keyof typeof en
