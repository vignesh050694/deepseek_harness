/**
 * Story → development-prompt formatting. The Develop flow turns one recorded
 * user story into the opening text prompt of the fresh development
 * conversation; the model-facing text names the goal, background, and the
 * definition of done in the story's own vocabulary (no UI or transport
 * terms), then closes with the standing implementation conventions so every
 * story lands in the workspace's existing idiom rather than a fresh one.
 * Pure and free of client imports so the host and component tests share it.
 */

import type { UserStory } from '@deepseek-ai/dsh-user-story/client'

/**
 * The standing conventions appended to every development prompt. The rule is
 * deliberately one-directional: the workspace it is read in wins, and the
 * named fallback applies only where the workspace has established nothing to
 * match. A story developed against an existing repository therefore extends
 * that repository's patterns instead of importing a second vocabulary beside
 * them, which is the failure this section exists to prevent.
 */
export const IMPLEMENTATION_CONVENTIONS: readonly string[] = [
  '## Implementation conventions',
  '',
  'Match this repository before adding to it. Read `.dsh/ui-conventions.md` when it',
  'exists and follow it. Otherwise establish the conventions from the code itself —',
  'where components live, how they are styled, which component library and design',
  'tokens are already in use — and extend those patterns rather than introducing a',
  'parallel one.',
  '',
  'Reach for a new UI library or styling approach only where this repository has',
  'established none. In that case build on Base UI (`@base-ui/react`) for component',
  'behavior, styled with plain CSS over the design tokens this project defines.',
]

/**
 * Render one story as the opening development prompt: the title as the goal,
 * the description as background, the acceptance criteria as the definition of
 * done, the priority as a delivery hint, and the standing implementation
 * conventions as the closing section. Absent optional sections drop out
 * rather than rendering empty labels.
 * @param story - the recorded story to develop.
 * @returns the text content for the opening prompt part.
 */
export function formatStoryPrompt(story: UserStory): string {
  const lines: string[] = [
    'Implement the following user story.',
    '',
    `# ${story.title}`,
  ]
  if (story.description !== undefined && story.description !== '') {
    lines.push('', '## Description', story.description)
  }
  if (story.acceptanceCriteria !== undefined && story.acceptanceCriteria !== '') {
    lines.push('', '## Acceptance criteria', story.acceptanceCriteria)
  }
  lines.push('', `Priority: ${story.priority}`)
  lines.push('', ...IMPLEMENTATION_CONVENTIONS)
  return lines.join('\n')
}
