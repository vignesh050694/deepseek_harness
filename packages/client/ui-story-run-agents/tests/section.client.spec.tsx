// @vitest-environment jsdom
/**
 * The Story run agents section shows four phases, says what each one actually
 * resolves to whether it was pinned or inherited, pins a phase the moment a
 * provider is chosen, and refuses to pin a provider that declares no model.
 * Every write goes straight to the settings scope: there is no draft to lose.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StoryRunAgentsSection } from '../src/client/StoryRunAgentsSection.tsx'
import type { StoryRunAgentsSectionProps } from '../src/client/StoryRunAgentsSection.tsx'
import type { CatalogueSnapshot, RoutesSnapshot } from '../src/client/slots.ts'
import { en, type StoryRunAgentsKey } from '../src/client/locales.ts'

afterEach(cleanup)

/** The bound translator the slot system passes in, with `{key}` interpolation. */
const t = ((key: StoryRunAgentsKey, values?: Record<string, string>): string =>
  Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])
) as StoryRunAgentsSectionProps['t']

const CATALOGUE: CatalogueSnapshot = {
  providers: [
    {
      provider: 'openrouter',
      displayName: 'OpenRouter',
      active: true,
      models: [
        { id: 'minimax/minimax-m3:free', name: 'MiniMax M3 (free)' },
        { id: 'poolside/laguna-s-2.1:free', name: 'Poolside Laguna S (free)' },
      ],
    },
    { provider: 'opencode', displayName: 'opencode', active: true, models: [] },
  ],
  fallback: { provider: 'openrouter', model: 'minimax/minimax-m3:free' },
}

function mount(overrides: {
  snapshot?: Partial<RoutesSnapshot>
  catalogue?: CatalogueSnapshot | Error
} = {}) {
  const snapshot: RoutesSnapshot = {
    status: 'ready',
    value: {},
    writable: true,
    ...overrides.snapshot,
  }
  const pin = vi.fn(async () => {})
  const clear = vi.fn(async () => {})
  const catalogue = overrides.catalogue ?? CATALOGUE
  const props = {
    routes: {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      pin,
      clear,
    },
    onCatalogue: vi.fn(async () => {
      if (catalogue instanceof Error) throw catalogue
      return catalogue
    }),
    t,
  }
  return { props: props as unknown as StoryRunAgentsSectionProps, pin, clear }
}

async function renderSection(bench: ReturnType<typeof mount>) {
  await act(async () => { render(<StoryRunAgentsSection {...bench.props} />) })
}

describe('StoryRunAgentsSection', () => {
  it('shows every routable phase, in the order a run reaches them', async () => {
    await renderSection(mount())

    const labels = screen.getAllByRole('cell')
      .filter(cell => cell.querySelector('strong') !== null)
      .map(cell => cell.querySelector('strong')?.textContent)
    expect(labels).toEqual(['Plan', 'Code', 'Review', 'Adversarial'])
  })

  it('shows what an unpinned phase resolves to, so inherited never reads as unset', async () => {
    await renderSection(mount())

    // Four unpinned rows, each naming the default and where it came from.
    expect(screen.getAllByText('minimax/minimax-m3:free')).toHaveLength(4)
    expect(screen.getAllByText(en['resolved.inherited'])).toHaveLength(4)
    expect(screen.queryByText(en['resolved.pinned'])).toBeNull()
  })

  it('marks a pinned phase as pinned and leaves its neighbours inherited', async () => {
    await renderSection(mount({
      snapshot: { value: { code: { provider: 'openrouter', model: 'poolside/laguna-s-2.1:free' } } },
    }))

    expect(screen.getByText('poolside/laguna-s-2.1:free')).toBeTruthy()
    expect(screen.getAllByText(en['resolved.pinned'])).toHaveLength(1)
    expect(screen.getAllByText(en['resolved.inherited'])).toHaveLength(3)
  })

  it('says a phase cannot run when nothing resolves for it at all', async () => {
    await renderSection(mount({ catalogue: { providers: CATALOGUE.providers } }))

    expect(screen.getAllByText(en['resolved.unresolved'])).toHaveLength(4)
  })

  it('pins on the provider first model the moment a provider is chosen', async () => {
    const bench = mount()
    await renderSection(bench)

    fireEvent.change(screen.getByLabelText('Code Provider'), { target: { value: 'openrouter' } })

    expect(bench.pin).toHaveBeenCalledWith('code', {
      provider: 'openrouter',
      model: 'minimax/minimax-m3:free',
    })
  })

  it('clears the phase when a provider that declares no models is chosen', async () => {
    // Pinning a provider with no model would store a route that names nothing.
    const bench = mount()
    await renderSection(bench)

    fireEvent.change(screen.getByLabelText('Plan Provider'), { target: { value: 'opencode' } })

    expect(bench.pin).not.toHaveBeenCalled()
    expect(bench.clear).toHaveBeenCalledWith('plan')
  })

  it('returns a phase to the default when Use default is chosen', async () => {
    const bench = mount({
      snapshot: { value: { review: { provider: 'openrouter', model: 'minimax/minimax-m3:free' } } },
    })
    await renderSection(bench)

    fireEvent.change(screen.getByLabelText('Review Provider'), { target: { value: '' } })

    expect(bench.clear).toHaveBeenCalledWith('review')
  })

  it('changes only the model when the model select is used', async () => {
    const bench = mount({
      snapshot: { value: { code: { provider: 'openrouter', model: 'minimax/minimax-m3:free' } } },
    })
    await renderSection(bench)

    fireEvent.change(screen.getByLabelText('Code Model'), {
      target: { value: 'poolside/laguna-s-2.1:free' },
    })

    expect(bench.pin).toHaveBeenCalledWith('code', {
      provider: 'openrouter',
      model: 'poolside/laguna-s-2.1:free',
    })
  })

  it('explains a pinned provider that declares no models instead of showing an empty select', async () => {
    await renderSection(mount({
      snapshot: { value: { adversarial: { provider: 'opencode', model: 'stale/model' } } },
    }))

    expect(screen.getByText(en['model.empty'])).toBeTruthy()
    expect(screen.getByText(en['model.emptyHint'])).toBeTruthy()
  })

  it('disables every control while the routes have not been read', async () => {
    await renderSection(mount({ snapshot: { status: 'loading' } }))

    expect(screen.getByText(en['status.loading'])).toBeTruthy()
    for (const select of screen.getAllByRole('combobox')) {
      expect((select as HTMLSelectElement).disabled).toBe(true)
    }
  })

  it('says so when the deployment cannot store settings at all', async () => {
    await renderSection(mount({ snapshot: { status: 'unavailable' } }))

    expect(screen.getByText(en['status.unavailable'])).toBeTruthy()
  })

  it('says so when settings are readable but not writable', async () => {
    await renderSection(mount({ snapshot: { writable: false } }))

    expect(screen.getByText(en['status.readonly'])).toBeTruthy()
  })

  it('drops a directory that arrives after the section is gone', async () => {
    // Settings closes while the read is in flight; setting state then would
    // warn about an unmounted component and change nothing anyone can see.
    let settle: (value: CatalogueSnapshot) => void = () => {}
    const bench = mount()
    bench.props.onCatalogue = vi.fn(async () => await new Promise<CatalogueSnapshot>((resolve) => {
      settle = resolve
    }))

    const view = render(<StoryRunAgentsSection {...bench.props} />)
    view.unmount()
    await act(async () => { settle(CATALOGUE) })

    expect(screen.queryByText('minimax/minimax-m3:free')).toBeNull()
  })

  it('drops a directory failure that arrives after the section is gone', async () => {
    let fail: (reason: Error) => void = () => {}
    const bench = mount()
    bench.props.onCatalogue = vi.fn(async () => await new Promise<CatalogueSnapshot>((_resolve, reject) => {
      fail = reject
    }))

    const view = render(<StoryRunAgentsSection {...bench.props} />)
    view.unmount()
    await act(async () => { fail(new Error('gateway down')) })

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reports a non-Error rejection as its text rather than [object Object]', async () => {
    const bench = mount()
    bench.props.onCatalogue = vi.fn(async () => { throw 'directory offline' })
    await renderSection(bench)

    expect(screen.getByRole('alert').textContent).toContain('directory offline')
  })

  it('reports a non-Error write rejection the same way', async () => {
    const bench = mount()
    bench.props.routes.clear = vi.fn(async () => { throw 'scope detached' })
    await renderSection(bench)

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Plan Provider'), { target: { value: 'opencode' } })
    })

    expect(screen.getByRole('alert').textContent).toContain('scope detached')
  })

  it('reports a directory that could not be read, where it failed', async () => {
    await renderSection(mount({ catalogue: new Error('gateway down') }))

    expect(screen.getByRole('alert').textContent).toContain('gateway down')
  })

  it('reports a refused write without losing the row it happened on', async () => {
    const bench = mount()
    bench.props.routes.pin = vi.fn(async () => { throw new Error('revision conflict') })
    await renderSection(bench)

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Code Provider'), { target: { value: 'openrouter' } })
    })

    expect(screen.getByRole('alert').textContent).toContain('revision conflict')
    expect(screen.getAllByRole('row')).toHaveLength(5)
  })
})
