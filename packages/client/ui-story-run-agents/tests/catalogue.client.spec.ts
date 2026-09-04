/**
 * The join this surface makes: the provider directory against the settings
 * document, and the default selection an unpinned phase falls through to.
 */

import { describe, expect, it } from 'vitest'
import { defaultRouteOf, modelsOf, projectProviders, usableProviders } from '../src/client/catalogue.ts'

const DIRECTORY = [
  {
    provider: 'openrouter',
    displayName: 'OpenRouter',
    settingsNs: 'llm-pi-ai',
    settingsPath: ['providers', 'openrouter'],
    active: true,
  },
  {
    provider: 'opencode',
    displayName: 'opencode',
    settingsNs: 'llm-pi-ai',
    settingsPath: ['providers', 'opencode'],
    active: true,
  },
]

const VIEWS = [
  {
    ns: 'llm-pi-ai',
    value: {
      providers: {
        openrouter: {
          apiKeyEnv: 'OPENROUTER_API_KEY',
          models: [
            { id: 'minimax/minimax-m3:free', name: 'MiniMax M3 (free)' },
            { id: 'poolside/laguna-s-2.1:free', name: 'Poolside Laguna S (free)' },
          ],
        },
        opencode: { apiKeyEnv: 'OPENCODE_API_KEY' },
      },
    },
  },
  { ns: 'agent-default-model', value: { provider: 'openrouter', model: 'minimax/minimax-m3:free' } },
]

describe('modelsOf', () => {
  it('reads the ids and names a profile declares', () => {
    expect(modelsOf({ models: [{ id: 'a/b', name: 'Ay Bee' }] }))
      .toEqual([{ id: 'a/b', name: 'Ay Bee' }])
  })

  it('falls back to the id when a profile names no display name', () => {
    expect(modelsOf({ models: [{ id: 'a/b' }] })).toEqual([{ id: 'a/b', name: 'a/b' }])
    expect(modelsOf({ models: [{ id: 'a/b', name: '' }] })).toEqual([{ id: 'a/b', name: 'a/b' }])
  })

  it('answers empty for a profile that declares no models, which is a real state', () => {
    expect(modelsOf({})).toEqual([])
    expect(modelsOf(undefined)).toEqual([])
    expect(modelsOf(null)).toEqual([])
    expect(modelsOf({ models: 'not a list' })).toEqual([])
  })

  it('skips entries that name no usable id rather than offering a blank option', () => {
    expect(modelsOf({ models: [null, 'text', { id: 42 }, { id: '  ' }, { id: 'a/b' }] }))
      .toEqual([{ id: 'a/b', name: 'a/b' }])
  })
})

describe('projectProviders', () => {
  it('joins each directory entry to the models its profile declares', () => {
    const providers = projectProviders(DIRECTORY, VIEWS)

    expect(providers).toHaveLength(2)
    expect(providers[0]).toMatchObject({ provider: 'openrouter', displayName: 'OpenRouter', active: true, apiKeyEnv: 'OPENROUTER_API_KEY' })
    expect(providers[0]?.models.map(model => model.id))
      .toEqual(['minimax/minimax-m3:free', 'poolside/laguna-s-2.1:free'])
  })

  it('keeps a provider whose profile declares no models, with an empty list', () => {
    // opencode is a real route whose address lives on each model; hiding it
    // would leave the surface unable to say why it offers nothing.
    expect(projectProviders(DIRECTORY, VIEWS)[1]).toMatchObject({ provider: 'opencode', models: [] })
  })

  it('survives a namespace the host did not describe', () => {
    expect(projectProviders(DIRECTORY, [])).toEqual([
      { provider: 'openrouter', displayName: 'OpenRouter', active: true, models: [] },
      { provider: 'opencode', displayName: 'opencode', active: true, models: [] },
    ])
  })

  it('omits the credential reference when a profile names none', () => {
    expect(projectProviders(DIRECTORY, [])[0]).not.toHaveProperty('apiKeyEnv')
  })

  it('survives a path that does not resolve inside the namespace it names', () => {
    const views = [{ ns: 'llm-pi-ai', value: { providers: 'not an object' } }]

    expect(projectProviders(DIRECTORY, views)[0]?.models).toEqual([])
  })

  it('preserves the directory order it was given', () => {
    expect(projectProviders(DIRECTORY, VIEWS).map(entry => entry.provider))
      .toEqual(['openrouter', 'opencode'])
  })
})

describe('usableProviders', () => {
  const joined = projectProviders(DIRECTORY, VIEWS)

  it('offers only the providers whose key is actually configured', () => {
    const usable = usableProviders(joined, { OPENROUTER_API_KEY: { configured: true } })

    expect(usable.map(entry => entry.provider)).toEqual(['openrouter'])
  })

  it('offers both once both keys are set', () => {
    const usable = usableProviders(joined, {
      OPENROUTER_API_KEY: { configured: true },
      OPENCODE_API_KEY: { configured: true },
    })

    expect(usable.map(entry => entry.provider)).toEqual(['openrouter', 'opencode'])
  })

  it('drops a reference the host described as unconfigured, and one it never described', () => {
    expect(usableProviders(joined, { OPENROUTER_API_KEY: { configured: false } })).toEqual([])
    expect(usableProviders(joined, {})).toEqual([])
  })

  it('keeps a provider that names no credential, because it needs none', () => {
    const local = [{
      provider: 'local',
      displayName: 'Local',
      settingsNs: 'llm-local',
      settingsPath: [],
      active: true,
    }]

    expect(usableProviders(projectProviders(local, []), {}).map(entry => entry.provider))
      .toEqual(['local'])
  })
})

describe('defaultRouteOf', () => {
  it('answers the selection an unpinned phase falls through to', () => {
    expect(defaultRouteOf(VIEWS, 'agent-default-model'))
      .toEqual({ provider: 'openrouter', model: 'minimax/minimax-m3:free' })
  })

  it('answers undefined when no default resolves, so the row can say so', () => {
    expect(defaultRouteOf(VIEWS, 'absent-namespace')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: {} }], 'n')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: { provider: 'openrouter' } }], 'n')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: { model: 'a/b' } }], 'n')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: { provider: '', model: 'a/b' } }], 'n')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: { provider: 'p', model: '' } }], 'n')).toBeUndefined()
    expect(defaultRouteOf([{ ns: 'n', value: null }], 'n')).toBeUndefined()
  })
})
