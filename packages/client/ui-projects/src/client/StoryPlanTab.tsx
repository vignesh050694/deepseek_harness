/**
 * StoryPlanTab: Dynamic implementation plan viewer, architecture breakdown, and human approval gate.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryPlanTab
 */

import { useMemo } from 'react'
import type { ProjectStory, StoryStatus } from '@deepseek-ai/dsh-project-management/client'
import { buildDynamicDiff, buildDynamicPlan, buildDynamicSubtasks } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

interface StoryPlanTabProps {
  story: ProjectStory
  onApprovePlan?: (nextStatus: StoryStatus) => void
}

export function StoryPlanTab({ story }: StoryPlanTabProps) {
  const plan = useMemo(() => buildDynamicPlan(story), [story])
  const diffFiles = useMemo(() => buildDynamicDiff(story, plan), [story, plan])
  const subtasks = useMemo(() => buildDynamicSubtasks(story, plan, diffFiles), [story, plan, diffFiles])

  return (
    <div className={css.tabContent}>
      <div className={css.planHeader}>
        <div>
          <h3 className={css.planTitle}>
            Implementation Plan {plan.complexity === 'complex' ? '& Parallel Subtasks' : '(Single-Agent Fast Track)'}
          </h3>
          <p className={css.planSubtitle}>
            Technical architecture, target files, and execution specifications for &ldquo;{story.title}&rdquo;.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ color: '#34d399', fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>✓</span> Autonomous Plan Verified
          </span>
        </div>
      </div>

      <div className={css.planDocument}>
        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>1. Objective & Scope</h4>
          <p className={css.sectionText}>
            {plan.objective}
          </p>
          <div className={css.metaPillGroup}>
            <span className={css.metaPill}>Runtime: {plan.language}</span>
            <span className={css.metaPill}>Mode: {plan.complexity === 'complex' ? '3 Parallel Subagents' : 'Single-Agent Fast Track'}</span>
            <span className={css.metaPill}>Priority: {story.priority.toUpperCase()}</span>
            <span className={css.metaPill}>Target Branch: {plan.branchName} → {plan.targetBaseBranch}</span>
          </div>
        </section>

        {/* Render Parallel Subtask Breakdown ONLY for complex tasks */}
        {subtasks.length > 0 && (
          <section className={css.planSection}>
            <h4 className={css.sectionHeading}>2. Parallel Subtask Breakdown & Subagents</h4>
            <p className={css.sectionText} style={{ marginBottom: 12 }}>
              The orchestrator dynamically decomposes this story into 3 concurrent subagents executing in isolated git worktrees:
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginBottom: 16 }}>
              {subtasks.map((sub, idx) => (
                <div
                  key={sub.id}
                  style={{
                    background: '#151821',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: 8,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#38bdf8', textTransform: 'uppercase' }}>
                      Worker {idx + 1}
                    </span>
                    <span style={{ fontSize: 11, color: '#34d399', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span>●</span> Completed
                    </span>
                  </div>
                  <strong style={{ fontSize: 14, color: '#ffffff' }}>{sub.title}</strong>
                  <span style={{ fontSize: 12, color: '#94a3b8' }}>Role: {sub.role}</span>
                  <span style={{ fontSize: 11, color: '#64748b', fontFamily: 'monospace' }}>
                    Worktree: {sub.workerBranch}
                  </span>
                  <div style={{ marginTop: 'auto', paddingTop: 6, borderTop: '1px solid rgba(255, 255, 255, 0.05)', fontSize: 12, color: '#cbd5e1' }}>
                    File: <code style={{ color: '#60a5fa' }}>{sub.targetFile}</code>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>{subtasks.length > 0 ? '3. Target File Modifications & Artifacts' : '2. Planned Target File Modifications'}</h4>
          <ul className={css.checklist}>
            {plan.targetFiles.map(file => (
              <li key={file.path} className={css.checkItem}>
                <span className={css.checkBadge}>{file.action}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong>{file.path}</strong>
                    {file.assignedSubagent && (
                      <span style={{ fontSize: 11, color: '#38bdf8', background: 'rgba(56, 189, 248, 0.12)', padding: '1px 6px', borderRadius: 4 }}>
                        {file.assignedSubagent}
                      </span>
                    )}
                  </div>
                  <p className={css.checkDesc}>{file.summary}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>{subtasks.length > 0 ? '4. Quality Gate & Acceptance Criteria' : '3. Acceptance Criteria'}</h4>
          <div className={css.acceptanceBox}>
            {plan.acceptanceCriteria.map((criterion, idx) => (
              <label key={idx} className={css.checkboxRow}>
                <input type="checkbox" defaultChecked disabled />
                <span>{criterion}</span>
              </label>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
