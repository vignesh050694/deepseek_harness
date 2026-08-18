/**
 * formatStoryPrompt: the model-facing opening prompt for a story's development
 * conversation. These specs pin the section contract — the title is the goal,
 * the description and acceptance criteria appear only when supplied, and the
 * priority is always a trailing delivery hint — so the model sees the story in
 * its own vocabulary with no UI or transport terms.
 */
import { describe, expect, it } from 'vitest'
import type { UserStory, UserStoryId } from '@deepseek-ai/dsh-user-story/client'
import { formatStoryPrompt } from '../src/client/prompt.ts'

function story(overrides: Partial<UserStory> = {}): UserStory {
  return {
    id: 'us-1' as UserStoryId,
    title: 'Add login',
    priority: 'high',
    status: 'open',
    createdAt: 1,
    ...overrides,
  }
}

describe('formatStoryPrompt', () => {
  it('renders the full story with goal, background, definition of done, and priority', () => {
    const text = formatStoryPrompt(story({
      description: 'Users need to sign in.',
      acceptanceCriteria: 'A user can log in with email and password.',
    }))

    expect(text).toBe([
      'Implement the following user story.',
      '',
      '# Add login',
      '',
      '## Description',
      'Users need to sign in.',
      '',
      '## Acceptance criteria',
      'A user can log in with email and password.',
      '',
      'Priority: high',
    ].join('\n'))
  })

  it('omits the description and acceptance sections when they were never supplied', () => {
    const text = formatStoryPrompt(story())

    expect(text).toBe([
      'Implement the following user story.',
      '',
      '# Add login',
      '',
      'Priority: high',
    ].join('\n'))
    expect(text).not.toContain('## Description')
    expect(text).not.toContain('## Acceptance criteria')
  })

  it('treats empty optional sections as absent rather than rendering blank labels', () => {
    const text = formatStoryPrompt(story({ description: '', acceptanceCriteria: '' }))

    expect(text).not.toContain('## Description')
    expect(text).not.toContain('## Acceptance criteria')
  })

  it('carries whichever priority the story holds', () => {
    expect(formatStoryPrompt(story({ priority: 'low' }))).toContain('Priority: low')
    expect(formatStoryPrompt(story({ priority: 'medium' }))).toContain('Priority: medium')
  })
})
