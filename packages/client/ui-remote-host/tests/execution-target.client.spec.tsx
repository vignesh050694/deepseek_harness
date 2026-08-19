// @vitest-environment jsdom
/**
 * The execution-target step. It renders only where there is a choice: with no
 * sandbox configured it answers `local` and draws nothing, and with one or more
 * it offers Local Machine as the default beside the configured sandboxes.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RemoteHost } from '@deepseek-ai/dsh-remote-host/client'
import { ExecutionTargetFlow } from '../src/client/ExecutionTargetFlow.tsx'
import type { ExecutionTargetFlowProps } from '../src/client/ExecutionTargetFlow.tsx'
import { en, type RemoteHostKey } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

/** The injected translator, with `{key}` interpolation. */
const t = ((key: RemoteHostKey, values?: Record<string, string>): string =>
  Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])
) as ExecutionTargetFlowProps['t']

const ok = <T,>(value: T) => ({ ok: true as const, value })
const failed = (message: string) =>
  ({ ok: false as const, error: { code: 'REMOTE_ERROR', message, details: {} } })

const host = (id: string, name: string): RemoteHost => ({
  id: id as RemoteHost['id'],
  name,
  host: '10.0.0.5',
  port: 22,
  username: 'ubuntu',
  authKind: 'password',
  createdAt: 0,
  updatedAt: 0,
})

function mount(hosts: readonly RemoteHost[], overrides: Partial<ExecutionTargetFlowProps> = {}) {
  const onChosen = vi.fn()
  const onCancel = vi.fn()
  const props = {
    open: true,
    busy: false,
    onChosen,
    onCancel,
    onList: vi.fn(async () => ok({ hosts })),
    t,
    ...overrides,
  } as unknown as ExecutionTargetFlowProps
  const view = render(<ExecutionTargetFlow {...props} />)
  return { view, onChosen, onCancel, props }
}

describe('an occupant that unmounts mid-read', () => {
  it('drops the answer instead of settling a flow nobody owns', async () => {
    let settle: (value: unknown) => void = () => {}
    const onList = vi.fn(() => new Promise((resolve) => { settle = resolve }))
    const { view, onChosen } = mount([], { onList } as never)
    view.unmount()
    settle(ok({ hosts: [] }))
    await Promise.resolve()
    expect(onChosen).not.toHaveBeenCalled()
  })
})

describe('with nothing configured', () => {
  it('answers local without drawing a dialog', async () => {
    const { onChosen } = mount([])
    await waitFor(() => { expect(onChosen).toHaveBeenCalledWith({ kind: 'local' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('answers local when the list cannot be read at all', async () => {
    const { onChosen } = mount([], { onList: vi.fn(async () => failed('gateway closed')) })
    await waitFor(() => { expect(onChosen).toHaveBeenCalledWith({ kind: 'local' }) })
  })

  it('draws nothing and asks nothing while the owner has not opened it', () => {
    const { onChosen, props } = mount([], { open: false })
    expect(props.onList).not.toHaveBeenCalled()
    expect(onChosen).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('with sandboxes configured', () => {
  it('offers local execution as the default', async () => {
    const { onChosen } = mount([host('rh1', 'Dev EC2')])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Local Machine/ }).checked).toBe(true)
    expect(onChosen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace' }))
    expect(onChosen).toHaveBeenCalledWith({ kind: 'local' })
  })

  it('records the chosen sandbox by id and label', async () => {
    const { onChosen } = mount([host('rh1', 'Dev EC2'), host('rh2', 'Staging VM')])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Remote Sandbox/ }))
    fireEvent.change(screen.getByLabelText('Sandbox'), { target: { value: 'rh2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace' }))
    expect(onChosen).toHaveBeenCalledWith({ kind: 'sandbox', sandboxId: 'rh2', sandboxName: 'Staging VM' })
  })

  it('offers the sandbox list only once remote execution is selected', async () => {
    mount([host('rh1', 'Dev EC2')])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.queryByLabelText('Sandbox')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /Remote Sandbox/ }))
    expect(screen.getByLabelText('Sandbox')).toBeTruthy()
  })

  it('returns to local execution after the sandbox option was selected', async () => {
    const { onChosen } = mount([host('rh1', 'Dev EC2')])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Remote Sandbox/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Local Machine/ }))
    expect(screen.queryByLabelText('Sandbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Create Workspace' }))
    expect(onChosen).toHaveBeenCalledWith({ kind: 'local' })
  })

  it('abandons the add when the operator dismisses the step', async () => {
    const { onCancel, onChosen } = mount([host('rh1', 'Dev EC2')])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onChosen).not.toHaveBeenCalled()
  })
})
