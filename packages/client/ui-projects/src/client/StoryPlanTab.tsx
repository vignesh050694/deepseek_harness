/**
 * StoryPlanTab: Dynamic implementation plan viewer, architecture breakdown, and human approval gate.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryPlanTab
 */

import { useMemo, useState } from 'react'
import type { ProjectStory, StoryStatus } from '@deepseek-ai/dsh-project-management/client'
import { buildDynamicPlan } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

interface StoryPlanTabProps {
  story: ProjectStory
  onApprovePlan: (nextStatus: StoryStatus) => void
}

export function StoryPlanTab({ story, onApprovePlan }: StoryPlanTabProps) {
  const [approved, setApproved] = useState(story.status !== 'backlog' && story.status !== 'planning')
  const plan = useMemo(() => buildDynamicPlan(story), [story])

  const handleApprove = () => {
    setApproved(true)
    onApprovePlan('coding')
  }

  return (
    <div className={css.tabContent}>
      <div className={css.planHeader}>
        <div>
          <h3 className={css.planTitle}>Implementation Plan</h3>
          <p className={css.planSubtitle}>
            Technical design, architectural changes, and planned file modifications for &ldquo;{story.title}&rdquo;.
          </p>
        </div>
        <button
          type="button"
          className={approved ? css.approvedBtn : css.actionBtn}
          onClick={handleApprove}
          disabled={approved}
        >
          {approved ? '✓ Plan Approved' : 'Approve Plan & Start Coding'}
        </button>
      </div>

      <div className={css.planDocument}>
        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>1. Objective & Requirements</h4>
          <p className={css.sectionText}>
            {plan.objective}
          </p>
          <div className={css.metaPillGroup}>
            <span className={css.metaPill}>Language: {plan.language}</span>
            <span className={css.metaPill}>Priority: {story.priority.toUpperCase()}</span>
            <span className={css.metaPill}>Branch: {plan.branchName} → {plan.targetBaseBranch}</span>
            <span className={css.metaPill}>Repository: {story.repository ?? 'Primary Workspace'}</span>
          </div>
        </section>

        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>2. Planned File Modifications & Architecture</h4>
          <p className={css.sectionText} style={{ marginBottom: 12 }}>
            {plan.architectureNotes}
          </p>
          <ul className={css.checklist}>
            {plan.targetFiles.map(file => (
              <li key={file.path} className={css.checkItem}>
                <span className={css.checkBadge}>{file.action}</span>
                <div>
                  <strong>{file.path}</strong>
                  <p className={css.checkDesc}>{file.summary}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={css.planSection}>
          <h4 className={css.sectionHeading}>3. Verification & Acceptance Criteria</h4>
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
