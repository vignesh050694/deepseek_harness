/**
 * ProjectCard component: renders one project entity in the cards grid.
 * @module @deepseek-ai/dsh-client-ui-projects/ProjectCard
 */

import { useState } from 'react'
import {
  IconBranchOutline16, IconFolderOpen16, IconTrashOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { Project } from '@deepseek-ai/dsh-project-management/client'
import type { ProjectsKey } from './locales.ts'
import css from './ProjectCard.module.css'

export interface ProjectCardProps {
  project: Project
  onDelete: (id: string) => Promise<{ ok: true } | { ok: false; error: { code?: string; message: string } }>
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

export function ProjectCard({ project, onDelete, t }: ProjectCardProps) {
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const repoCount = project.repositories.length
  const repoLabel = repoCount === 0
    ? t('card.noRepos')
    : repoCount === 1
      ? t('card.repository')
      : t('card.repositories', { count: repoCount })

  const createdFormatted = new Date(project.createdAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setDeleting(true)
    await onDelete(project.id)
    setDeleting(false)
  }

  return (
    <div className={css.card}>
      <div className={css.topRow}>
        <div className={css.iconWrapper}>
          <IconFolderOpen16 size={20} className={css.projectIcon} />
        </div>
        <div className={css.titleArea}>
          <h3 className={css.name}>{project.name}</h3>
          <span className={css.date}>{t('card.created', { date: createdFormatted })}</span>
        </div>
        <button
          type="button"
          className={confirmDelete ? css.deleteConfirmBtn : css.deleteBtn}
          onClick={() => { void handleDelete() }}
          disabled={deleting}
          title={confirmDelete ? 'Click again to confirm delete' : t('card.delete')}
        >
          <IconTrashOutline16 size={14} />
          {confirmDelete && <span className={css.confirmText}>Confirm?</span>}
        </button>
      </div>

      {project.description !== undefined && (
        <p className={css.description}>{project.description}</p>
      )}

      <div className={css.reposSection}>
        <div className={css.reposHeader}>
          <span className={css.reposLabel}>{repoLabel}</span>
        </div>

        {repoCount > 0 ? (
          <div className={css.repoChips}>
            {project.repositories.map(repo => (
              <span key={repo.fullName} className={css.repoChip} title={repo.fullName}>
                <IconBranchOutline16 size={12} className={css.repoIcon} />
                <span className={css.repoText}>{repo.fullName}</span>
              </span>
            ))}
          </div>
        ) : (
          <span className={css.emptyRepos}>{t('card.noRepos')}</span>
        )}
      </div>
    </div>
  )
}
