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
  onOpen: (id: string) => void
  onDelete: (id: string) => Promise<{ ok: true } | { ok: false; error: { code?: string; message: string } }>
  t: (key: ProjectsKey, params?: Record<string, string | number>) => string
}

export function ProjectCard({ project, onOpen, onDelete, t }: ProjectCardProps) {
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const repoCount = project.repositories.length
  const storyCount = (project.stories ?? []).length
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

  const handleDelete = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setDeleting(true)
    await onDelete(project.id)
    setDeleting(false)
  }

  return (
    <div
      className={css.card}
      role="button"
      tabIndex={0}
      onClick={() => { onOpen(project.id) }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { onOpen(project.id) } }}
    >
      <div className={css.topRow}>
        <div className={css.iconWrapper}>
          <IconFolderOpen16 size={20} className={css.projectIcon} />
        </div>
        <div className={css.titleArea}>
          <h3 className={css.name}>{project.name}</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span className={css.date}>{t('card.created', { date: createdFormatted })}</span>
            {storyCount > 0 && (
              <span
                style={{
                  fontSize: '11px',
                  padding: '1px 6px',
                  borderRadius: '999px',
                  background: 'rgba(57, 100, 254, 0.15)',
                  color: '#5b8aff',
                  fontWeight: 600,
                }}
              >
                {storyCount} {storyCount === 1 ? 'Story' : 'Stories'}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          className={confirmDelete ? css.deleteConfirmBtn : css.deleteBtn}
          onClick={(e) => { void handleDelete(e) }}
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
