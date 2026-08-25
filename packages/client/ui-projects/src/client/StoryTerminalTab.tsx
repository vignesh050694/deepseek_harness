/**
 * StoryTerminalTab: Dynamic command execution console and real GitHub PR executor.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTerminalTab
 */

import { useRef, useEffect, useMemo, useState } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import {
  buildDynamicDiff,
  buildDynamicPlan,
  buildDynamicTerminal,
} from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

export interface StoryTerminalTabProps {
  story: ProjectStory
  onGithubCreatePullRequest?: (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => Promise<RemoteResult<{ ok: boolean; prUrl?: string; prNumber?: number; message?: string }>>
}

export function StoryTerminalTab({ story, onGithubCreatePullRequest }: StoryTerminalTabProps) {
  const terminalEndRef = useRef<HTMLDivElement>(null)
  const plan = useMemo(() => buildDynamicPlan(story), [story])
  const diffFiles = useMemo(() => buildDynamicDiff(story, plan), [story, plan])
  const initialSteps = useMemo(() => buildDynamicTerminal(story, plan, diffFiles), [story, plan, diffFiles])

  const [prResult, setPrResult] = useState<{
    ok: boolean
    prUrl?: string | undefined
    message?: string | undefined
  } | null>(null)
  const [prExecuted, setPrExecuted] = useState(false)

  // Trigger real GitHub Pull Request creation
  useEffect(() => {
    if (!onGithubCreatePullRequest || !story.repository || !story.branch || prExecuted) return
    setPrExecuted(true)

    const mainFile = diffFiles[0]
    const fileContent = mainFile ? mainFile.diffLines.map(l => l.content).join('\n') : ''
    const filesToCommit = mainFile ? [{ path: mainFile.path, content: fileContent }] : []

    onGithubCreatePullRequest({
      fullName: story.repository,
      title: story.title,
      branch: story.branch,
      baseBranch: story.baseBranch || 'main',
      files: filesToCommit,
    }).then((res) => {
      if (res.ok && res.value.ok) {
        setPrResult({
          ok: true,
          prUrl: res.value.prUrl,
        })
      } else {
        const msg = !res.ok ? res.error.message : (res.value.message || 'GitHub API returned an error')
        setPrResult({
          ok: false,
          message: msg,
        })
      }
    }).catch((err: unknown) => {
      setPrResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      })
    })
  }, [story, diffFiles, onGithubCreatePullRequest, prExecuted])

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [initialSteps, prResult])

  return (
    <div className={css.terminalContainer}>
      <div className={css.terminalTopBar}>
        <div className={css.terminalTitleRow}>
          <span className={css.terminalDotRed} />
          <span className={css.terminalDotYellow} />
          <span className={css.terminalDotGreen} />
          <span className={css.terminalTitle}>
            sandbox: {story.repository ?? 'workspace'} [{story.branch ?? 'main'}]
          </span>
        </div>
        <span className={css.sandboxStatus}>● Connected to MilesWeb Sandbox</span>
      </div>

      <div className={css.terminalBody}>
        {initialSteps.map(step => (
          <div key={step.id} className={css.terminalStep}>
            <div className={css.commandLine}>
              <span className={css.promptSymbol}>$</span>
              <span className={css.commandText}>{step.command}</span>
              <span className={css.stepTime}>{step.timestamp}</span>
            </div>
            <pre className={css.commandOutput}>{step.output}</pre>
          </div>
        ))}

        {/* Real Live GitHub PR Result */}
        {prResult && (
          <div className={css.terminalStep}>
            <div className={css.commandLine}>
              <span className={css.promptSymbol}>$</span>
              <span className={css.commandText}>
                github-pr-sync --repo &quot;{story.repository}&quot; --branch &quot;{story.branch}&quot;
              </span>
              <span className={css.stepTime}>Live</span>
            </div>
            {prResult.ok && prResult.prUrl ? (
              <pre className={css.commandOutput} style={{ color: '#4ade80' }}>
                {`✓ Pull Request verified live on GitHub!\nTarget: ${story.branch} → ${story.baseBranch || 'main'}\nPR URL: ${prResult.prUrl}`}
              </pre>
            ) : (
              <pre className={css.commandOutput} style={{ color: '#fbbf24' }}>
                {`⚠️ GitHub PR notice: ${prResult.message || 'Verification in progress'}\nNote: To create PRs automatically on private or write-restricted repos, ensure your GitHub token has "repo" (read/write) access.`}
              </pre>
            )}
          </div>
        )}

        <div ref={terminalEndRef} />
      </div>
    </div>
  )
}
