/** `userStory` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'userStory'

/** The userStory namespace key union. */
export type UserStoryKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'add.button': 'Add user story',
  'add.aria': 'Add user story',
  'trigger.label': 'User stories',
  'trigger.aria': 'Open the user stories panel',
  'panel.title': 'User stories',
  'panel.close': 'Close',
  'panel.empty': 'No user stories yet. Click “Add user story” to begin.',
  'panel.loading': 'Loading…',
  'panel.error': 'Failed to load: {message}',
  'form.title': 'Title',
  'form.title.aria': 'Story title',
  'form.description': 'Description',
  'form.description.aria': 'Story description',
  'form.acceptance': 'Acceptance criteria',
  'form.acceptance.aria': 'Acceptance criteria',
  'form.priority': 'Priority',
  'form.priority.aria': 'Priority',
  'form.status': 'Status',
  'form.status.aria': 'Status',
  'form.submit': 'Save',
  'form.cancel': 'Cancel',
  'priority.low': 'Low',
  'priority.medium': 'Medium',
  'priority.high': 'High',
  'status.open': 'Open',
  'status.in_progress': 'In progress',
  'status.done': 'Done',
  'story.count': '{count} user stories',
  'develop.button': 'Develop',
  'develop.pending': 'Starting…',
  'develop.aria': 'Start a new development session for “{title}”',
  'develop.failed': 'Failed to start the development session: {message}',
  'error.emptyTitle': 'Title cannot be empty',
  'error.failed': 'Failed to save: {message}',
  'empty.none': 'No user stories yet. Click “Add user story” to begin.',
  'destination.label': 'Develop into',
  'destination.local': 'Local folder',
  'destination.github': 'GitHub repository',
  'destination.loading': 'Loading repositories…',
  'destination.github.disconnected': 'GitHub is not connected; connect it in Settings first.',
  'destination.github.empty': 'No accessible repositories.',
  'destination.github.pick': 'Select a repository',
} satisfies Record<string, string>
