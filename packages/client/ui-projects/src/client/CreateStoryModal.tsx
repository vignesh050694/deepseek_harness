/**
 * CreateStoryModal component: dialog to create a new development story with
 * repository selection, dynamic GitHub branch loading, base/source branch targeting,
 * unique story ID, automated feature branch naming, and default PR target pipeline.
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

function generateStoryCode(): string {
  const num = Math.floor(100 + Math.random() * 900)
  return `ST-${num}`
}

function generateBranchSlug(storyCode: string, title: string): string {
  const slug = title.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'feature'
  return `${storyCode}/${slug}`
}

export function CreateStoryModal({
  open,
  project,
  onClose,
  onCreateStory,
  onGithubBranches,
  t,
}: CreateStoryModalProps) {
  const [storyCode, setStoryCode] = useState(generateStoryCode())
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<StoryPriority>('medium')

  // Repository & Branch states
  const [selectedRepo, setSelectedRepo] = useState<string>('')
  const [availableBranches, setAvailableBranches] = useState<readonly string[]>([])
  const [branchesLoading, setBranchesLoading] = useState(false)
  const [sourceBaseBranch, setSourceBaseBranch] = useState('main')
  const [customBranch, setCustomBranch] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Initialize repo and branches when modal opens
  useEffect(() => {
    if (!open) return
    const initialRepo = project.repositories[0]?.fullName ?? ''
    const initialDefaultBranch = project.repositories[0]?.defaultBranch || 'main'

    setSelectedRepo(initialRepo)
    setSourceBaseBranch(initialDefaultBranch)
    setStoryCode(generateStoryCode())
    setCustomBranch('')
    setTitle('')
    setDescription('')
    setError(null)

    if (initialRepo) {
      loadBranchesForRepo(initialRepo, initialDefaultBranch)
    }
  }, [open, project.repositories])

  const loadBranchesForRepo = (repoFullName: string, defaultBranchFallback = 'main') => {
    if (!repoFullName) return
    setBranchesLoading(true)
    onGithubBranches(repoFullName).then((res) => {
      setBranchesLoading(false)
      if (res.ok && Array.isArray(res.value.branches) && res.value.branches.length > 0) {
        // Real branches dynamically loaded from GitHub
        const branchList = res.value.branches as readonly string[]
        setAvailableBranches(branchList)
        const firstBranch = branchList[0]
        if (typeof firstBranch === 'string' && !branchList.includes(sourceBaseBranch)) {
          setSourceBaseBranch(firstBranch)
        }
      } else {
        // Empty repo or single default branch - only use the real default branch (main)
        setAvailableBranches([defaultBranchFallback])
        setSourceBaseBranch(defaultBranchFallback)
      }
    }).catch(() => {
      setBranchesLoading(false)
      setAvailableBranches([defaultBranchFallback])
      setSourceBaseBranch(defaultBranchFallback)
    })
  }

  const handleRepoChange = (newRepoFullName: string) => {
    setSelectedRepo(newRepoFullName)
    const repoObj = project.repositories.find(r => r.fullName === newRepoFullName)
    const defBranch = repoObj?.defaultBranch || 'main'
    setSourceBaseBranch(defBranch)
    loadBranchesForRepo(newRepoFullName, defBranch)
  }

  useEffect(() => {
    if (title.trim()) {
      setCustomBranch(generateBranchSlug(storyCode, title))
    }
  }, [title, storyCode])

  if (!open) return null

  const selectedRepoObj = project.repositories.find(r => r.fullName === selectedRepo)
  const defaultTargetBranch = selectedRepoObj?.defaultBranch || 'main'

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

    const finalStoryBranch = customBranch.trim() || generateBranchSlug(storyCode, title)

    try {
      const res = await onCreateStory({
        projectId: project.id,
        title: `[${storyCode}] ${title.trim()}`,
        description: description.trim(),
        priority,
        repository: selectedRepo,
        branch: finalStoryBranch,
        baseBranch: sourceBaseBranch,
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
  const finalBranchName = customBranch.trim() || generateBranchSlug(storyCode, title)

  return (
    <div className={css.backdrop} onClick={onClose}>
      <div className={css.dialog} onClick={(e) => { e.stopPropagation() }}>
        {/* Header */}
        <div className={css.header}>
          <div className={css.headerTitleRow}>
            <h2 className={css.title}>{t('story.create.title')}</h2>
            <span className={css.storyIdBadge}>{storyCode}</span>
          </div>
          <p className={css.subtitle}>{t('story.create.desc')}</p>
          <button
            type="button"
            className={css.closeBtn}
            onClick={onClose}
            aria-label="Close"
          >
            <IconCloseOutline16 size={16} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => { void handleSubmit(e) }} className={css.form}>
          {error && (
            <div className={css.errorBanner}>
              {error}
            </div>
          )}

          {/* Title */}
          <div className={css.formGroup}>
            <label className={css.label}>{t('story.create.field.title')}</label>
            <input
              type="text"
              className={css.input}
              placeholder={t('story.title.placeholder')}
              value={title}
              onChange={(e) => { setTitle(e.target.value) }}
              autoFocus
            />
          </div>

          {/* Description */}
          <div className={css.formGroup}>
            <label className={css.label}>{t('story.create.field.desc')}</label>
            <textarea
              className={css.textarea}
              placeholder={t('story.desc.placeholder')}
              value={description}
              onChange={(e) => { setDescription(e.target.value) }}
              rows={3}
            />
          </div>

          {/* Priority */}
          <div className={css.formGroup}>
            <label className={css.label}>{t('story.create.field.priority')}</label>
            <div className={css.priorityGrid}>
              {(['low', 'medium', 'high'] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  className={clsx(
                    css.priorityBtn,
                    priority === p && css.priorityBtnActive,
                    priority === p && css[`priority_${p}`],
                  )}
                  onClick={() => { setPriority(p) }}
                >
                  {t(`priority.${p}`)}
                </button>
              ))}
            </div>
          </div>

          {/* Target Repository & Base Branch Section */}
          <div className={css.gitConfigCard}>
            <div className={css.gitConfigHeader}>
              <div className={css.gitTitleGroup}>
                <IconBranchOutline16 size={15} className={css.gitIcon} />
                <span className={css.gitConfigTitle}>Target Repository &amp; Source Branch</span>
              </div>
              {branchesLoading && (
                <div className={css.loadingIndicator}>
                  <IconLoadingOutline16 size={12} className={css.spinner} />
                  <span>Loading branches…</span>
                </div>
              )}
            </div>

            <div className={css.repoBranchRow}>
              {/* Repository Selector */}
              <div className={css.selectGroup}>
                <label className={css.smallLabel}>Repository</label>
                <select
                  className={css.selectInput}
                  value={selectedRepo}
                  onChange={(e) => { handleRepoChange(e.target.value) }}
                >
                  {project.repositories.map(r => (
                    <option key={r.fullName} value={r.fullName}>
                      {r.fullName}
                    </option>
                  ))}
                </select>
              </div>

              {/* Source Base Branch (Branch to look after code and branch off from) */}
              <div className={css.selectGroup}>
                <label className={css.smallLabel}>Source Branch (Branch off from)</label>
                <select
                  className={css.selectInput}
                  value={sourceBaseBranch}
                  onChange={(e) => { setSourceBaseBranch(e.target.value) }}
                >
                  {availableBranches.map(b => (
                    <option key={b} value={b}>
                      {b} {b === defaultTargetBranch ? '(default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Feature Branch Slug Input */}
            <div className={css.branchFieldGroup}>
              <label className={css.smallLabel}>Story Feature Branch (New branch created)</label>
              <div className={css.branchInputWrapper}>
                <input
                  type="text"
                  className={css.branchInput}
                  value={finalBranchName}
                  onChange={(e) => { setCustomBranch(e.target.value) }}
                  placeholder={`${storyCode}/feature-name`}
                />
              </div>
            </div>

            {/* Visual Pipeline Summary */}
            <div className={css.pipelineSummary}>
              <div className={css.pipelineStep}>
                <span className={css.pipelineLabel}>Branch Off</span>
                <span className={css.pipelineBadge}>{sourceBaseBranch}</span>
              </div>
              <span className={css.pipelineArrow}>➔</span>
              <div className={css.pipelineStep}>
                <span className={css.pipelineLabel}>Story Branch</span>
                <span className={css.pipelineBadgeActive}>{finalBranchName}</span>
              </div>
              <span className={css.pipelineArrow}>➔</span>
              <div className={css.pipelineStep}>
                <span className={css.pipelineLabel}>PR Merge To</span>
                <span className={css.pipelineBadge}>{defaultTargetBranch}</span>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className={css.footer}>
            <button
              type="button"
              className={css.cancelBtn}
              onClick={onClose}
              disabled={submitting}
            >
              {t('story.create.cancel')}
            </button>
            <button
              type="submit"
              className={css.submitBtn}
              disabled={!canSubmit}
            >
              {submitting ? (
                <>
                  <IconLoadingOutline16 className={css.spinner} size={14} />
                  <span>{t('story.create.submitting')}</span>
                </>
              ) : (
                <span>{t('story.create.submit')}</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
