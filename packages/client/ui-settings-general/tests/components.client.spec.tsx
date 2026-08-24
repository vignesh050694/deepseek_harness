// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import type { GeneralSectionComponentProps } from '../src/client/GeneralSection.tsx'
import { GeneralSection } from '../src/client/GeneralSection.tsx'
import { CloseLabel, HeaderContent, TriggerContent } from '../src/client/chrome.tsx'
import type { TriggerContentProps } from '../src/client/chrome.tsx'
import { AccountRow } from '../src/client/AccountRow.tsx'
import { SettingsDocumentAction } from '../src/client/SettingsDocumentAction.tsx'
import { SettingsDocumentStore } from '../src/client/settings-document-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
afterEach(() => { window.localStorage.clear() })

/** The login gate's persistence key (session-user.ts contract). */
const AUTH_KEY = 'dsh.web.auth.v1'

// The seat's key domain is settings ∪ common; the stub answers from the
// package dictionary and falls back to the key like the real chain.
const t: TriggerContentProps['t'] = key => (en as Record<string, string>)[key] ?? key

// Global standard kit stubs: none of these components consume the hooks.
const unusedHook = (() => { throw new Error('unused by settings-general components') }) as never
const kit = { useSessions: unusedHook, useWorkspaces: unusedHook }

describe('chrome content', () => {
  it('TriggerContent shows the session name and initials beside the Settings label when wide', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: 'octocat', name: 'Octo Cat' }))
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    expect(screen.getByText('Octo Cat')).toBeTruthy()
    expect(container.querySelector('[class*="avatarInitials"]')?.textContent).toBe('OC')
    // The accessible name stays the entry point, not the signed-in account.
    expect(screen.getByText('Settings')).toBeTruthy()
  })

  it('TriggerContent falls back to the login-derived initials without a display name', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: 'octocat' }))
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    expect(screen.getByText('octocat')).toBeTruthy()
    expect(container.querySelector('[class*="avatarInitials"]')?.textContent).toBe('O')
  })

  it('TriggerContent renders the session avatar image over initials when one is stored', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({
      provider: 'github', login: 'octocat', avatarUrl: 'https://avatars.example/octocat.png',
    }))
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    const image = container.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://avatars.example/octocat.png')
    expect(container.querySelector('[class*="avatarInitials"]')).toBeNull()
  })

  it('TriggerContent keeps only the picture and the hidden label in the rail state', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: 'octocat' }))
    const { container } = render(<TriggerContent {...kit} wide={false} t={t} />)
    expect(screen.queryByText('octocat')).toBeNull()
    expect(container.querySelector('[class*="avatar"]')).toBeTruthy()
    expect(screen.getByText('Settings')).toBeTruthy()
  })

  it('TriggerContent renders the fallback account without any stored session', () => {
    const { container } = render(<TriggerContent {...kit} wide t={t} />)
    expect(screen.getByText('Account')).toBeTruthy()
    expect(container.querySelector('[class*="avatarInitials"]')?.textContent).toBe('A')
  })

  it('HeaderContent and CloseLabel render their translated text', () => {
    render(<HeaderContent {...kit} t={t} />)
    render(<CloseLabel {...kit} t={t} />)
    expect(screen.getByText('Settings')).toBeTruthy()
    expect(screen.getByText('Close')).toBeTruthy()
  })
})

describe('GeneralSection', () => {
  function mount() {
    const renderSlot = vi.fn(
      ((key: string) => <div data-testid={`slot-${key}`} />) as GeneralSectionComponentProps['renderSlot'],
    )
    const props: GeneralSectionComponentProps = { ...kit, renderSlot, close: vi.fn(), t }
    const view = render(<GeneralSection {...props} />)
    return { view, renderSlot }
  }

  it('renders the item slot as the section body', () => {
    const { renderSlot } = mount()
    expect(renderSlot).toHaveBeenCalledWith('settings.general.item', {})
    expect(screen.getByTestId('slot-settings.general.item')).toBeTruthy()
  })
})

describe('SettingsDocumentAction', () => {
  it('appears only for a file-backed provider and requests its Host-owned document', async () => {
    const openDocument = vi.fn(() => Promise.resolve({
      rpcId: 'document-open' as never,
      result: { ok: true as const, value: { opened: true as const } },
    }))
    const controller = new SettingsDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          rpcId: 'document-action' as never,
          result: {
            ok: true as const,
            value: { writable: true, hasDocument: true, namespaces: [] },
          },
        })),
        openDocument,
      },
    } as never)
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    const action = await screen.findByRole('button', { name: 'Open configuration file' })
    fireEvent.click(action)
    await waitFor(() => { expect(openDocument).toHaveBeenCalledWith({}) })
  })

  it('stays absent without a document and retries availability after remount', async () => {
    const describe = vi.fn()
      .mockResolvedValueOnce({
        rpcId: 'document-action-absent' as never,
        result: { ok: true as const, value: { writable: true, hasDocument: false, namespaces: [] } },
      })
      .mockResolvedValueOnce({
        rpcId: 'document-action-ready' as never,
        result: { ok: true as const, value: { writable: true, hasDocument: true, namespaces: [] } },
      })
    const controller = new SettingsDocumentStore({
      settings: {
        describe,
        openDocument: vi.fn(),
      },
    } as never)
    const first = render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    await waitFor(() => { expect(controller.store.getSnapshot().status).toBe('unavailable') })
    expect(screen.queryByRole('button', { name: 'Open configuration file' })).toBeNull()
    first.unmount()
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    expect(await screen.findByRole('button', { name: 'Open configuration file' })).toBeTruthy()
    expect(describe).toHaveBeenCalledTimes(2)
  })

  it('keeps the action available and reports a native-open failure', async () => {
    const controller = new SettingsDocumentStore({
      settings: {
        describe: vi.fn(() => Promise.resolve({
          rpcId: 'document-action' as never,
          result: {
            ok: true as const,
            value: { writable: true, hasDocument: true, namespaces: [] },
          },
        })),
        openDocument: vi.fn(() => Promise.resolve({
          rpcId: 'document-open-failed' as never,
          result: { ok: false as const, error: { code: 'internal' as const, message: 'xdg-open missing', details: {} } },
        })),
      },
    } as never)
    render(<SettingsDocumentAction
      {...kit}
      t={t}
      controller={controller}
      useSnapshot={bindSnapshotSelector(controller.store)}
    />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open configuration file' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not open configuration file')
    expect(screen.getByRole('button', { name: 'Open configuration file' })).toBeTruthy()
  })
})

describe('AccountRow', () => {
  it('renders user details and logs out when clicked', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: 'octocat', name: 'Octo Cat' }))
    const logoutListener = vi.fn()
    window.addEventListener('dsh:auth:signout', logoutListener)

    render(<AccountRow {...kit} t={t} />)
    expect(screen.getByText('Octo Cat')).toBeTruthy()
    expect(screen.getByText('@octocat')).toBeTruthy()
    expect(screen.getByText('Connected via GitHub')).toBeTruthy()

    const logoutBtn = screen.getByRole('button', { name: 'Log out' })
    fireEvent.click(logoutBtn)
    expect(logoutListener).toHaveBeenCalledOnce()
    expect(window.localStorage.getItem(AUTH_KEY)).toBeNull()
  })
})
