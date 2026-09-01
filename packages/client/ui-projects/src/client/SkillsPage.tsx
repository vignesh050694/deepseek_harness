/**
 * SkillsPage: Manage Skills & Agent tools in Cadence Factory.
 * @module @deepseek-ai/dsh-client-ui-projects/SkillsPage
 */

import { useState } from 'react'
import css from './SkillsPage.module.css'

interface SkillDef {
  id: string
  name: string
  category: string
  description: string
  enabled: boolean
}

const INITIAL_SKILLS: SkillDef[] = [
  {
    id: 'git-branch-manager',
    name: 'Git Branch & Multi-Repo Sync',
    category: 'Version Control',
    description: 'Autonomous branch creation, multi-repo staging, atomic git commits, and fast-forward rebasing.',
    enabled: true,
  },
  {
    id: 'test-runner-diagnostics',
    name: 'Test Runner & Stack Trace Diagnosis',
    category: 'QA & Testing',
    description: 'Runs test suites (vitest, jest, pytest), captures failures, and iteratively resolves regressions.',
    enabled: true,
  },
  {
    id: 'code-ast-refactor',
    name: 'AST Codebase Refactoring',
    category: 'Code Quality',
    description: 'Performs multi-file TypeScript/JavaScript refactorings, symbol renaming, and import updates.',
    enabled: true,
  },
  {
    id: 'web-documentation-fetcher',
    name: 'Web & API Documentation Fetcher',
    category: 'Research',
    description: 'Fetches live library documentation, GitHub issue threads, and technical reference manuals.',
    enabled: true,
  },
  {
    id: 'database-migration-helper',
    name: 'PostgreSQL Schema & Migration Helper',
    category: 'Database',
    description: 'Generates database migration scripts, validates constraints, and checks relational schema integrity.',
    enabled: true,
  },
  {
    id: 'docker-container-builder',
    name: 'Container Build & Sandbox Executor',
    category: 'DevOps',
    description: 'Builds containerized artifacts, runs hermetic tests, and inspects container runtime logs.',
    enabled: false,
  },
]

export function SkillsPage() {
  const [skills, setSkills] = useState<SkillDef[]>(INITIAL_SKILLS)

  const toggleSkill = (id: string) => {
    setSkills(prev => prev.map(s => s.id === id ? { ...s, enabled: !s.enabled } : s))
  }

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Manage Skills</h1>
          <p className={css.subtitle}>
            Equip autonomous agents with specialized capabilities, MCP tool extensions, and domain workflows.
          </p>
        </header>

        <div className={css.skillsGrid}>
          {skills.map(skill => (
            <div key={skill.id} className={css.skillCard}>
              <div className={css.skillHeader}>
                <h3 className={css.skillName}>{skill.name}</h3>
              </div>

              <p className={css.skillDesc}>{skill.description}</p>

              <div className={css.skillFooter}>
                <span className={css.skillCategory}>{skill.category}</span>
                <button
                  type="button"
                  style={{
                    background: skill.enabled ? 'rgba(52, 211, 153, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                    border: `1px solid ${skill.enabled ? '#34d399' : 'rgba(255, 255, 255, 0.1)'}`,
                    color: skill.enabled ? '#34d399' : '#8c8d94',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                  onClick={() => { toggleSkill(skill.id) }}
                >
                  {skill.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
