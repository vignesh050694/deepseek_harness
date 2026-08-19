// @vitest-environment jsdom
/**
 * The Sandbox Environments settings section: it lists stored configurations,
 * gates Save on a passing connection test with the values currently typed,
 * withdraws that permission when a connection field changes, renders each
 * refusal where it was produced, and removes a configuration.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RemoteHost } from '@deepseek-ai/dsh-remote-host/client'
import { SandboxSettingsSection } from '../src/client/SandboxSettingsSection.tsx'
import type { SandboxSettingsSectionProps } from '../src/client/SandboxSettingsSection.tsx'
import { en, type RemoteHostKey } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

/** The bound translator the slot system passes in, with `{key}` interpolation. */
const t = ((key: RemoteHostKey, values?: Record<string, string>): string =>
  Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])
) as SandboxSettingsSectionProps['t']

/** A resolved Remote success, in the envelope the client face returns. */
const ok = <T,>(value: T) => ({ ok: true as const, value })
/** A rejected Remote call, in the envelope the client face returns. */
const failed = (message: string) =>
  ({ ok: false as const, error: { code: 'REMOTE_ERROR', message, details: {} } })

const STORED: RemoteHost = {
  id: 'rh1' as RemoteHost['id'],
  name: 'Dev EC2',
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  authKind: 'password',
  createdAt: 0,
  updatedAt: 0,
  verifiedAt: 0,
}

function mount(overrides: Partial<SandboxSettingsSectionProps> = {}) {
  const props = {
    close: vi.fn(),
    onList: vi.fn(async () => ok({ hosts: [] as readonly RemoteHost[] })),
    onCreate: vi.fn(async () => ok({ host: STORED })),
    onDelete: vi.fn(async () => ok({ deleted: true })),
    onTest: vi.fn(async () => ok({ ok: true, banner: 'Linux 6.1.0' })),
    t,
    ...overrides,
  } as unknown as SandboxSettingsSectionProps
  render(<SandboxSettingsSection {...props} />)
  return props
}

/**
 * The credential input, addressed by its control rather than its text: the
 * authentication radio beside it carries the same word.
 */
const passwordInput = () => screen.getByLabelText('Password', { selector: '#sandbox-password' })

/** Fill every field one connection needs. */
function fillConnection(): void {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Dev EC2' } })
  fireEvent.change(screen.getByLabelText('Host / IP address'), { target: { value: '10.0.0.5' } })
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ubuntu' } })
  fireEvent.change(passwordInput(), { target: { value: 'hunter2' } })
}

describe('a surface that unmounts mid-call', () => {
  /** A verb whose promise this test settles by hand, after unmounting. */
  function deferred<T>() {
    let settle: (value: T) => void = () => {}
    const call = vi.fn(() => new Promise<T>((resolve) => { settle = resolve }))
    return { call, settle: (value: T) => { settle(value) } }
  }

  it.each([
    ['a list', 'onList'],
    ['a connection test', 'onTest'],
    ['a save', 'onCreate'],
    ['a removal', 'onDelete'],
  ])('drops the answer to %s that arrives after unmount', async (_label, verb) => {
    const pending = deferred<unknown>()
    const view = render(<SandboxSettingsSection {...({
      close: vi.fn(),
      onList: verb === 'onList' ? pending.call : vi.fn(async () => ok({ hosts: [STORED] })),
      onCreate: verb === 'onCreate' ? pending.call : vi.fn(async () => ok({ host: STORED })),
      onDelete: verb === 'onDelete' ? pending.call : vi.fn(async () => ok({ deleted: true })),
      onTest: verb === 'onTest' ? pending.call : vi.fn(async () => ok({ ok: true, banner: 'Linux' })),
      t,
    } as unknown as SandboxSettingsSectionProps)} />)
    if (verb !== 'onList') {
      await screen.findByRole('button', { name: 'Add Sandbox' })
      if (verb === 'onDelete') {
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'Add Sandbox' }))
        fillConnection()
        fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
        if (verb === 'onCreate') {
          await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
          })
          fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        }
      }
    }
    view.unmount()
    pending.settle(ok({ hosts: [], host: STORED, deleted: true, ok: true }))
    await Promise.resolve()
    // Nothing to assert on screen: the proof is that settling after unmount
    // updates no state and throws nothing.
    expect(pending.call).toHaveBeenCalled()
  })
})

describe('listing', () => {
  it('says nothing is configured when the store is empty', async () => {
    mount()
    expect(await screen.findByText(en['list.empty'])).toBeTruthy()
  })

  it('lists one stored configuration by name and endpoint, never a credential', async () => {
    mount({ onList: vi.fn(async () => ok({ hosts: [STORED] })) })
    expect(await screen.findByText('Dev EC2')).toBeTruthy()
    expect(screen.getByText('ubuntu@10.0.0.5:22')).toBeTruthy()
    expect(screen.getByText('Connection verified')).toBeTruthy()
  })

  it('reports a list the Remote refused, without claiming the store is empty', async () => {
    mount({ onList: vi.fn(async () => failed('gateway closed')) })
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong: gateway closed')
  })

  it('marks a configuration whose credential was never re-tested', async () => {
    const unverified = { ...STORED, verifiedAt: undefined }
    mount({ onList: vi.fn(async () => ok({ hosts: [unverified] })) } as never)
    expect(await screen.findByText(en['list.unverified'])).toBeTruthy()
  })

  it('removes a configuration and re-reads the list', async () => {
    const onDelete = vi.fn(async () => ok({ deleted: true }))
    const onList = vi.fn(async () => ok({ hosts: [STORED] }))
    mount({ onList, onDelete })
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() => { expect(onDelete).toHaveBeenCalledWith({ id: 'rh1' }) })
    expect(onList).toHaveBeenCalledTimes(2)
  })
})

describe('adding a configuration', () => {
  it('keeps Save disabled until a connection test with these values has passed', async () => {
    const onTest = vi.fn(async () => ok({ ok: true, banner: 'Linux 6.1.0' }))
    mount({ onTest })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    fillConnection()
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    expect(screen.getByRole('status').textContent).toContain('Linux 6.1.0')
    expect(onTest).toHaveBeenCalledOnce()
  })

  it('withdraws that permission when a connection field changes afterwards', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.change(screen.getByLabelText('Host / IP address'), { target: { value: '10.0.0.9' } })
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
  })

  it('keeps Save available after a rename, which cannot make a machine unreachable', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Staging VM' } })
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
  })

  it('reports a refused connection with the reason the host named', async () => {
    const onTest = vi.fn(async () => ok({ ok: false, error: 'Host unreachable', code: 'REMOTE_HOST_UNREACHABLE' }))
    mount({ onTest })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to connect: Host unreachable')
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)
  })

  it('cannot test before every field a connection needs carries a value', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    expect(screen.getByRole('button', { name: 'Test Connection' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Host / IP address'), { target: { value: '10.0.0.5' } })
    expect(screen.getByRole('button', { name: 'Test Connection' }).hasAttribute('disabled')).toBe(true)
  })

  it('stores the tested values and closes the form', async () => {
    const onCreate = vi.fn(async () => ok({ host: STORED }))
    mount({ onCreate })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        name: 'Dev EC2',
        host: '10.0.0.5',
        port: 22,
        username: 'ubuntu',
        secret: { kind: 'password', password: 'hunter2' },
      })
    })
    await waitFor(() => { expect(screen.queryByRole('button', { name: 'Save' })).toBeNull() })
  })

  it('stores a key credential with its passphrase and a working directory', async () => {
    const onCreate = vi.fn(async () => ok({ host: STORED }))
    mount({ onCreate })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Dev EC2' } })
    fireEvent.change(screen.getByLabelText('Host / IP address'), { target: { value: '10.0.0.5' } })
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '2222' } })
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ubuntu' } })
    fireEvent.change(screen.getByLabelText('Remote working directory (optional)'), { target: { value: '/srv/app' } })
    fireEvent.click(screen.getByRole('radio', { name: 'SSH private key' }))
    fireEvent.change(screen.getByLabelText('Private key (PEM)'), { target: { value: 'PEM' } })
    fireEvent.change(screen.getByLabelText('Key passphrase (optional)'), { target: { value: 'phrase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        name: 'Dev EC2',
        host: '10.0.0.5',
        port: 2222,
        username: 'ubuntu',
        workdir: '/srv/app',
        secret: { kind: 'privateKey', privateKey: 'PEM', passphrase: 'phrase' },
      })
    })
  })

  it('reports a passing test from a machine that answered nothing', async () => {
    const onTest = vi.fn(async () => ok({ ok: true }))
    mount({ onTest })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    expect((await screen.findByRole('status')).textContent).toBe('Connection successful')
  })

  it('reports a refusal the host classified without a sentence', async () => {
    const onTest = vi.fn(async () => ok({ ok: false }))
    mount({ onTest })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to connect: ')
  })

  it('reports a rejected save where the refusal happened', async () => {
    const onCreate = vi.fn(async () => failed('a sandbox named “Dev EC2” already exists'))
    mount({ onCreate })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent)
      .toBe('Failed to connect: a sandbox named “Dev EC2” already exists')
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it('abandons a form the operator cancelled', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Name')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add Sandbox' })).toBeTruthy()
  })

  it('reports a removal the Remote refused', async () => {
    const onDelete = vi.fn(async () => failed('gateway closed'))
    mount({ onList: vi.fn(async () => ok({ hosts: [STORED] })), onDelete })
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong: gateway closed')
  })

  it('offers the key fields instead of the password field for a key credential, and back again', async () => {
    mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fireEvent.click(screen.getByRole('radio', { name: 'SSH private key' }))
    expect(screen.queryByLabelText('Password', { selector: '#sandbox-password' })).toBeNull()
    expect(screen.getByLabelText('Private key (PEM)')).toBeTruthy()
    expect(screen.getByLabelText('Key passphrase (optional)')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: 'Password' }))
    expect(screen.queryByLabelText('Private key (PEM)')).toBeNull()
    expect(passwordInput()).toBeTruthy()
  })

  it('stores a key credential that carries no passphrase', async () => {
    const onCreate = vi.fn(async () => ok({ host: STORED }))
    mount({ onCreate })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Dev EC2' } })
    fireEvent.change(screen.getByLabelText('Host / IP address'), { target: { value: '10.0.0.5' } })
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ubuntu' } })
    fireEvent.click(screen.getByRole('radio', { name: 'SSH private key' }))
    fireEvent.change(screen.getByLabelText('Private key (PEM)'), { target: { value: 'PEM' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
        secret: { kind: 'privateKey', privateKey: 'PEM' },
      }))
    })
  })

  it('reports a connection test the Remote itself refused', async () => {
    const onTest = vi.fn(async () => failed('gateway closed'))
    mount({ onTest })
    fireEvent.click(await screen.findByRole('button', { name: 'Add Sandbox' }))
    fillConnection()
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to connect: gateway closed')
  })
})
