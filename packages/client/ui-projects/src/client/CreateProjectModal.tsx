/**
 * Modal dialog for creating a new project, managing GitHub authorization (OAuth device flow + PAT),
 * and selecting repositories.
 * @module @deepseek-ai/dsh-client-ui-projects/CreateProjectModal
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconBranchOutline16, IconCheckOutline14, IconCloseOutline16,
  IconLoadingOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { CreateProjectRequest, ProjectRepository } from '@deepseek-ai/dsh-project-management/client'
import type { GithubConnectionStatus, GithubDeviceFlowStart, GithubRepo } from '@deepseek-ai/dsh-github/client'
import type { ProjectsInjected } from './slots.ts'
import type { ProjectsKey } from './locales.ts'
import css from './CreateProjectModal.module.css'

export interface CreateProjectModalProps {
  open: boolean
  onClose: () => void
  onCreate: ProjectsInjected['onCreate']
  onGithubStatus: ProjectsInjected['onGithubStatus']
  onGithubRepos: ProjectsInjected['onGithubRepos']
  onGithubConnectToken?: ProjectsInjected['onGithubConnectToken']
  onGithubStartDeviceFlow?: ProjectsInjected['onGithubStartDeviceFlow']
  onGithubPollDeviceFlow?: ProjectsInjected['onGithubPollDeviceFlow']
  onGithubDisconnect?: ProjectsInjected['onGithubDisconnect']
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

export function CreateProjectModal({
  open,
  onClose,
  onCreate,
  onGithubStatus,
  onGithubRepos,
  onGithubConnectToken,
  onGithubStartDeviceFlow,
  onGithubPollDeviceFlow,
  onGithubDisconnect,
  t,
}: CreateProjectModalProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedRepos, setSelectedRepos] = useState<ProjectRepository[]>([])
  const [availableRepos, setAvailableRepos] = useState<readonly GithubRepo[]>([])
  const [reposLoading, setReposLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  // GitHub Auth State
  const [ghStatus, setGhStatus] = useState<GithubConnectionStatus | null>(null)
  const [deviceFlow, setDeviceFlow] = useState<GithubDeviceFlowStart | null>(null)
  const [copiedCode, setCopiedCode] = useState(false)
  const [authTab, setAuthTab] = useState<'oauth' | 'token'>('oauth')
  const [tokenInput, setTokenInput] = useState('')
  const [savingToken, setSavingToken] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pollingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMounted = useRef(true)

  const clearTimer = () => {
    if (pollingTimerRef.current) {
      clearTimeout(pollingTimerRef.current)
      pollingTimerRef.current = null
    }
  }

  const refreshRepos = useCallback(() => {
    setReposLoading(true)
    void Promise.all([onGithubStatus(), onGithubRepos()]).then(([statusRes, reposRes]) => {
      if (!isMounted.current) return
      setReposLoading(false)
      if (statusRes.ok) {
        setGhStatus(statusRes.value)
      }
      if (reposRes.ok && Array.isArray(reposRes.value.repos)) {
        setAvailableRepos(reposRes.value.repos)
      }
    }).catch(() => {
      if (isMounted.current) setReposLoading(false)
    })
  }, [onGithubStatus, onGithubRepos])

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      clearTimer()
    }
  }, [])

  // Reset form when modal closes/opens
  useEffect(() => {
    if (open) {
      setName('')
      setDescription('')
      setSelectedRepos([])
      setSearchQuery('')
      setTokenInput('')
      setDeviceFlow(null)
      setError(null)
      refreshRepos()
    } else {
      clearTimer()
    }
  }, [open, refreshRepos])

  // Device flow auto-polling
  const startDeviceFlowPolling = useCallback((intervalSeconds: number) => {
    clearTimer()
    const poll = async () => {
      if (!onGithubPollDeviceFlow) return
      try {
        const res = await onGithubPollDeviceFlow()
        if (res.ok) {
          switch (res.value.phase) {
            case 'authorized':
              setDeviceFlow(null)
              refreshRepos()
              return
            case 'pending': {
              const nextInterval = res.value.retryInSeconds ?? intervalSeconds
              pollingTimerRef.current = setTimeout(poll, nextInterval * 1000)
              return
            }
            case 'expired':
              setDeviceFlow(null)
              setError('Authorization code expired. Please start again.')
              return
            case 'error':
              setDeviceFlow(null)
              setError(res.value.error ?? 'Authorization failed')
              return
          }
        }
      } catch {
        // keep polling
      }
      pollingTimerRef.current = setTimeout(poll, intervalSeconds * 1000)
    }

    pollingTimerRef.current = setTimeout(poll, intervalSeconds * 1000)
  }, [onGithubPollDeviceFlow, refreshRepos])

  if (!open) return null

  const handleStartOAuth = async () => {
    if (!onGithubStartDeviceFlow) return
    setError(null)
    setSavingToken(true)
    try {
      const res = await onGithubStartDeviceFlow()
      if (res.ok) {
        setDeviceFlow(res.value)
        startDeviceFlowPolling(res.value.intervalSeconds)
        // Automatically open GitHub device verification page in new tab
        window.open(res.value.verificationUri, '_blank', 'noopener,noreferrer')
      } else {
        // If OAuth app is not configured, fall back to Token mode
        setAuthTab('token')
        setError('OAuth App is not configured. Connect with Personal Access Token below.')
      }
    } catch (err) {
      setAuthTab('token')
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToken(false)
    }
  }

  const handleCopyCode = () => {
    if (!deviceFlow?.userCode) return
    void navigator.clipboard.writeText(deviceFlow.userCode)
    setCopiedCode(true)
    setTimeout(() => { setCopiedCode(false) }, 2000)
  }

  const handleSaveToken = async () => {
    if (!tokenInput.trim() || !onGithubConnectToken) return
    setSavingToken(true)
    setError(null)
    try {
      const res = await onGithubConnectToken(tokenInput.trim())
      if (res.ok) {
        setTokenInput('')
        refreshRepos()
      } else {
        setError(res.error.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToken(false)
    }
  }

  const handleDisconnect = async () => {
    if (!onGithubDisconnect) return
    setSavingToken(true)
    try {
      await onGithubDisconnect()
      setGhStatus(null)
      setAvailableRepos([])
      setSelectedRepos([])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToken(false)
    }
  }

  const toggleRepo = (repo: GithubRepo) => {
    setSelectedRepos((current) => {
      const exists = current.some(r => r.fullName === repo.fullName)
      if (exists) {
        return current.filter(r => r.fullName !== repo.fullName)
      }
      return [...current, {
        fullName: repo.fullName,
        name: repo.name || repo.fullName.split('/')[1] || repo.fullName,
        defaultBranch: repo.defaultBranch || 'main',
      }]
    })
  }

  const handleRemoveSelectedRepo = (fullName: string) => {
    setSelectedRepos(current => current.filter(r => r.fullName !== fullName))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError(t('error.emptyName'))
      return
    }

    setPending(true)
    setError(null)

    try {
      const request: CreateProjectRequest = {
        name: name.trim(),
        ...description.trim() ? { description: description.trim() } : {},
        repositories: selectedRepos.map(r => ({
          fullName: r.fullName,
          name: r.name || r.fullName.split('/')[1] || r.fullName,
          defaultBranch: r.defaultBranch || 'main',
        })),
      }

      const res = await onCreate(request)
      if (res.ok) {
        onClose()
      } else {
        setError(res.error.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPending(false)
    }
  }

  const filteredRepos = availableRepos.filter(repo =>
    repo.fullName.toLowerCase().includes(searchQuery.toLowerCase())
    || (repo.description ?? '').toLowerCase().includes(searchQuery.toLowerCase()),
  )

  const tokenCreationUrl = 'https://github.com/settings/tokens/new?scopes=repo,read:user,user:email&description=DeepSeek+Harness+Cadence+Factory'

  return (
    <div className={css.overlay}>
      <div className={css.mask} onClick={onClose} />
      <div className={css.dialog} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header className={css.header}>
          <div>
            <h2 id="modal-title" className={css.title}>{t('modal.createProjectTitle')}</h2>
            <p className={css.subtitle}>{t('modal.createProjectSubtitle')}</p>
          </div>
          <button
            type="button"
            className={css.closeBtn}
            onClick={onClose}
            aria-label={t('modal.cancel')}
          >
            <IconCloseOutline16 size={16} />
          </button>
        </header>

        <form onSubmit={(e) => { void handleSubmit(e) }} className={css.form}>
          {error && (
            <div className={css.errorBanner} role="alert">
              {error}
            </div>
          )}

          <div className={css.field}>
            <label htmlFor="project-name" className={css.label}>
              {t('modal.projectName')} <span className={css.required}>*</span>
            </label>
            <input
              id="project-name"
              type="text"
              className={css.textInput}
              value={name}
              onChange={(e) => { setName(e.target.value) }}
              placeholder={t('modal.projectNamePlaceholder')}
              autoFocus
              disabled={pending}
            />
          </div>

          <div className={css.field}>
            <label htmlFor="project-desc" className={css.label}>
              {t('modal.projectDesc')}
            </label>
            <textarea
              id="project-desc"
              className={css.textarea}
              value={description}
              onChange={(e) => { setDescription(e.target.value) }}
              placeholder={t('modal.projectDescPlaceholder')}
              rows={2}
              disabled={pending}
            />
          </div>

          {/* GitHub Access & Authorization Card */}
          <div className={css.tokenCard}>
            {ghStatus?.connected ? (
              <div className={css.connectedContainer}>
                <div className={css.connectedHeader}>
                  <div className={css.connectedUserBadge}>
                    <span className={css.connectedDot} />
                    <span className={css.connectedUserText}>
                      Connected as <strong>@{ghStatus.account.login}</strong>
                    </span>
                    <span className={css.tokenScopeBadge}>repo write active</span>
                  </div>
                  <button
                    type="button"
                    className={css.disconnectBtn}
                    onClick={() => { void handleDisconnect() }}
                    disabled={savingToken}
                  >
                    Disconnect
                  </button>
                </div>
                <p className={css.tokenDesc}>
                  Your GitHub account has full write access to automatically push feature branches and create Pull Requests.
                </p>
              </div>
            ) : (
              <div className={css.authFlowContainer}>
                <div className={css.tokenHeader}>
                  <div className={css.tokenTitleGroup}>
                    <span className={css.tokenTitle}>GitHub Authorization</span>
                    <span className={css.tokenScopeBadge}>repo scope</span>
                  </div>
                  <div className={css.authTabs}>
                    <button
                      type="button"
                      className={`${css.authTabBtn} ${authTab === 'oauth' ? css.authTabActive : ''}`}
                      onClick={() => { setAuthTab('oauth') }}
                    >
                      ⚡ 1-Click OAuth
                    </button>
                    <button
                      type="button"
                      className={`${css.authTabBtn} ${authTab === 'token' ? css.authTabActive : ''}`}
                      onClick={() => { setAuthTab('token') }}
                    >
                      Personal Token
                    </button>
                  </div>
                </div>

                {authTab === 'oauth' ? (
                  <div className={css.oauthSection}>
                    {!deviceFlow ? (
                      <div className={css.oauthInitial}>
                        <p className={css.tokenDesc}>
                          Authorize Cadence Factory with your GitHub account in 1 click to create branches and open Pull Requests.
                        </p>
                        <button
                          type="button"
                          className={css.primaryActionBtn}
                          onClick={() => { void handleStartOAuth() }}
                          disabled={savingToken}
                        >
                          {savingToken ? (
                            <>
                              <IconLoadingOutline16 className={css.spinner} size={14} />
                              <span>Starting authorization...</span>
                            </>
                          ) : (
                            <span>⚡ Authorize with GitHub</span>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className={css.deviceFlowBox}>
                        <div className={css.deviceFlowHeader}>
                          <span className={css.deviceFlowPrompt}>Enter this code on GitHub:</span>
                          <div className={css.userCodeBadge}>
                            <code>{deviceFlow.userCode}</code>
                            <button
                              type="button"
                              className={css.copyCodeBtn}
                              onClick={handleCopyCode}
                            >
                              {copiedCode ? '✓ Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>
                        <div className={css.deviceFlowActions}>
                          <a
                            href={deviceFlow.verificationUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={css.verifyLinkBtn}
                          >
                            Open GitHub Verification Page ↗
                          </a>
                          <div className={css.pollingIndicator}>
                            <IconLoadingOutline16 className={css.spinner} size={12} />
                            <span>Waiting for approval…</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className={css.patSection}>
                    <div className={css.patHeader}>
                      <p className={css.tokenDesc}>
                        Supply a Personal Access Token with <code>repo</code> write scope.
                      </p>
                      <a
                        href={tokenCreationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={css.generateTokenLink}
                      >
                        1-Click Generate Token ↗
                      </a>
                    </div>
                    <div className={css.tokenInputRow}>
                      <input
                        type="password"
                        className={css.tokenInput}
                        placeholder="Paste ghp_... or github_pat_..."
                        value={tokenInput}
                        onChange={(e) => { setTokenInput(e.target.value) }}
                        disabled={savingToken}
                      />
                      <button
                        type="button"
                        className={css.primaryActionBtn}
                        onClick={() => { void handleSaveToken() }}
                        disabled={savingToken || !tokenInput.trim()}
                      >
                        {savingToken ? 'Saving...' : 'Connect'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Full Width Repository Selector */}
          <div className={css.field}>
            <div className={css.repoHeaderRow}>
              <label className={css.label}>
                {t('modal.selectRepos')}
              </label>
              {selectedRepos.length > 0 && (
                <span className={css.repoCount}>
                  {t('modal.selectedCount', { count: selectedRepos.length })}
                </span>
              )}
            </div>

            {selectedRepos.length > 0 && (
              <div className={css.selectedChips}>
                {selectedRepos.map(repo => (
                  <span key={repo.fullName} className={css.chip}>
                    <IconBranchOutline16 size={12} className={css.chipIcon} />
                    <span className={css.chipLabel}>{repo.fullName}</span>
                    <span className={css.branchBadge}>{repo.defaultBranch || 'main'}</span>
                    <button
                      type="button"
                      className={css.chipRemove}
                      onClick={() => { handleRemoveSelectedRepo(repo.fullName) }}
                      aria-label={t('modal.removeRepo')}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* FULL WIDTH SEARCH BAR */}
            <div className={css.repoSearchRow}>
              <input
                type="text"
                className={css.repoSearchInput}
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value) }}
                placeholder={t('modal.searchRepos')}
                disabled={pending}
              />
            </div>

            <div className={css.repoList}>
              {reposLoading ? (
                <div className={css.emptyList}>
                  <IconLoadingOutline16 className={css.spinner} size={16} />
                  <span>{t('modal.loadingRepos')}</span>
                </div>
              ) : filteredRepos.length > 0 ? (
                filteredRepos.map((repo) => {
                  const isSelected = selectedRepos.some(r => r.fullName === repo.fullName)
                  const [owner, ...restName] = repo.fullName.split('/')
                  const repoName = restName.join('/') || repo.name || repo.fullName

                  return (
                    <div
                      key={repo.fullName}
                      className={`${css.repoItem} ${isSelected ? css.repoItemSelected : ''}`}
                      onClick={() => { toggleRepo(repo) }}
                    >
                      <div className={css.repoCheckbox}>
                        {isSelected && <IconCheckOutline14 size={12} />}
                      </div>
                      <div className={css.repoInfo}>
                        <div className={css.repoNameRow}>
                          <span className={css.repoOwner}>{owner}/</span>
                          <span className={css.repoName}>{repoName}</span>
                          <span className={css.repoBranchTag}>{repo.defaultBranch || 'main'}</span>
                        </div>
                        {repo.description && (
                          <span className={css.repoDesc}>{repo.description}</span>
                        )}
                      </div>
                    </div>
                  )
                })
              ) : (
                <div className={css.emptyList}>
                  <span>{t('modal.noReposFound')}</span>
                </div>
              )}
            </div>
          </div>

          <footer className={css.footer}>
            <button
              type="button"
              className={css.cancelBtn}
              onClick={onClose}
              disabled={pending}
            >
              {t('modal.cancel')}
            </button>
            <button
              type="submit"
              className={css.submitBtn}
              disabled={pending || !name.trim()}
            >
              {pending ? (
                <>
                  <IconLoadingOutline16 className={css.spinner} size={14} />
                  <span>{t('modal.creating')}</span>
                </>
              ) : (
                <span>{t('modal.create')}</span>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
