/**
 * StoryDiffTab: Dynamic git diff viewer showing exact code synthesis and subagent attributions.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryDiffTab
 */

import { useMemo, useState } from 'react'
import clsx from 'clsx'
import type { Project, ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import { buildDynamicDiff, buildDynamicPlan } from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

interface StoryDiffTabProps {
  project: Project
  story: ProjectStory
}

export function StoryDiffTab({ project, story }: StoryDiffTabProps) {
  const repoName = story.repository ?? project.repositories[0]?.fullName ?? 'workspace'
  const plan = useMemo(() => buildDynamicPlan(story), [story])
  const diffFiles = useMemo(() => buildDynamicDiff(story, plan), [story, plan])

  const [selectedFile, setSelectedFile] = useState<string>(diffFiles[0]?.path ?? '')
  const currentDiff = diffFiles.find(f => f.path === selectedFile) ?? diffFiles[0]

  return (
    <div className={css.diffContainer}>
      <div className={css.diffSidebar}>
        <div className={css.diffSidebarHeader}>
          <span className={css.diffRepoLabel}>{repoName}</span>
          <span className={css.diffFilesCount}>{diffFiles.length} files synthesized</span>
        </div>

        <div className={css.diffFileList}>
          {diffFiles.map((file) => {
            const isSelected = selectedFile === file.path || (!selectedFile && file === diffFiles[0])
            return (
              <button
                key={file.path}
                type="button"
                className={clsx(css.diffFileItem, isSelected && css.diffFileItemActive)}
                onClick={() => { setSelectedFile(file.path) }}
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, padding: '8px 12px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                  <span className={clsx(css.statusBadge, file.status === 'added' ? css.badgeAdded : css.badgeModified)}>
                    {file.status === 'added' ? 'A' : 'M'}
                  </span>
                  <span className={css.diffFilePath} style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.path}
                  </span>
                  <span className={css.diffStats}>
                    {file.additions > 0 && <span className={css.statAdd}>+{file.additions}</span>}
                  </span>
                </div>
                {file.subagentRole && (
                  <span style={{ fontSize: 10, color: '#38bdf8', background: 'rgba(56, 189, 248, 0.12)', padding: '1px 6px', borderRadius: 4, fontWeight: 500 }}>
                    {file.subagentRole}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      <div className={css.diffViewer}>
        {currentDiff ? (
          <>
            <div className={css.diffViewerHeader} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span className={css.diffViewerPath}>{currentDiff.path}</span>
                {currentDiff.subagentRole && (
                  <span style={{ marginLeft: 12, fontSize: 12, color: '#38bdf8', background: 'rgba(56, 189, 248, 0.15)', padding: '2px 8px', borderRadius: 4 }}>
                    Synthesized by: {currentDiff.subagentRole}
                  </span>
                )}
              </div>
              <span className={css.diffSummary}>
                +{currentDiff.additions} / -{currentDiff.deletions} lines
              </span>
            </div>

            <div className={css.diffLinesContainer}>
              {currentDiff.diffLines.map((line, i) => (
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
          </>
        ) : (
          <div className={css.emptyDiff}>Select a file to inspect git diff.</div>
        )}
      </div>
    </div>
  )
}
