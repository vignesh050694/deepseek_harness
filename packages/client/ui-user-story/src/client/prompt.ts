/**
 * Story → development-prompt formatting. The Develop flow turns one recorded
 * user story into the opening text prompt of the fresh development
 * conversation; the model-facing text names the goal, background, and the
 * definition of done in the story's own vocabulary (no UI or transport
 * terms). Pure and free of client imports so the host and component tests
 * share it.
 */

import type { UserStory } from '@deepseek-ai/dsh-user-story/client'

/**
 * Render one story as the opening development prompt: the title as the goal,
 * the description as background, the acceptance criteria as the definition of
 * done, and the priority as a delivery hint. Absent optional sections drop
 * out rather than rendering empty labels.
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
  return lines.join('\n')
}
