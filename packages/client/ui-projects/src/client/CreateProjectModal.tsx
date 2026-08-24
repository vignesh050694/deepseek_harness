/**
 * Modal dialog for creating a new project and selecting one or more repositories.
 * @module @deepseek-ai/dsh-client-ui-projects/CreateProjectModal
 */

import { useEffect, useState } from 'react'
import {
  Button, IconBranchOutline16, IconCheckOutline14, IconCloseOutline16,
  IconLoadingOutline16, IconPlusOutline16, Input,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { CreateProjectRequest, ProjectRepository } from '@deepseek-ai/dsh-project-management/client'
import type { GithubRepo } from '@deepseek-ai/dsh-github/client'
import type { ProjectsInjected } from './slots.ts'
import type { ProjectsKey } from './locales.ts'
import css from './CreateProjectModal.module.css'

export interface CreateProjectModalProps {
  open: boolean
  onClose: () => void
  onCreate: ProjectsInjected['onCreate']
  onGithubStatus: ProjectsInjected['onGithubStatus']
  onGithubRepos: ProjectsInjected['onGithubRepos']
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

export function CreateProjectModal({
  open,
  onClose,
  onCreate,
  onGithubStatus,
  onGithubRepos,
  t,
}: CreateProjectModalProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedRepos, setSelectedRepos] = useState<ProjectRepository[]>([])
  const [availableRepos, setAvailableRepos] = useState<readonly GithubRepo[]>([])
  const [reposLoading, setReposLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [customRepoInput, setCustomRepoInput] = useState('')
  const [showCustomInput, setShowCustomInput] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Load repositories on mount
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setReposLoading(true)
    void Promise.all([onGithubStatus(), onGithubRepos()]).then(([, repos]) => {
      if (cancelled) return
      setReposLoading(false)
      if (repos.ok && Array.isArray(repos.value.repos)) {
        setAvailableRepos(repos.value.repos)
      }
    }).catch(() => {
      if (!cancelled) setReposLoading(false)
    })
    return () => { cancelled = true }
  }, [open, onGithubStatus, onGithubRepos])

  // Reset form when modal closes/opens
  useEffect(() => {
    if (open) {
      setName('')
      setDescription('')
      setSelectedRepos([])
      setSearchQuery('')
      setCustomRepoInput('')
      setShowCustomInput(false)
      setError(null)
    }
  }, [open])

  if (!open) return null

  const toggleRepo = (repo: GithubRepo) => {
    setSelectedRepos((current) => {
      const exists = current.some(r => r.fullName === repo.fullName)
      if (exists) {
        return current.filter(r => r.fullName !== repo.fullName)
      }
      return [...current, {
        fullName: repo.fullName,
        ...repo.name !== undefined ? { name: repo.name } : {},
        ...repo.defaultBranch !== undefined ? { defaultBranch: repo.defaultBranch } : {},
      }]
    })
  }

  const handleAddCustomRepo = () => {
    const trimmed = customRepoInput.trim()
    if (trimmed === '') return
    if (!selectedRepos.some(r => r.fullName === trimmed)) {
      setSelectedRepos(current => [...current, { fullName: trimmed, name: trimmed.split('/').pop() ?? trimmed }])
    }
    setCustomRepoInput('')
    setShowCustomInput(false)
  }

  const removeSelectedRepo = (fullName: string) => {
    setSelectedRepos(current => current.filter(r => r.fullName !== fullName))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    if (trimmedName === '') {
      setError(t('error.emptyName'))
      return
    }

    setPending(true)
    setError(null)

    const request: CreateProjectRequest = {
      name: trimmedName,
      ...description.trim() !== '' ? { description: description.trim() } : {},
      repositories: selectedRepos,
    }

    const res = await onCreate(request)
    setPending(false)

    if (!res.ok) {
      setError(t('error.failed', { message: res.error.message }))
      return
    }

    onClose()
  }

  const filteredRepos = availableRepos.filter(repo =>
    repo.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (repo.description !== undefined && repo.description.toLowerCase().includes(searchQuery.toLowerCase())),
  )

  return (
    <div className={css.overlay} role="presentation">
      <div className={css.mask} onClick={onClose} aria-hidden="true" />
      <div className={css.dialog} role="dialog" aria-modal="true" aria-labelledby="create-project-title">
        <header className={css.header}>
          <div>
            <h2 className={css.title} id="create-project-title">{t('modal.title')}</h2>
            <p className={css.subtitle}>{t('modal.desc')}</p>
          </div>
          <button type="button" className={css.closeBtn} onClick={onClose} aria-label={t('modal.cancel')}>
            <IconCloseOutline16 size={16} />
          </button>
        </header>

        <form className={css.form} onSubmit={(e) => { void handleSubmit(e) }}>
          <div className={css.field}>
            <label className={css.label} htmlFor="proj-name">{t('modal.name')}</label>
            <Input
              id="proj-name"
              type="text"
              placeholder={t('modal.name.placeholder')}
              value={name}
              onChange={(e) => { setName(e.target.value) }}
              autoFocus
              required
            />
          </div>

          <div className={css.field}>
            <label className={css.label} htmlFor="proj-desc">{t('modal.desc.label')}</label>
            <textarea
              id="proj-desc"
              className={css.textarea}
              placeholder={t('modal.desc.placeholder')}
              value={description}
              onChange={(e) => { setDescription(e.target.value) }}
              rows={3}
            />
          </div>

          <div className={css.repoSection}>
            <div className={css.repoHeader}>
              <span className={css.label}>{t('modal.repos.title')}</span>
              {selectedRepos.length > 0 && (
                <span className={css.selectedCount}>
                  {t('modal.repos.selected', { count: selectedRepos.length })}
                </span>
              )}
            </div>

            {/* Selected Chips */}
            {selectedRepos.length > 0 && (
              <div className={css.chipsRow}>
                {selectedRepos.map(repo => (
                  <span key={repo.fullName} className={css.chip}>
                    <IconBranchOutline16 size={12} />
                    <span className={css.chipText}>{repo.fullName}</span>
                    <button
                      type="button"
                      className={css.removeChip}
                      onClick={() => { removeSelectedRepo(repo.fullName) }}
                      title="Remove"
                    >
                      <IconCloseOutline16 size={10} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Search Box */}
            <div className={css.searchRow}>
              <Input
                type="search"
                placeholder={t('modal.repos.search')}
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value) }}
              />
            </div>

            {/* Repos list */}
            <div className={css.reposList}>
              {reposLoading ? (
                <div className={css.loadingNotice}>
                  <IconLoadingOutline16 size={16} className={css.spinner} />
                  <span>{t('modal.repos.loading')}</span>
                </div>
              ) : filteredRepos.length > 0 ? (
                filteredRepos.map((repo) => {
                  const isChecked = selectedRepos.some(r => r.fullName === repo.fullName)
                  return (
                    <label key={repo.fullName} className={css.repoItem}>
                      <input
                        type="checkbox"
                        className={css.checkbox}
                        checked={isChecked}
                        onChange={() => { toggleRepo(repo) }}
                      />
                      <div className={css.repoMeta}>
                        <span className={css.repoName}>{repo.fullName}</span>
                        {repo.description !== undefined && (
                          <span className={css.repoDesc}>{repo.description}</span>
                        )}
                      </div>
                      {isChecked && <IconCheckOutline14 size={14} className={css.checkIcon} />}
                    </label>
                  )
                })
              ) : (
                <div className={css.emptyRepos}>{t('modal.repos.empty')}</div>
              )}
            </div>

            {/* Custom Repo Button / Input */}
            {!showCustomInput ? (
              <button
                type="button"
                className={css.customRepoBtn}
                onClick={() => { setShowCustomInput(true) }}
              >
                <IconPlusOutline16 size={12} />
                <span>{t('modal.repos.custom')}</span>
              </button>
            ) : (
              <div className={css.customInputRow}>
                <Input
                  type="text"
                  placeholder="e.g. organization/repo-name"
                  value={customRepoInput}
                  onChange={(e) => { setCustomRepoInput(e.target.value) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleAddCustomRepo()
                    }
                  }}
                />
                <Button variant="outline" size="sm" onClick={handleAddCustomRepo}>
                  Add
                </Button>
                <Button variant="ghost" size="sm" onClick={() => { setShowCustomInput(false) }}>
                  Cancel
                </Button>
              </div>
            )}
          </div>

          {error !== null && (
            <div className={css.errorBanner} role="alert">{error}</div>
          )}

          <footer className={css.footer}>
            <Button variant="ghost" size="md" onClick={onClose} disabled={pending}>
              {t('modal.cancel')}
            </Button>
            <Button variant="primary" size="md" type="submit" disabled={pending}>
              {pending ? t('modal.creating') : t('modal.submit')}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  )
}
