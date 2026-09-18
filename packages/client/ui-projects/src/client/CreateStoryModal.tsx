/**
 * CreateStoryModal component: dialog to create a new development story with
 * module grouping, prerequisite/dependency linking, repository selection,
 * dynamic GitHub branch loading, automated feature branch naming, and PR pipeline.
 * @module @deepseek-ai/dsh-client-ui-projects/CreateStoryModal
 */

import { useEffect, useState, useMemo } from 'react'
import clsx from 'clsx'
import {
  IconBranchOutline16, IconCloseOutline16, IconLoadingOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CreateStoryRequest, DependencyType, Project, StoryPriority,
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

  // Module & Dependency states
  const [selectedModuleName, setSelectedModuleName] = useState<string>('')
  const [customModuleName, setCustomModuleName] = useState<string>('')
  const [selectedPrereqStoryId, setSelectedPrereqStoryId] = useState<string>('')
  const [dependencyType, setDependencyType] = useState<DependencyType>('finish_to_start')

  // A run works in every repository the project holds, so the only per-repository
  // choice a story makes is where each one branches off from. Both maps are
  // keyed by `owner/name`.
  const [branchesByRepo, setBranchesByRepo] = useState<Readonly<Record<string, readonly string[]>>>({})
  const [sourceByRepo, setSourceByRepo] = useState<Readonly<Record<string, string>>>({})
  const [branchesLoading, setBranchesLoading] = useState(false)
  const [customBranch, setCustomBranch] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const existingStories = project.stories ?? []
  const existingModules = useMemo(() => {
    const set = new Set<string>()
    for (const s of existingStories) {
      if (s.moduleName) set.add(s.moduleName)
    }
    return Array.from(set)
  }, [existingStories])

  // Seed one source branch per repository when the modal opens.
  useEffect(() => {
    if (!open) return
    setSourceByRepo(Object.fromEntries(
      project.repositories.map(repo => [repo.fullName, repo.defaultBranch || 'main']),
    ))
    setBranchesByRepo({})
    setStoryCode(generateStoryCode())
    setCustomBranch('')
    setTitle('')
    setDescription('')
    setSelectedModuleName('')
    setCustomModuleName('')
    setSelectedPrereqStoryId('')
    // The flow select only exists while a prerequisite is chosen, so a stale
    // type left here would silently apply to the next story that picks one.
    setDependencyType('finish_to_start')
    setError(null)

    for (const repo of project.repositories) {
      loadBranchesForRepo(repo.fullName, repo.defaultBranch || 'main')
    }
  }, [open, project.repositories])

  const loadBranchesForRepo = (repoFullName: string, defaultBranchFallback = 'main') => {
    if (!repoFullName) return
    setBranchesLoading(true)
    onGithubBranches(repoFullName).then((res) => {
      setBranchesLoading(false)
      const branchList = res.ok && Array.isArray(res.value.branches) && res.value.branches.length > 0
        ? res.value.branches as readonly string[]
        : [defaultBranchFallback]
      setBranchesByRepo(current => ({ ...current, [repoFullName]: branchList }))
      // Keep the seeded default when the repository actually offers it; a
      // repository whose default branch is missing from its own list would
      // otherwise leave the select showing a branch nobody can clone.
      setSourceByRepo((current) => {
        const chosen = current[repoFullName]
        if (chosen !== undefined && branchList.includes(chosen)) return current
        return { ...current, [repoFullName]: branchList[0] ?? defaultBranchFallback }
      })
    }).catch(() => {
      setBranchesLoading(false)
      setBranchesByRepo(current => ({ ...current, [repoFullName]: [defaultBranchFallback] }))
    })
  }


  useEffect(() => {
    if (title.trim()) {
      setCustomBranch(generateBranchSlug(storyCode, title))
    }
  }, [title, storyCode])

  if (!open) return null

  const defaultBranchOf = (fullName: string): string =>
    project.repositories.find(r => r.fullName === fullName)?.defaultBranch || 'main'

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
    const finalModule = selectedModuleName === '__custom__'
      ? customModuleName.trim()
      : selectedModuleName.trim()

    try {
      const res = await onCreateStory({
        projectId: project.id,
        title: `[${storyCode}] ${title.trim()}`,
        description: description.trim(),
        priority,
        branch: finalStoryBranch,
        sources: project.repositories.map(repo => ({
          repository: repo.fullName,
          baseBranch: sourceByRepo[repo.fullName] ?? defaultBranchOf(repo.fullName),
        })),
        ...finalModule ? { moduleName: finalModule } : {},
        ...selectedPrereqStoryId ? { dependsOn: [selectedPrereqStoryId], dependencyType } : {},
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

  // A story needs a requirement, and this form can only supply the typed kind:
  // the packet-backed path creates its stories through the import dialog, which
  // supplies the packet instead. The host enforces the same rule for both.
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

          {/* Module & Prerequisite Selection Row */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {/* Module Grouping */}
            <div className={css.formGroup}>
              <label className={css.label}>Story Module</label>
              <select
                className={css.selectInput}
                value={selectedModuleName}
                onChange={(e) => { setSelectedModuleName(e.target.value) }}
              >
                <option value="">📦 General / No Module</option>
                {existingModules.map(m => (
                  <option key={m} value={m}>📦 {m}</option>
                ))}
                <option value="__custom__">➕ Create New Module...</option>
              </select>
              {selectedModuleName === '__custom__' && (
                <input
                  type="text"
                  className={css.input}
                  placeholder="Module Name (e.g. Authentication, Payments)..."
                  value={customModuleName}
                  onChange={(e) => { setCustomModuleName(e.target.value) }}
                  style={{ marginTop: 6 }}
                  autoFocus
                />
              )}
            </div>

            {/* Dependency / Depends On */}
            <div className={css.formGroup}>
              <label className={css.label}>Prerequisite Story</label>
              <select
                className={css.selectInput}
                value={selectedPrereqStoryId}
                onChange={(e) => {
                  const prereqId = e.target.value
                  setSelectedPrereqStoryId(prereqId)
                  if (prereqId) {
                    const prereq = existingStories.find(s => s.id === prereqId)
                    // A prerequisite's branch carries the work this story builds
                    // on, and that branch has the same name in every repository
                    // the run touched — so every repository moves onto it.
                    if (prereq?.branch) {
                      const onto = prereq.branch
                      setSourceByRepo(Object.fromEntries(
                        project.repositories.map(repo => [repo.fullName, onto]),
                      ))
                      setBranchesByRepo(current => Object.fromEntries(
                        project.repositories.map((repo) => {
                          const known = current[repo.fullName] ?? []
                          return [repo.fullName, known.includes(onto) ? known : [onto, ...known]]
                        }),
                      ))
                    }
                  } else {
                    setSourceByRepo(Object.fromEntries(
                      project.repositories.map(repo => [repo.fullName, defaultBranchOf(repo.fullName)]),
                    ))
                  }
                }}
              >
                <option value="">⚡ Independent (Runs in Parallel)</option>
                {existingStories.map(s => (
                  <option key={s.id} value={s.id}>
                    🔗 Link with: {s.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Execution Flow (Full-Width Row if Linked) */}
          {selectedPrereqStoryId && (
            <div className={css.formGroup} style={{
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              borderRadius: 8,
              padding: 12,
              marginTop: -4,
              marginBottom: 12,
            }}>
              <label className={css.label} style={{ marginBottom: 4 }}>Execution Flow with Prerequisite</label>
              <select
                className={css.selectInput}
                value={dependencyType}
                onChange={(e) => { setDependencyType(e.target.value as DependencyType) }}
              >
                <option value="finish_to_start">⏳ Sequential (Blocker) — Wait for prerequisite to complete first</option>
                <option value="start_to_start">⚡ Parallel Start — Start immediately alongside prerequisite</option>
                <option value="finish_to_finish">🏁 Co-Dependent Merge — Build now, but wait to merge together</option>
                <option value="start_to_finish">🔄 Trigger Handoff — Start execution as soon as prerequisite triggers</option>
              </select>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
                {dependencyType === 'finish_to_start' && '• Sequential (Blocker): This story stays in Backlog and automatically starts once the prerequisite is finished & merged.'}
                {dependencyType === 'start_to_start' && '• Parallel Start: This story and the prerequisite start simultaneously and build side-by-side in parallel branches.'}
                {dependencyType === 'finish_to_finish' && '• Co-Dependent Merge: This story builds and tests now, but waits for the prerequisite before final merge & deployment.'}
                {dependencyType === 'start_to_finish' && '• Trigger Handoff: This story begins active execution as soon as the prerequisite gets picked up.'}
              </div>
            </div>
          )}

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
                <span className={css.gitConfigTitle}>{project.repositories.length === 1 ? 'Source Branch' : 'Source Branch per Repository'}</span>
              </div>
              {branchesLoading && (
                <div className={css.loadingIndicator}>
                  <IconLoadingOutline16 size={12} className={css.spinner} />
                  <span>Loading branches…</span>
                </div>
              )}
            </div>

            {/* A run works in every repository the project holds; the only
                choice here is where each one branches off from. Which of them
                the code actually changes is decided while it is written. */}
            {project.repositories.map((repo) => {
              const branches = branchesByRepo[repo.fullName] ?? [defaultBranchOf(repo.fullName)]
              const chosen = sourceByRepo[repo.fullName] ?? defaultBranchOf(repo.fullName)
              return (
                <div className={css.repoBranchRow} key={repo.fullName}>
                  <div className={css.selectGroup}>
                    <label className={css.smallLabel}>Repository</label>
                    <div className={css.repoName}>{repo.fullName}</div>
                  </div>
                  <div className={css.selectGroup}>
                    <label
                      className={css.smallLabel}
                      htmlFor={`source-branch-${repo.fullName}`}
                    >
                      Source Branch (Branch off from)
                    </label>
                    <select
                      id={`source-branch-${repo.fullName}`}
                      className={css.selectInput}
                      value={chosen}
                      onChange={(e) => {
                        const next = e.target.value
                        setSourceByRepo(current => ({ ...current, [repo.fullName]: next }))
                      }}
                    >
                      {branches.map((b) => {
                        const prereq = existingStories.find(story => story.branch === b)
                        return (
                          <option key={b} value={b}>
                            {prereq ? `🌿 Prerequisite: ${b}` : b}
                            {b === defaultBranchOf(repo.fullName) ? ' (default)' : ''}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                </div>
              )
            })}

            {/* Feature Branch Name & PR Target Hint */}
            <div className={css.branchPreviewRow}>
              <div className={css.branchPreviewLabel}>
                <span>New Feature Branch:</span>
                <code>{finalBranchName}</code>
              </div>
              <span className={css.prTargetHint}>
                {project.repositories.length === 1
                  ? <>(PR will target <strong>{sourceByRepo[project.repositories[0]?.fullName ?? ''] ?? 'main'}</strong>)</>
                  : <>(one PR per repository that changes, each targeting its source branch)</>}
              </span>
            </div>
          </div>

          {/* Footer Actions */}
          <div className={css.footer}>
            <button
              type="button"
              className={css.cancelBtn}
              onClick={onClose}
              disabled={submitting}
            >
              {t('modal.cancel')}
            </button>
            <button
              type="submit"
              className={css.submitBtn}
              disabled={!canSubmit}
            >
              {submitting ? (
                <>
                  <IconLoadingOutline16 size={14} className={css.spinner} />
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
