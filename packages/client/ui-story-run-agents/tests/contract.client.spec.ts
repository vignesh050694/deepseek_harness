/**
 * The browser half owns a copy of the routing vocabulary because the client
 * bundle admits no cross-plugin value import. These assertions are what make it
 * a mirror instead of a fork: the domain's own values are imported here, where
 * nothing is bundled, and compared to the copy the surface ships.
 */

import { describe, expect, it } from 'vitest'
import {
  STORY_RUN_AGENT_PHASES,
  STORY_RUN_ROUTES_SETTINGS_NAMESPACE,
  routeFor,
} from '@deepseek-ai/dsh-story-run/client'
import type { StoryRunPhaseRoute, StoryRunRouteSettings } from '@deepseek-ai/dsh-story-run/client'
import { AGENT_PHASES, ROUTES_SETTINGS_NAMESPACE, pinnedRouteOf } from '../src/client/phases.ts'

describe('routing vocabulary mirror', () => {
  it('lists the same phases, in the same order, as the domain', () => {
    expect(AGENT_PHASES).toEqual(STORY_RUN_AGENT_PHASES)
  })

  it('writes to the namespace the domain reads', () => {
    expect(ROUTES_SETTINGS_NAMESPACE).toBe(STORY_RUN_ROUTES_SETTINGS_NAMESPACE)
  })

  it('decides pinned versus inherited exactly as the pipeline does', () => {
    // The last case is what the schema materialises for an unpinned phase: an
    // entry carrying neither field, which the static type cannot express and
    // both implementations must still read as inherited.
    const cases: readonly StoryRunRouteSettings[] = [
      {},
      { code: { provider: 'openrouter', model: 'a/b' } },
      { code: { provider: ' openrouter ', model: ' a/b ' } },
      { code: { provider: '', model: 'a/b' } },
      { code: { provider: 'openrouter', model: '' } },
      { code: {} as StoryRunPhaseRoute },
    ]

    for (const settings of cases) {
      for (const phase of STORY_RUN_AGENT_PHASES) {
        expect(pinnedRouteOf(settings, phase)).toEqual(routeFor(settings, phase))
      }
    }
  })
})
