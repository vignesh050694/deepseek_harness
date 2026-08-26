/**
 * StorySubtasksTab: Multi-agent subtask workspace with full-width cards and dedicated Subtask Workspaces.
 * @module @deepseek-ai/dsh-client-ui-projects/StorySubtasksTab
 */

import { useState, useMemo } from 'react'
import clsx from 'clsx'
import {
  IconAgentPresetOutline16,
  IconBranchOutline16,
  IconChevronLeftOutline14,
  IconChevronRightOutline14,
  IconSearchOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import {
  buildDynamicDiff,
  buildDynamicPlan,
  buildDynamicSubtasks,
} from './story-execution-engine.ts'
import type { SubtaskExecution } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

export interface StorySubtasksTabProps {
  story: ProjectStory
}

export function StorySubtasksTab({ story }: StorySubtasksTabProps) {
  const plan = useMemo(() => buildDynamicPlan(story), [story])
  const diffFiles = useMemo(() => buildDynamicDiff(story, plan), [story, plan])
  const subtasks = useMemo(() => buildDynamicSubtasks(story, plan, diffFiles), [story, plan, diffFiles])

  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string | null>(null)
  const [subtaskTab, setSubtaskTab] = useState<'plan' | 'terminal' | 'diff'>('terminal')

  const activeIndex = subtasks.findIndex(s => s.id === selectedSubtaskId)
  const activeSubtask = activeIndex >= 0 ? subtasks[activeIndex] : subtasks[0]
  const subtaskNum = (activeIndex >= 0 ? activeIndex : 0) + 1

  if (subtasks.length === 0) {
    return (
      <div className={css.tabContent} style={{ textAlign: 'center', padding: '60px 20px' }}>
        <div style={{ fontSize: 36, marginBottom: 16 }}>⚡</div>
        <h3 style={{ fontSize: 18, color: '#ffffff', marginBottom: 8 }}>Single-Agent Fast-Track Story</h3>
        <p style={{ color: '#94a3b8', maxWidth: 500, margin: '0 auto', fontSize: 14 }}>
          This task is streamlined for direct single-agent execution without requiring subtask splitting.
          You can inspect the full execution in the <strong>Terminal</strong> and <strong>Diff</strong> tabs.
        </p>
      </div>
    )
  }

  // 1. Dedicated Subtask Workspace View (when a subtask card is clicked)
  if (selectedSubtaskId && activeSubtask) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', background: '#0e0f12' }}>
        {/* Subtask Breadcrumb Header */}
        <div style={{
          flex: 'none',
          background: '#141518',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          padding: '12px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className={css.backBtn}
              onClick={() => setSelectedSubtaskId(null)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                padding: '4px 10px',
                borderRadius: 6,
                color: '#cbd5e1',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <IconChevronLeftOutline14 size={14} />
              <span>Back to Subtasks</span>
            </button>
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              color: '#38bdf8',
              background: 'rgba(56, 189, 248, 0.15)',
              padding: '2px 8px',
              borderRadius: 4,
            }}>
              Subtask {subtaskNum}
            </span>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: '#ffffff' }}>
              {activeSubtask.title}
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={css.metaBadge}>
              <IconBranchOutline16 size={12} />
              <span>{activeSubtask.workerBranch}</span>
            </span>
            <span className={css.stagePill} style={{ background: 'rgba(52, 211, 153, 0.15)', color: '#34d399', border: '1px solid rgba(52, 211, 153, 0.3)' }}>
              Completed
            </span>
          </div>
        </div>

        {/* Subtask Inner Tab Bar */}
        <div style={{
          flex: 'none',
          background: '#111317',
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          padding: '0 24px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}>
          <button
            type="button"
            className={clsx(css.tabBtn, subtaskTab === 'plan' && css.tabBtnActive)}
            onClick={() => setSubtaskTab('plan')}
          >
            <IconAgentPresetOutline16 size={14} />
            <span>Subtask {subtaskNum} Plan</span>
          </button>
          <button
            type="button"
            className={clsx(css.tabBtn, subtaskTab === 'terminal' && css.tabBtnActive)}
            onClick={() => setSubtaskTab('terminal')}
          >
            <IconSearchOutline16 size={14} />
            <span>Subtask {subtaskNum} Terminal</span>
          </button>
          <button
            type="button"
            className={clsx(css.tabBtn, subtaskTab === 'diff' && css.tabBtnActive)}
            onClick={() => setSubtaskTab('diff')}
          >
            <IconBranchOutline16 size={14} />
            <span>Subtask {subtaskNum} Diff (+{activeSubtask.diffFile.additions})</span>
          </button>
        </div>

        {/* Subtask Tab Panels */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {/* Subtask Plan Panel */}
          {subtaskTab === 'plan' && (
            <div style={{ padding: 24, maxWidth: 840 }}>
              <div style={{ background: '#161922', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: 10, padding: 20, marginBottom: 16 }}>
                <h4 style={{ margin: '0 0 10px 0', fontSize: 15, color: '#ffffff' }}>Subtask Specification</h4>
                <p style={{ color: '#cbd5e1', fontSize: 13, lineHeight: 1.6, margin: '0 0 12px 0' }}>
                  Executes in an isolated Git worktree branch (<code>{activeSubtask.workerBranch}</code>)
                  to build and verify <code>{activeSubtask.targetFile}</code> independently.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span className={css.metaPill}>Target File: {activeSubtask.targetFile}</span>
                  <span className={css.metaPill}>Branch: {activeSubtask.workerBranch}</span>
                  <span className={css.metaPill}>Status: Verified & Merged</span>
                </div>
              </div>

              <div style={{ background: '#161922', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: 10, padding: 20 }}>
                <h4 style={{ margin: '0 0 12px 0', fontSize: 15, color: '#ffffff' }}>Subtask Acceptance Criteria</h4>
                <ul style={{ margin: 0, paddingLeft: 20, color: '#94a3b8', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <li style={{ color: '#34d399' }}>✓ Synthesize module <code>{activeSubtask.targetFile}</code> matching requirements.</li>
                  <li style={{ color: '#34d399' }}>✓ Validate AST structure inside worktree <code>{activeSubtask.workerBranch}</code>.</li>
                  <li style={{ color: '#34d399' }}>✓ Automated merge into feature branch.</li>
                </ul>
              </div>
            </div>
          )}

          {/* Subtask Terminal Panel */}
          {subtaskTab === 'terminal' && (
            <div className={css.terminalContainer} style={{ height: '100%' }}>
              <div className={css.terminalTopBar}>
                <div className={css.terminalTitleRow}>
                  <span className={css.terminalDotRed} />
                  <span className={css.terminalDotYellow} />
                  <span className={css.terminalDotGreen} />
                  <span className={css.terminalTitle}>
                    sandbox: {activeSubtask.workerBranch} [{activeSubtask.targetFile}]
                  </span>
                </div>
                <span className={css.sandboxStatus}>● Subtask Sandbox Active (cadence)</span>
              </div>
              <div className={css.terminalBody}>
                {activeSubtask.terminalSteps.map(step => (
                  <div key={step.id} className={css.terminalStep}>
                    <div className={css.commandLine}>
                      <span className={css.promptSymbol}>$</span>
                      <span className={css.commandText}>{step.command}</span>
                      <span className={css.stepTime}>{step.timestamp}</span>
                    </div>
                    <pre className={css.commandOutput}>{step.output}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Subtask Diff Panel */}
          {subtaskTab === 'diff' && (
            <div className={css.diffViewer} style={{ height: '100%', overflowY: 'auto' }}>
              <div className={css.diffViewerHeader} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className={css.diffViewerPath}>{activeSubtask.diffFile.path}</span>
                <span className={css.diffSummary}>
                  +{activeSubtask.diffFile.additions} lines
                </span>
              </div>

              <div className={css.diffLinesContainer}>
                {activeSubtask.diffFile.diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={clsx(
                      css.diffLine,
                      line.type === 'add' && css.diffLineAdd,
                      line.type === 'del' && css.diffLineDel,
                    )}
                  >
                    <span className={css.lineNumber}>{line.oldLine ?? ''}</span>
                    <span className={css.lineNumber}>{line.newLine ?? ''}</span>
                    <span className={css.linePrefix}>
                      {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                    </span>
                    <pre className={css.lineContent}>{line.content}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  // 2. Full-Width Cards Subtask List View
  return (
    <div style={{ padding: '24px 32px', maxWidth: 960, margin: '0 auto' }}>
      <div style={{ marginBottom: 20 }}>
        <h3 style={{ margin: '0 0 6px 0', fontSize: 17, fontWeight: 600, color: '#ffffff' }}>
          Subtasks ({subtasks.length})
        </h3>
        <p style={{ margin: 0, fontSize: 13, color: '#94a3b8' }}>
          These live inside this story — open one to see its own status, terminal, diff, and plan.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {subtasks.map((sub: SubtaskExecution, i: number) => (
          <div
            key={sub.id}
            onClick={() => setSelectedSubtaskId(sub.id)}
            style={{
              width: '100%',
              background: 'rgba(21, 23, 32, 0.7)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: 8,
              padding: '14px 20px',
              cursor: 'pointer',
              transition: 'all 120ms ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'rgba(59, 130, 246, 0.5)'
              e.currentTarget.style.background = 'rgba(25, 28, 40, 0.95)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.08)'
              e.currentTarget.style.background = 'rgba(21, 23, 32, 0.7)'
            }}
          >
            {/* Left Side: Number + Title & Target File */}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, minWidth: 0, flex: 1 }}>
              <span style={{
                color: '#60a5fa',
                fontWeight: 700,
                fontSize: 14,
                fontFamily: 'monospace',
                marginTop: 2,
              }}>
                {i + 1}.
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#ffffff', marginBottom: 4 }}>
                  {sub.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: '#94a3b8' }}>
                  <span>Target: <code style={{ color: '#60a5fa' }}>{sub.targetFile}</code></span>
                  <span>Branch: <span style={{ color: '#cbd5e1', fontFamily: 'monospace' }}>{sub.workerBranch}</span></span>
                  <span style={{ color: '#34d399', fontWeight: 500 }}>+{sub.diffFile.additions} lines</span>
                </div>
              </div>
            </div>

            {/* Right Side: Status Badge + Chevron Icon */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 }}>
              <span style={{
                fontSize: 12,
                color: '#34d399',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 500,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34d399' }} />
                Plan approved / Done
              </span>
              <div style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                background: 'rgba(255, 255, 255, 0.05)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#94a3b8',
              }}>
                <IconChevronRightOutline14 size={14} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
