/**
 * Sandbox-environment settings and execution-target copy.
 * @module @deepseek-ai/dsh-client-ui-remote-host/client/locales
 */

/** Locale namespace the sandbox-environment copy registers under. */
export const NS = 'remoteHost'

/** English dictionary. */
export const en = {
  'nav.label': 'Sandbox Environments',
  'list.title': 'Configured sandboxes',
  'list.empty': 'No sandbox is configured yet. Add one to let a workspace run its commands on a remote machine.',
  'list.endpoint': '{username}@{host}:{port}',
  'list.verified': 'Connection verified',
  'list.unverified': 'Credentials changed and have not been re-tested.',
  'add.button': 'Add Sandbox',
  'form.title': 'Add sandbox',
  'field.name': 'Name',
  'field.name.placeholder': 'e.g. Dev EC2',
  'field.host': 'Host / IP address',
  'field.port': 'Port',
  'field.username': 'Username',
  'field.auth': 'Authentication',
  'auth.password': 'Password',
  'auth.privateKey': 'SSH private key',
  'field.password': 'Password',
  'field.privateKey': 'Private key (PEM)',
  'field.privateKey.placeholder': '-----BEGIN OPENSSH PRIVATE KEY-----',
  'field.passphrase': 'Key passphrase (optional)',
  'field.workdir': 'Remote working directory (optional)',
  'field.workdir.hint': 'Left empty, commands run wherever the login shell starts.',
  'test.button': 'Test Connection',
  'test.running': 'Connecting…',
  'test.success': 'Connection successful',
  'test.successDetail': 'Connection successful: {banner}',
  'test.failure': 'Failed to connect: {message}',
  'test.required': 'Test the connection before saving.',
  'save.button': 'Save',
  'save.running': 'Saving…',
  'cancel.button': 'Cancel',
  'close.button': 'Close',
  'remove.button': 'Remove',
  'remove.running': 'Removing…',
  'executionTarget.title': 'Execution Environment',
  'executionTarget.local': 'Local Machine',
  'executionTarget.local.hint': 'Run commands on the machine running the harness.',
  'executionTarget.sandbox': 'Remote Sandbox',
  'executionTarget.sandbox.hint': 'Run commands over SSH on a configured remote machine.',
  'executionTarget.select': 'Sandbox',
  'executionTarget.confirm': 'Create Workspace',
  'loading': 'Loading…',
  'error': 'Something went wrong: {message}',
} satisfies Record<string, string>

/** Every copy key this package's surfaces render. */
export type RemoteHostKey = keyof typeof en
