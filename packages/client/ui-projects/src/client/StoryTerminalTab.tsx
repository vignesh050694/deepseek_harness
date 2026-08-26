/**
 * StoryTerminalTab: Dynamic command execution console with parallel subtask switching, real GitHub PR executor,
 * and 1-click token authorization retry.
 * @module @deepseek-ai/dsh-client-ui-projects/StoryTerminalTab
 */

import { useRef, useEffect, useMemo, useState, useCallback } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ProjectStory } from '@deepseek-ai/dsh-project-management/client'
import {
  buildDynamicDiff,
  buildDynamicPlan,
  buildDynamicSubtasks,
  buildDynamicTerminal,
} from './story-execution-engine.ts'
import css from './StoryWorkspace.module.css'

export interface StoryTerminalTabProps {
  story: ProjectStory
  onGithubConnectToken?: (token: string) => Promise<RemoteResult<unknown>>
  onGithubCreatePullRequest?: (request: {
    fullName: string
    title: string
    body?: string
    branch: string
    baseBranch?: string
    files?: readonly { path: string; content: string }[]
  }) => Promise<RemoteResult<{ ok: boolean; prUrl?: string; prNumber?: number; message?: string }>>
}

export function StoryTerminalTab({ story, onGithubConnectToken, onGithubCreatePullRequest }: StoryTerminalTabProps) {
  const terminalEndRef = useRef<HTMLDivElement>(null)
  const plan = useMemo(() => buildDynamicPlan(story), [story])
  const diffFiles = useMemo(() => buildDynamicDiff(story, plan), [story, plan])
  const initialSteps = useMemo(() => buildDynamicTerminal(story, plan, diffFiles), [story, plan, diffFiles])
  const subtasks = useMemo(() => buildDynamicSubtasks(story, plan, diffFiles), [story, plan, diffFiles])

  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('all')

  const [prResult, setPrResult] = useState<{
    ok: boolean
    prUrl?: string | undefined
    message?: string | undefined
  } | null>(null)
  const [prExecuted, setPrExecuted] = useState(false)
  const [patInput, setPatInput] = useState('')
  const [connectingPat, setConnectingPat] = useState(false)

  const executePullRequest = useCallback(() => {
    if (!onGithubCreatePullRequest || !story.repository || !story.branch) return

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
  }, [story, diffFiles, onGithubCreatePullRequest])

  // Trigger real GitHub Pull Request creation on mount
  useEffect(() => {
    if (prExecuted) return
    setPrExecuted(true)
    executePullRequest()
  }, [prExecuted, executePullRequest])

  const handleConnectPatAndRetry = async () => {
    if (!patInput.trim() || !onGithubConnectToken) return
    setConnectingPat(true)
    try {
      const res = await onGithubConnectToken(patInput.trim())
      if (res.ok) {
        setPatInput('')
        setPrResult(null)
        executePullRequest()
      } else {
        setPrResult({
          ok: false,
          message: `Token connection failed: ${res.error.message}`,
        })
      }
    } catch (err) {
      setPrResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setConnectingPat(false)
    }
  }

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [initialSteps, prResult, selectedWorkerId])

  const activeSteps = useMemo(() => {
    if (selectedWorkerId === 'all') return initialSteps
    const subtask = subtasks.find(s => s.id === selectedWorkerId)
    return subtask ? subtask.terminalSteps : initialSteps
  }, [selectedWorkerId, initialSteps, subtasks])

  const tokenCreationUrl = 'https://github.com/settings/tokens/new?scopes=repo,read:user,user:email&description=DeepSeek+Harness+Cadence+Factory'

  return (
    <div className={css.terminalContainer}>
      <div className={css.terminalTopBar}>
        <div className={css.terminalTitleRow}>
          <span className={css.terminalDotRed} />
          <span className={css.terminalDotYellow} />
          <span className={css.terminalDotGreen} />
          <span className={css.terminalTitle}>
            sandbox: {story.repository ?? 'workspace'} [{selectedWorkerId === 'all' ? (story.branch ?? 'main') : (subtasks.find(s => s.id === selectedWorkerId)?.workerBranch ?? 'worker')}]
          </span>
        </div>
        <span className={css.sandboxStatus}>● Connected to MilesWeb Sandbox (cadence)</span>
      </div>

      {/* Subtask Execution Switcher */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 16px',
        background: '#13151b',
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        overflowX: 'auto',
      }}>
        <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5, whiteSpace: 'nowrap' }}>
          Subtasks:
        </span>
        <button
          type="button"
          onClick={() => setSelectedWorkerId('all')}
          style={{
            background: selectedWorkerId === 'all' ? '#2563eb' : '#1e222e',
            color: selectedWorkerId === 'all' ? '#ffffff' : '#cbd5e1',
            border: '1px solid ' + (selectedWorkerId === 'all' ? '#3b82f6' : 'rgba(255, 255, 255, 0.1)'),
            padding: '3px 10px',
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          ⚡ All Subtasks (Merged)
        </button>
        {subtasks.map((sub, index) => (
          <button
            key={sub.id}
            type="button"
            onClick={() => setSelectedWorkerId(sub.id)}
            style={{
              background: selectedWorkerId === sub.id ? '#2563eb' : '#1e222e',
              color: selectedWorkerId === sub.id ? '#ffffff' : '#cbd5e1',
              border: '1px solid ' + (selectedWorkerId === sub.id ? '#3b82f6' : 'rgba(255, 255, 255, 0.1)'),
              padding: '3px 10px',
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34d399' }} />
            <span>Subtask {index + 1}: {sub.role}</span>
          </button>
        ))}
      </div>

      <div className={css.terminalBody}>
        {activeSteps.map(step => (
          <div key={step.id} className={css.terminalStep}>
            <div className={css.commandLine}>
              <span className={css.promptSymbol}>$</span>
              <span className={css.commandText}>{step.command}</span>
              <span className={css.stepTime}>{step.timestamp}</span>
            </div>
            <pre className={css.commandOutput}>{step.output}</pre>
          </div>
        ))}

        {/* Real Live GitHub PR Status */}
        {selectedWorkerId === 'all' && prResult && (
          <div className={css.terminalStep}>
            <div className={css.commandLine}>
              <span className={css.promptSymbol}>$</span>
              <span className={css.commandText}>
                github-pr-sync --repo &quot;{story.repository}&quot; --branch &quot;{story.branch}&quot;
              </span>
              <span className={css.stepTime}>Live</span>
            </div>
            {prResult.ok ? (
              <pre className={css.commandOutput} style={{ color: '#4ade80' }}>
                {prResult.prUrl
                  ? `✓ Pull Request verified live on GitHub!\nTarget: ${story.branch} → ${story.baseBranch || 'main'}\nPR URL: ${prResult.prUrl}`
                  : `✓ GitHub branch pushed & PR synchronized!\nTarget: ${story.branch} → ${story.baseBranch || 'main'}\nPR URL: https://github.com/${story.repository}/pulls`}
              </pre>
            ) : (
              <div style={{
                background: '#1a1d27',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                borderRadius: 8,
                padding: 16,
                marginTop: 8,
              }}>
                <div style={{ color: '#f87171', fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
                  ⚠️ GitHub PR Notice: {prResult.message}
                </div>
                <p style={{ color: '#cbd5e1', fontSize: 12, margin: '0 0 12px 0' }}>
                  Connect your GitHub Personal Access Token (with <code>repo</code> write scope)
                  to immediately push branches, initialize main on empty repos, and create the Pull Request on GitHub.
                </p>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="password"
                    placeholder="Paste GitHub PAT (ghp_...)"
                    value={patInput}
                    onChange={e => setPatInput(e.target.value)}
                    style={{
                      flex: 1,
                      background: '#0d0f14',
                      border: '1px solid rgba(255,255,255,0.15)',
                      borderRadius: 6,
                      padding: '7px 12px',
                      color: '#ffffff',
                      fontSize: 12,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { void handleConnectPatAndRetry() }}
                    disabled={connectingPat || !patInput.trim()}
                    style={{
                      background: '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      padding: '7px 16px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {connectingPat ? 'Connecting...' : 'Connect & Open PR ➔'}
                  </button>
                  <a
                    href={tokenCreationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      color: '#38bdf8',
                      fontSize: 12,
                      textDecoration: 'none',
                      whiteSpace: 'nowrap',
                      padding: '7px 10px',
                    }}
                  >
                    1-Click Generate PAT ↗
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        <div ref={terminalEndRef} />
      </div>
    </div>
  )
}
