/**
 * CreateStoryModal component: dialog to create a new development story with
 * multi-repository branch selection and mandatory description.
 * @module @deepseek-ai/dsh-client-ui-projects/CreateStoryModal
 */

import { useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutline16, IconCloseOutline16, IconLoadingOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateStoryRequest, Project, StoryPriority,
} from '@deepseek-ai/dsh-project-management/client'
import type { AddStoryResult } from './slots.ts'
import type { ProjectsKey } from './locales.ts'
import css from './CreateStoryModal.module.css'

export interface CreateStoryModalProps {
  open: boolean
  project: Project
  onClose: () => void
  onCreateStory: (request: CreateStoryRequest) => Promise<AddStoryResult>
  onGithubBranches: (fullName: string) => Promise<RemoteResult<{ branches: readonly string[] }>>
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

export function CreateStoryModal({
  open,
  project,
  onClose,
  onCreateStory,
  onGithubBranches,
  t,
}: CreateStoryModalProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<StoryPriority>('medium')
  const [branchByRepo, setBranchByRepo] = useState<Record<string, string>>({})
  const [repoBranches, setRepoBranches] = useState<Record<string, string[]>>({})
  const [loadingBranches, setLoadingBranches] = useState<Record<string, boolean>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Initialize selected branches to each repository's default branch
  useEffect(() => {
    if (!open) return
    const initial: Record<string, string> = {}
    for (const repo of project.repositories) {
      initial[repo.fullName] = repo.defaultBranch ?? 'main'
    }
    setBranchByRepo(initial)
  }, [open, project.repositories])

  // Fetch branches from GitHub for each repo
  useEffect(() => {
    if (!open) return

    for (const repo of project.repositories) {
      const fullName = repo.fullName
      if (repoBranches[fullName] !== undefined) continue

      setLoadingBranches(prev => ({ ...prev, [fullName]: true }))
      void onGithubBranches(fullName).then((res) => {
        setLoadingBranches(prev => ({ ...prev, [fullName]: false }))
        if (res.ok && Array.isArray(res.value.branches) && res.value.branches.length > 0) {
          setRepoBranches(prev => ({ ...prev, [fullName]: [...res.value.branches] }))
        } else {
          // Fallback to default branch
          setRepoBranches(prev => ({
            ...prev,
            [fullName]: [repo.defaultBranch ?? 'main', 'master', 'dev'].filter(Boolean),
          }))
        }
      }).catch(() => {
        setLoadingBranches(prev => ({ ...prev, [fullName]: false }))
        setRepoBranches(prev => ({
          ...prev,
          [fullName]: [repo.defaultBranch ?? 'main', 'master', 'dev'].filter(Boolean),
        }))
      })
    }
  }, [open, project.repositories, onGithubBranches, repoBranches])

  if (!open) return null

  const handleBranchChange = (repoFullName: string, selectedBranch: string) => {
    setBranchByRepo(prev => ({
      ...prev,
      [repoFullName]: selectedBranch,
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) {
      setError(t('error.emptyName'))
      return
    }
    if (!description.trim()) {
      setError(t('error.emptyDesc'))
      return
    }

    setSubmitting(true)
    setError(null)

    // Format repository and branch representation
    const repoEntries = Object.entries(branchByRepo)
    const primaryRepo = repoEntries[0]?.[0] ?? project.repositories[0]?.fullName
    const primaryBranch = repoEntries[0]?.[1] ?? 'main'

    // If multiple repos, encode all branches into branch spec (e.g. "repo1:main, repo2:dev")
    const branchSpec = repoEntries.length > 1
      ? repoEntries.map(([r, b]) => `${r.split('/')[1] ?? r}@${b}`).join(', ')
      : primaryBranch

    try {
      const res = await onCreateStory({
        projectId: project.id,
        title: title.trim(),
        description: description.trim(),
        priority,
        ...primaryRepo !== undefined ? { repository: primaryRepo } : {},
        branch: branchSpec,
      })

      if (res.ok) {
        setTitle('')
        setDescription('')
        onClose()
      } else {
        setError(res.error.message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit = !submitting && title.trim().length > 0 && description.trim().length > 0

  return (
    <div className={css.backdrop} onClick={onClose}>
      <div className={css.modal} onClick={(e) => { e.stopPropagation() }}>
        <div className={css.header}>
          <div className={css.headerLeft}>
            <h2 className={css.title}>{t('story.create.title')}</h2>
            <p className={css.desc}>{t('story.create.desc')}</p>
          </div>
          <button type="button" className={css.closeBtn} onClick={onClose}>
            <IconCloseOutline16 size={18} />
          </button>
        </div>

        <form className={css.form} onSubmit={(e) => { void handleSubmit(e) }}>
          <div className={css.body}>
            {error && <div className={css.errorText}>{error}</div>}

            <div className={css.formGroup}>
              <label className={css.label}>{t('story.title')}</label>
              <input
                type="text"
                className={css.input}
                placeholder={t('story.title.placeholder')}
                value={title}
                onChange={(e) => { setTitle(e.target.value) }}
                required
                autoFocus
              />
            </div>

            <div className={css.formGroup}>
              <label className={css.label}>{t('story.desc')}</label>
              <textarea
                className={css.textarea}
                placeholder={t('story.desc.placeholder')}
                value={description}
                onChange={(e) => { setDescription(e.target.value) }}
                rows={3}
                required
              />
            </div>

            {project.repositories.length > 0 && (
              <div className={css.formGroup}>
                <label className={css.label}>{t('story.branches.title')}</label>
                <div className={css.repoBranchList}>
                  {project.repositories.map((repo) => {
                    const fullName = repo.fullName
                    const branches = repoBranches[fullName] ?? [repo.defaultBranch ?? 'main']
                    const selectedBranch = branchByRepo[fullName] ?? repo.defaultBranch ?? 'main'
                    const isLoading = loadingBranches[fullName] === true

                    return (
                      <div key={fullName} className={css.repoBranchCard}>
                        <div className={css.repoHeader} title={fullName}>
                          <IconBranchOutline16 size={14} className={css.repoIcon} />
                          <span className={css.repoNameText}>{fullName}</span>
                        </div>
                        <div className={css.branchRow}>
                          <span className={css.branchLabel}>{t('story.branch')}:</span>
                          {isLoading ? (
                            <div className={css.branchLoading}>
                              <IconLoadingOutline16 size={12} />
                              <span>{t('story.branches.loading')}</span>
                            </div>
                          ) : (
                            <select
                              className={css.branchSelect}
                              value={selectedBranch}
                              onChange={(e) => { handleBranchChange(fullName, e.target.value) }}
                            >
                              {branches.map(b => (
                                <option key={b} value={b} title={b}>
                                  {b}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className={css.formGroup}>
              <label className={css.label}>{t('story.priority')}</label>
              <div className={css.priorityGroup}>
                <button
                  type="button"
                  className={clsx(css.priorityBtn, priority === 'high' && css.activeHigh)}
                  onClick={() => { setPriority('high') }}
                >
                  High
                </button>
                <button
                  type="button"
                  className={clsx(css.priorityBtn, priority === 'medium' && css.activeMedium)}
                  onClick={() => { setPriority('medium') }}
                >
                  Medium
                </button>
                <button
                  type="button"
                  className={clsx(css.priorityBtn, priority === 'low' && css.activeLow)}
                  onClick={() => { setPriority('low') }}
                >
                  Low
                </button>
              </div>
            </div>
          </div>

          <div className={css.footer}>
            <button type="button" className={css.cancelBtn} onClick={onClose} disabled={submitting}>
              {t('story.cancel')}
            </button>
            <button type="submit" className={css.submitBtn} disabled={!canSubmit}>
              {submitting ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <IconLoadingOutline16 size={14} />
                  {t('story.creating')}
                </span>
              ) : (
                t('story.submit')
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
