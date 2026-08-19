// @vitest-environment jsdom
/**
 * The Info surface: the row menu entry that opens it, and the dialog's three
 * sections. The assembled chain (menu → dialog → the injected Remote hop)
 * stays with the apply spec; these are the dialog's own arms.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { ProjectRowItem } from '../src/client/rows/Rows.tsx'
import type { GroupNode } from '../src/client/tree.ts'
import { ProjectInfoDialog } from '../src/client/ProjectInfoDialog.tsx'
import type { ProjectAnalysisView, ProjectInfoView } from '../src/client/contract/slots.ts'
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

/** One description with everything the dialog can render. */
function info(overrides: Partial<ProjectInfoView> = {}): ProjectInfoView {
  return {
    path: '/projects/demo',
    title: 'Demo',
    generatedAt: '2026-08-19T10:00:00.000Z',
    executionTarget: { kind: 'local' },
    technologies: [
      { id: 'react', name: 'React', category: 'frontend', role: 'framework', version: '18.2.0', evidence: 'package.json' },
      { id: 'node', name: 'Node.js', category: 'backend', role: 'runtime', evidence: 'package.json' },
      { id: 'pnpm', name: 'pnpm', category: 'devtools', role: 'package-manager', evidence: 'pnpm-lock.yaml' },
    ],
    prerequisites: [{
      id: 'node', name: 'Node.js', constraint: '>=18.0.0', evidence: 'package.json',
      detectedVersion: '22.19.0', status: 'satisfied',
    }],
    setup: {
      source: { kind: 'derived' },
      steps: [
        { id: 'install', title: 'Install dependencies', commands: ['pnpm install'] },
        { id: 'run', title: 'Run the development server', commands: [], note: 'No manifest states one.' },
      ],
      quickStart: '# Install dependencies\npnpm install',
    },
    ...overrides,
  }
}

/** One analysis with everything the dialog can render beside a read. */
function analysis(overrides: Partial<ProjectAnalysisView> = {}): ProjectAnalysisView {
  return {
    technologies: [
      { id: 'fastapi', name: 'FastAPI', category: 'backend', role: 'server-framework', evidence: 'backend/pyproject.toml' },
    ],
    sampledFiles: 4,
    model: 'deepseek/deepseek-v4-flash',
    generatedAt: '2026-08-19T10:05:00.000Z',
    ...overrides,
  }
}

/** Render the dialog open on one workspace and let its read settle. */
async function openDialog(
  value: ProjectInfoView | Error = info(),
  derived: ProjectAnalysisView | Error | Promise<never> = new Error('project-info: no analyzer is registered'),
) {
  const read = vi.fn(async () => {
    if (value instanceof Error) throw value
    return value
  })
  const analyze = vi.fn(async () => {
    if (derived instanceof Promise) return derived
    if (derived instanceof Error) throw derived
    return derived
  })
  render(
    <ProjectInfoDialog
      target={{ workspaceId: WORKSPACE, title: 'Demo' }}
      actions={{ read, analyze }}
      onClose={() => {}}
      t={t}
    />,
  )
  await waitFor(() => { expect(read).toHaveBeenCalledWith(WORKSPACE) })
  return { read, analyze }
}

describe('the Info row action', () => {
  it('offers Info beside Manage Memory and raises it when chosen', () => {
    const projectInfo = vi.fn()
    render(
      <ProjectRowItem
        group={group()}
        onToggle={() => {}}
        onCreate={() => {}}
        actions={{ rename: () => {}, delete: () => {}, manageMemory: () => {}, projectInfo }}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions for Project' }))
    fireEvent.click(screen.getByText(en['menu.projectInfo']))
    expect(projectInfo).toHaveBeenCalledTimes(1)
  })

  it('offers no Info row when no project-info capability is composed', () => {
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
    expect(screen.queryByText(en['menu.projectInfo'])).toBeNull()
  })
})

describe('the Info dialog', () => {
  it('names the workspace it describes', async () => {
    await openDialog()
    expect(screen.getByRole('dialog', { name: /Project Info — Demo/ })).toBeTruthy()
  })

  it('shows each detection with its version and the file that proves it', async () => {
    await openDialog()
    expect(screen.getByText('React')).toBeTruthy()
    expect(screen.getByText('18.2.0')).toBeTruthy()
    expect(screen.getAllByText('Detected in package.json').length).toBeGreaterThan(0)
    expect(screen.getByText('Detected in pnpm-lock.yaml')).toBeTruthy()
  })

  it('says a section has nothing rather than dropping it', async () => {
    await openDialog()
    // Nothing in the fixture is a data store, and a reader has to be able to
    // tell "no database" from "the section did not render".
    expect(screen.getByText('Database')).toBeTruthy()
    expect(screen.getAllByText(en['info.notDetected']).length).toBe(1)
  })

  it('states the environment check against the machine', async () => {
    await openDialog()
    expect(screen.getByText('Node.js 22.19.0 detected')).toBeTruthy()
  })

  it('states a version mismatch with what was expected', async () => {
    await openDialog(info({
      prerequisites: [{
        id: 'node', name: 'Node.js', constraint: '>=18.0.0', evidence: 'package.json',
        detectedVersion: '16.14.0', status: 'mismatch',
      }],
    }))
    expect(screen.getByText('Node.js 16.14.0 detected. Expected >=18.0.0')).toBeTruthy()
  })

  it('states a required tool the machine does not have', async () => {
    await openDialog(info({
      prerequisites: [{ id: 'docker', name: 'Docker', evidence: 'Dockerfile', status: 'missing' }],
    }))
    expect(screen.getByText('Docker not found on this machine. Expected any version')).toBeTruthy()
  })

  it('says which sandbox a workspace runs on rather than probing this machine', async () => {
    await openDialog(info({
      executionTarget: { kind: 'sandbox', sandboxId: 'host-1', sandboxName: 'Dev EC2' },
      prerequisites: [{
        id: 'node', name: 'Node.js', constraint: '>=18.0.0', evidence: 'package.json', status: 'unchecked',
      }],
    }))
    expect(screen.getByText('Running on sandbox: Dev EC2')).toBeTruthy()
    expect(screen.getByText('Node.js >=18.0.0 required. Not checked on this machine')).toBeTruthy()
  })

  it('states where the setup guidance came from', async () => {
    await openDialog()
    expect(screen.getByText(en['info.setup.derived'])).toBeTruthy()
  })

  it('renders an authored setup document and says which file it is', async () => {
    await openDialog(info({
      setup: {
        source: { kind: 'file', path: 'SETUP.md' },
        document: '# Setup\n\nAsk the team first.\n',
        steps: [],
        quickStart: '',
      },
    }))
    expect(screen.getByText('Based on SETUP.md')).toBeTruthy()
    expect(screen.getByText('Ask the team first.')).toBeTruthy()
  })

  it('numbers each derived step and carries its note', async () => {
    await openDialog()
    expect(screen.getByText('Step 1: Install dependencies')).toBeTruthy()
    expect(screen.getByText('Step 2: Run the development server')).toBeTruthy()
    expect(screen.getByText('No manifest states one.')).toBeTruthy()
  })

  it('copies a command block exactly, and says so', async () => {
    const written: string[] = []
    const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { written.push(text) } },
    })
    try {
      await openDialog()
      const copies = screen.getAllByRole('button', { name: en['info.copy'] })
      await act(async () => { fireEvent.click(copies[0] as HTMLElement) })
      expect(written[0]).toBe('# Install dependencies\npnpm install')
      await waitFor(() => { expect(screen.getAllByText(en['info.copied']).length).toBeGreaterThan(0) })
    } finally {
      if (prior === undefined) Reflect.deleteProperty(navigator, 'clipboard')
      else Object.defineProperty(navigator, 'clipboard', prior)
    }
  })

  it('omits the Quick Start block when no step carries a command', async () => {
    await openDialog(info({
      setup: { source: { kind: 'derived' }, steps: [], quickStart: '' },
    }))
    expect(screen.queryByText(en['info.quickStart'])).toBeNull()
  })

  it('surfaces a refused read as the message the host sent', async () => {
    await openDialog(new Error("project-info: no workspace 'ws-1'"))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe("project-info: no workspace 'ws-1'")
    })
  })

  it('renders nothing while closed', () => {
    const read = vi.fn()
    const analyze = vi.fn()
    render(<ProjectInfoDialog target={null} actions={{ read, analyze }} onClose={() => {}} t={t} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(analyze).not.toHaveBeenCalled()
  })
})

describe('the Info dialog with nothing detected at the workspace root', () => {
  it('spends no analysis when the read proved a technology', async () => {
    const { analyze } = await openDialog()
    expect(analyze).not.toHaveBeenCalled()
  })

  it('says the whole workspace is being read while the analysis runs', async () => {
    // A promise that never settles is the running state itself: what the
    // reader sees for as long as the model takes.
    const { analyze } = await openDialog(info({ technologies: [] }), new Promise<never>(() => {}))
    await waitFor(() => { expect(analyze).toHaveBeenCalledWith(WORKSPACE) })
    expect(screen.getByText(en['info.analyzing'])).toBeTruthy()
    expect(screen.queryByText(en['info.noTechnologies'])).toBeNull()
  })

  it('renders the analyzed stack and states which model produced it', async () => {
    await openDialog(info({ technologies: [] }), analysis())
    await waitFor(() => { expect(screen.getByText('FastAPI')).toBeTruthy() })
    expect(screen.getByText('Detected in backend/pyproject.toml')).toBeTruthy()
    expect(screen.getByText(/Identified by deepseek\/deepseek-v4-flash from 4 manifest files/)).toBeTruthy()
    expect(screen.queryByText(en['info.analyzing'])).toBeNull()
  })

  it('says the analysis found nothing either rather than repeating the read', async () => {
    await openDialog(info({ technologies: [] }), analysis({ technologies: [] }))
    await waitFor(() => { expect(screen.getByText(en['info.analyzeEmpty'])).toBeTruthy() })
  })

  it('keeps the read standing and states why the wider search did not happen', async () => {
    await openDialog(info({ technologies: [] }), new Error('project-info: no analyzer is registered'))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent)
        .toBe('The stack could not be identified with the model: project-info: no analyzer is registered')
    })
    // The dialog is still the description it read; only the stack half failed.
    expect(screen.getByText(en['info.noTechnologies'])).toBeTruthy()
    expect(screen.getByText('Step 1: Install dependencies')).toBeTruthy()
  })
})
