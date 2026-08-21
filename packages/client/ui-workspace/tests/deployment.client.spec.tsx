// @vitest-environment jsdom
/**
 * The Deployment surface: the row menu entry that opens it, and the dialog's
 * two sections. The assembled chain (menu → dialog → the injected Remote hop)
 * stays with the apply spec; these are the dialog's own arms.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { ProjectRowItem } from '../src/client/rows/Rows.tsx'
import type { GroupNode } from '../src/client/tree.ts'
import { DeploymentDialog } from '../src/client/DeploymentDialog.tsx'
import type { DeploymentActions, DeploymentConfigView } from '../src/client/contract/slots.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn) as never

const WORKSPACE = 'ws-1' as WorkspaceId

/** A real-workspace group row, the only kind that carries the actions menu. */
function group(): GroupNode {
  return {
    key: 'ws-1', kind: 'group', label: 'Project', workspaceId: WORKSPACE,
    expanded: true, containsCurrent: false, sessions: [], createdAt: 0,
  } as unknown as GroupNode
}

/** One configuration with everything the dialog can render. */
function config(overrides: Partial<DeploymentConfigView> = {}): DeploymentConfigView {
  return {
    workspaceId: WORKSPACE,
    generatedAt: '2026-08-20T10:00:00.000Z',
    steps: [
      {
        kind: 'install', description: 'Install dependencies',
        command: 'pnpm install', workingDirectory: '.', evidence: 'pnpm-lock.yaml',
      },
      {
        kind: 'start', description: 'Start the application',
        command: 'npm run dev', workingDirectory: 'frontend', evidence: 'frontend/package.json',
      },
    ],
    stepsSource: 'derived',
    stale: false,
    variables: [{ key: 'DATABASE_URL', configured: true, source: 'file', writable: true }],
    preview: '# Requires: $DATABASE_URL\n# Install dependencies\npnpm install',
    ...overrides,
  }
}

/** Render the dialog open on one workspace and let its read settle. */
async function openDialog(value: DeploymentConfigView | Error = config()) {
  const answers: Array<DeploymentConfigView | Error> = []
  const answer = () => {
    const next = answers.shift() ?? value
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }
  const actions: DeploymentActions = {
    read: vi.fn(answer),
    saveSteps: vi.fn(answer),
    resetSteps: vi.fn(answer),
    setVariable: vi.fn(answer),
    deleteVariable: vi.fn(answer),
    importDotenv: vi.fn(() => Promise.resolve({ imported: ['API_TOKEN'], skipped: [], config: config() })),
  }
  render(
    <DeploymentDialog
      target={{ workspaceId: WORKSPACE, title: 'Demo' }}
      actions={actions}
      onClose={() => {}}
      t={t}
    />,
  )
  await waitFor(() => { expect(actions.read).toHaveBeenCalledWith(WORKSPACE) })
  return { actions, answers }
}

describe('the Deployment row action', () => {
  it('offers Deployment beside Info and raises it when chosen', () => {
    const deployment = vi.fn()
    render(
      <ProjectRowItem
        group={group()}
        onToggle={() => {}}
        onCreate={() => {}}
        actions={{ rename: () => {}, delete: () => {}, projectInfo: () => {}, deployment }}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions for Project' }))
    fireEvent.click(screen.getByText(en['menu.deployment']))
    expect(deployment).toHaveBeenCalledTimes(1)
  })

  it('offers no Deployment row when no capability is composed', () => {
    render(
      <ProjectRowItem
        group={group()}
        onToggle={() => {}}
        onCreate={() => {}}
        actions={{ rename: () => {}, delete: () => {} }}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions for Project' }))
    expect(screen.queryByText(en['menu.deployment'])).toBeNull()
  })
})

describe('the Deployment dialog', () => {
  it('names the workspace and shows each step with its directory and evidence', async () => {
    await openDialog()

    expect(screen.getByRole('dialog', { name: /Deployment — Demo/ })).toBeTruthy()
    expect(screen.getByText('pnpm install')).toBeTruthy()
    expect(screen.getByText('npm run dev')).toBeTruthy()
    expect(screen.getByText('frontend')).toBeTruthy()
    expect(screen.getByText('Detected in pnpm-lock.yaml')).toBeTruthy()
    expect(screen.getByText(en['deploy.source.derived'])).toBeTruthy()
  })

  it('reports a refused read instead of an empty configuration', async () => {
    await openDialog(new Error('project-deployment: no workspace'))

    expect(screen.getByRole('alert').textContent).toContain('no workspace')
  })

  it('says so when the manifests now derive different steps', async () => {
    await openDialog(config({ stepsSource: 'user', stale: true }))

    expect(screen.getByText(en['deploy.stale'])).toBeTruthy()
    expect(screen.getByText(en['deploy.source.user'])).toBeTruthy()
  })

  it('edits a step inline and saves the whole list', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.edit'] })[0] as HTMLElement)
    fireEvent.change(screen.getByDisplayValue('pnpm install'), { target: { value: 'pnpm install --frozen-lockfile' } })
    fireEvent.click(screen.getByRole('button', { name: en['deploy.save'] }))

    await waitFor(() => { expect(actions.saveSteps).toHaveBeenCalledTimes(1) })
    expect(vi.mocked(actions.saveSteps).mock.calls[0]?.[1]?.[0]?.command).toBe('pnpm install --frozen-lockfile')
  })

  it('adds a blank step, deletes one, and reorders the list before saving', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.addStep'] }))
    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.moveUp'] })[2] as HTMLElement)
    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.delete'] })[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: en['deploy.save'] }))

    await waitFor(() => { expect(actions.saveSteps).toHaveBeenCalledTimes(1) })
    expect(vi.mocked(actions.saveSteps).mock.calls[0]?.[1]?.map(step => step.command))
      .toEqual(['', 'npm run dev'])
  })

  it('leaves Save inert until an edit makes the list differ from the stored one', async () => {
    await openDialog()

    expect(screen.getByRole('button', { name: en['deploy.save'] }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.delete'] })[0] as HTMLElement)
    expect(screen.getByRole('button', { name: en['deploy.save'] }).hasAttribute('disabled')).toBe(false)
  })

  it('resets to the detected steps only after the confirmation is accepted', async () => {
    const { actions } = await openDialog(config({ stepsSource: 'user' }))

    fireEvent.click(screen.getByRole('button', { name: en['deploy.reset'] }))
    expect(screen.getByText(en['deploy.reset.confirm'])).toBeTruthy()
    expect(actions.resetSteps).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: commonEn['cancel'] }))
    expect(screen.queryByText(en['deploy.reset.confirm'])).toBeNull()
    expect(actions.resetSteps).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.reset'] }))
    fireEvent.click(screen.getByRole('button', { name: en['deploy.reset.accept'] }))
    await waitFor(() => { expect(actions.resetSteps).toHaveBeenCalledWith(WORKSPACE) })
  })

  it('shows the copyable preview with every reference left as written', async () => {
    await openDialog()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.preview'] }))

    expect(screen.getByText(/# Requires: \$DATABASE_URL/)).toBeTruthy()
    expect(screen.getByText(en['deploy.preview.warning'])).toBeTruthy()
  })

  it('shows a stored variable as masked, never as a value', async () => {
    await openDialog()

    expect(screen.getByText('DATABASE_URL')).toBeTruthy()
    expect(screen.getByText('••••••••')).toBeTruthy()
    expect(screen.getByText('from file')).toBeTruthy()
  })

  it('sends a typed name and value, then clears the form', async () => {
    const { actions } = await openDialog()

    fireEvent.change(screen.getByLabelText(en['deploy.field.key']), { target: { value: 'API_TOKEN' } })
    fireEvent.change(screen.getByLabelText(en['deploy.field.value']), { target: { value: 'abc123' } })
    fireEvent.click(screen.getByRole('button', { name: en['deploy.addVariable'] }))

    await waitFor(() => { expect(actions.setVariable).toHaveBeenCalledWith(WORKSPACE, 'API_TOKEN', 'abc123') })
    expect(screen.getByLabelText(en['deploy.field.key']).getAttribute('value')).toBe('')
  })

  it('confirms in the row before deleting a variable, then sends the deletion', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.variable.delete'] }))
    expect(screen.getByText('Delete DATABASE_URL and the value stored for it?')).toBeTruthy()
    expect(actions.deleteVariable).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.variable.deleteAccept'] }))

    await waitFor(() => { expect(actions.deleteVariable).toHaveBeenCalledWith(WORKSPACE, 'DATABASE_URL') })
  })

  it('imports a chosen .env file and reports what it stored', async () => {
    const { actions } = await openDialog()
    const file = new File(['API_TOKEN=abc123\n'], '.env', { type: 'text/plain' })

    fireEvent.change(screen.getByLabelText(en['deploy.uploadEnv'], { selector: 'input' }), {
      target: { files: [file] },
    })

    await waitFor(() => { expect(actions.importDotenv).toHaveBeenCalledWith(WORKSPACE, 'API_TOKEN=abc123\n', false) })
    await waitFor(() => { expect(screen.getByText(/Stored API_TOKEN/)).toBeTruthy() })
  })

  it('moves a step down as well as up', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.moveDown'] })[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: en['deploy.save'] }))

    await waitFor(() => { expect(actions.saveSteps).toHaveBeenCalledTimes(1) })
    expect(vi.mocked(actions.saveSteps).mock.calls[0]?.[1]?.map(step => step.command))
      .toEqual(['npm run dev', 'pnpm install'])
  })

  it('copies the preview block and says so, and stays quiet when the browser refuses', async () => {
    const write = vi.fn(() => Promise.resolve(true))
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    await openDialog()
    fireEvent.click(screen.getByRole('button', { name: en['deploy.preview'] }))

    fireEvent.click(screen.getByRole('button', { name: en['deploy.copy'] }))

    await waitFor(() => { expect(screen.getByText(en['deploy.copied'])).toBeTruthy() })
    expect(write).toHaveBeenCalledWith(config().preview)
    vi.unstubAllGlobals()
  })

  it('leaves the preview alone when the clipboard refuses or declines', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } })
    await openDialog()
    fireEvent.click(screen.getByRole('button', { name: en['deploy.preview'] }))

    fireEvent.click(screen.getByRole('button', { name: en['deploy.copy'] }))

    await waitFor(() => { expect(screen.getByText(en['deploy.copy'])).toBeTruthy() })
    vi.unstubAllGlobals()
  })

  it('states that a project with no detected step and no variable has none', async () => {
    await openDialog(config({ steps: [], variables: [], preview: '' }))

    expect(screen.getByText(en['deploy.noSteps'])).toBeTruthy()
    expect(screen.getByText(en['deploy.noVariables'])).toBeTruthy()
  })

  it('shows an unstored, read-only variable as unset and supplied elsewhere', async () => {
    await openDialog(config({
      variables: [{ key: 'DATABASE_URL', configured: false, writable: false }],
    }))

    expect(screen.getByText(en['deploy.value.missing'])).toBeTruthy()
    expect(screen.getByText(en['deploy.value.readOnly'])).toBeTruthy()
  })

  it('reports which names an import kept the existing value of', async () => {
    const { actions } = await openDialog()
    vi.mocked(actions.importDotenv).mockResolvedValue({
      imported: ['API_TOKEN'], skipped: ['DATABASE_URL'], config: config(),
    })

    fireEvent.change(screen.getByLabelText(en['deploy.uploadEnv'], { selector: 'input' }), {
      target: { files: [new File(['API_TOKEN=abc123\n'], '.env')] },
    })

    await waitFor(() => { expect(screen.getByText(/Kept the existing value of DATABASE_URL/)).toBeTruthy() })
  })

  it('reports a refused import', async () => {
    const { actions } = await openDialog()
    vi.mocked(actions.importDotenv).mockRejectedValue('line 2: not a KEY=value assignment')

    fireEvent.change(screen.getByLabelText(en['deploy.uploadEnv'], { selector: 'input' }), {
      target: { files: [new File(['rm -rf /\n'], '.env')] },
    })

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('line 2') })
  })

  it('does nothing when the file chooser closes without a file', async () => {
    const { actions } = await openDialog()

    fireEvent.change(screen.getByLabelText(en['deploy.uploadEnv'], { selector: 'input' }), { target: { files: [] } })

    expect(actions.importDotenv).not.toHaveBeenCalled()
  })

  it('shows an unparsable instant as the text the host sent', async () => {
    await openDialog(config({ generatedAt: 'not-an-instant' }))

    expect(screen.getByText(/not-an-instant/)).toBeTruthy()
  })

  it('reads nothing while it is closed', () => {
    const read = vi.fn(() => Promise.resolve(config()))
    render(
      <DeploymentDialog
        target={null}
        actions={{
          read,
          saveSteps: vi.fn(),
          resetSteps: vi.fn(),
          setVariable: vi.fn(),
          deleteVariable: vi.fn(),
          importDotenv: vi.fn(),
        }}
        onClose={() => {}}
        t={t}
      />,
    )

    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('edits a step\u2019s description and working directory as well as its command', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.edit'] })[0] as HTMLElement)
    fireEvent.change(screen.getByDisplayValue('Install dependencies'), { target: { value: 'Install everything' } })
    fireEvent.change(screen.getByDisplayValue('.'), { target: { value: 'services/api' } })
    fireEvent.click(screen.getByRole('button', { name: en['deploy.save'] }))

    await waitFor(() => { expect(actions.saveSteps).toHaveBeenCalledTimes(1) })
    expect(vi.mocked(actions.saveSteps).mock.calls[0]?.[1]?.[0])
      .toMatchObject({ description: 'Install everything', workingDirectory: 'services/api' })
  })

  it('keeps a variable when its deletion is cancelled', async () => {
    const { actions } = await openDialog()

    fireEvent.click(screen.getByRole('button', { name: en['deploy.variable.delete'] }))
    fireEvent.click(screen.getByRole('button', { name: commonEn['cancel'] }))

    expect(actions.deleteVariable).not.toHaveBeenCalled()
    expect(screen.getByText('••••••••')).toBeTruthy()
  })

  it('stops reporting a copy once its confirmation has run its course', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.resolve() } })
    await openDialog()
    // The fake clock starts only once the read has settled: `waitFor` polls on
    // real timers, and a frozen clock would hang it.
    vi.useFakeTimers()
    try {
      fireEvent.click(screen.getByRole('button', { name: en['deploy.preview'] }))
      fireEvent.click(screen.getByRole('button', { name: en['deploy.copy'] }))
      await act(async () => { await Promise.resolve() })
      expect(screen.getByText(en['deploy.copied'])).toBeTruthy()

      act(() => { vi.advanceTimersByTime(2000) })

      expect(screen.getByText(en['deploy.copy'])).toBeTruthy()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('closes an open editor when Edit is chosen again', async () => {
    await openDialog()

    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.edit'] })[0] as HTMLElement)
    expect(screen.getByDisplayValue('pnpm install')).toBeTruthy()

    fireEvent.click(screen.getAllByRole('button', { name: en['deploy.edit'] })[0] as HTMLElement)
    expect(screen.queryByDisplayValue('pnpm install')).toBeNull()
  })

  it('sends the overwrite choice with an import, and opens the chooser from its button', async () => {
    const { actions } = await openDialog()
    const chooser = screen.getByLabelText(en['deploy.uploadEnv'], { selector: 'input' })
    const click = vi.spyOn(chooser, 'click')

    fireEvent.click(screen.getByLabelText(en['deploy.import.overwrite']))
    fireEvent.click(screen.getByRole('button', { name: en['deploy.uploadEnv'] }))
    fireEvent.change(chooser, { target: { files: [new File(['API_TOKEN=abc123\n'], '.env')] } })

    expect(click).toHaveBeenCalled()
    await waitFor(() => {
      expect(actions.importDotenv).toHaveBeenCalledWith(WORKSPACE, 'API_TOKEN=abc123\n', true)
    })
  })

  it('ignores a read superseded by another workspace', async () => {
    let settleFirst: (value: DeploymentConfigView) => void = () => {}
    const first = new Promise<DeploymentConfigView>((resolve) => { settleFirst = resolve })
    const second = config({ steps: [], variables: [], preview: '' })
    const read = vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(second)
    const actions = {
      read,
      saveSteps: vi.fn(),
      resetSteps: vi.fn(),
      setVariable: vi.fn(),
      deleteVariable: vi.fn(),
      importDotenv: vi.fn(),
    } as unknown as DeploymentActions
    const view = render(
      <DeploymentDialog target={{ workspaceId: WORKSPACE, title: 'One' }} actions={actions} onClose={() => {}} t={t} />,
    )

    view.rerender(
      <DeploymentDialog
        target={{ workspaceId: 'ws-2' as WorkspaceId, title: 'Two' }}
        actions={actions}
        onClose={() => {}}
        t={t}
      />,
    )
    await act(async () => { settleFirst(config()) })

    await waitFor(() => { expect(screen.getByText(en['deploy.noSteps'])).toBeTruthy() })
    expect(screen.queryByText('pnpm install')).toBeNull()
  })

  it('ignores a refusal superseded by another workspace', async () => {
    let rejectFirst: (cause: Error) => void = () => {}
    const first = new Promise<DeploymentConfigView>((_resolve, reject) => { rejectFirst = reject })
    const read = vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(config({ steps: [], variables: [], preview: '' }))
    const actions = {
      read,
      saveSteps: vi.fn(),
      resetSteps: vi.fn(),
      setVariable: vi.fn(),
      deleteVariable: vi.fn(),
      importDotenv: vi.fn(),
    } as unknown as DeploymentActions
    const view = render(
      <DeploymentDialog target={{ workspaceId: WORKSPACE, title: 'One' }} actions={actions} onClose={() => {}} t={t} />,
    )

    view.rerender(
      <DeploymentDialog
        target={{ workspaceId: 'ws-2' as WorkspaceId, title: 'Two' }}
        actions={actions}
        onClose={() => {}}
        t={t}
      />,
    )
    await act(async () => { rejectFirst(new Error('gone')) })

    await waitFor(() => { expect(screen.getByText(en['deploy.noSteps'])).toBeTruthy() })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the current configuration when a verb is refused', async () => {
    const { actions, answers } = await openDialog()
    answers.push(new Error('project-deployment: the credential store refused "API_TOKEN"'))

    fireEvent.change(screen.getByLabelText(en['deploy.field.key']), { target: { value: 'API_TOKEN' } })
    fireEvent.click(screen.getByRole('button', { name: en['deploy.addVariable'] }))

    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('refused') })
    expect(actions.setVariable).toHaveBeenCalledTimes(1)
    expect(screen.getByText('DATABASE_URL')).toBeTruthy()
  })
})
