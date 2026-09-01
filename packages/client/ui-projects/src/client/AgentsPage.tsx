/**
 * AgentsPage: Registered Agents and autonomous subagents registry in Cadence Factory.
 * @module @deepseek-ai/dsh-client-ui-projects/AgentsPage
 */

import { useState } from 'react'
import clsx from 'clsx'
import css from './AgentsPage.module.css'

interface AgentDef {
  id: string
  name: string
  role: string
  kind: 'graph' | 'subagent' | 'service'
  model: string
  description: string
  tools: string[]
}

const AGENTS: AgentDef[] = [
  {
    id: 'primary-coding-agent',
    name: 'Primary Coding Agent',
    role: 'Full-Stack Feature Engineering & Debugging',
    kind: 'graph',
    model: 'DeepSeek V3 / DeepSeek R1',
    description: 'Autonomous core developer agent that reads requirements, inspects repositories, plans diffs, executes test suites, and implements features.',
    tools: ['filesystem', 'editor', 'git', 'terminal', 'search', 'task_orchestrator'],
  },
  {
    id: 'codebase-researcher',
    name: 'Codebase Researcher',
    role: 'Deep Pattern Indexing & Architectural Exploration',
    kind: 'subagent',
    model: 'DeepSeek V3 / Claude 3.5 Sonnet',
    description: 'Read-only exploration subagent designed to inspect multi-repo structures, discover API contracts, and trace dependency graphs.',
    tools: ['grep_search', 'find_by_name', 'view_file', 'list_dir'],
  },
  {
    id: 'test-qa-agent',
    name: 'Testing & QA Agent',
    role: 'Automated Test Runner & Regression Suite',
    kind: 'service',
    model: 'DeepSeek V3',
    description: 'Executes vitest, jest, pytest, and unit test suites; diagnoses stack traces and validates acceptance criteria.',
    tools: ['vitest_runner', 'subprocess', 'lint_checker'],
  },
  {
    id: 'deploy-orchestrator',
    name: 'Deployment & Branch Orchestrator',
    role: 'Git Branch Staging & Build Deployment',
    kind: 'service',
    model: 'DeepSeek V3',
    description: 'Manages target branches for multi-repo builds, runs Docker/container builds, and prepares releases.',
    tools: ['git_cli', 'docker', 'branch_sync'],
  },
  {
    id: 'story-planner',
    name: 'Planning & Story Decomposer',
    role: 'Kanban Breakdown & Requirement Specifier',
    kind: 'subagent',
    model: 'DeepSeek R1 Reasoner',
    description: 'Breaks high-level user initiatives into atomic Kanban stories with clear acceptance criteria and technical checkpoints.',
    tools: ['story_spec', 'estimator', 'dependency_resolver'],
  },
]

export function AgentsPage() {
  const [filter, setFilter] = useState<'all' | 'graph' | 'subagent' | 'service'>('all')

  const filtered = filter === 'all' ? AGENTS : AGENTS.filter(a => a.kind === filter)

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Agents Registry</h1>
          <p className={css.subtitle}>
            Configure and inspect autonomous agents, subagents, and graph pipelines for your software factory.
          </p>
        </header>

        <div className={css.filterRow}>
          <button
            type="button"
            className={clsx(css.filterBtn, filter === 'all' && css.active)}
            onClick={() => { setFilter('all') }}
          >
            All ({AGENTS.length})
          </button>
          <button
            type="button"
            className={clsx(css.filterBtn, filter === 'graph' && css.active)}
            onClick={() => { setFilter('graph') }}
          >
            Graph (1)
          </button>
          <button
            type="button"
            className={clsx(css.filterBtn, filter === 'subagent' && css.active)}
            onClick={() => { setFilter('subagent') }}
          >
            Subagents (2)
          </button>
          <button
            type="button"
            className={clsx(css.filterBtn, filter === 'service' && css.active)}
            onClick={() => { setFilter('service') }}
          >
            Services (2)
          </button>
        </div>

        <div className={css.agentGrid}>
          {filtered.map(agent => (
            <div key={agent.id} className={css.agentCard}>
              <div className={css.agentHeader}>
                <div className={css.agentInfo}>
                  <h3 className={css.agentName}>{agent.name}</h3>
                  <span className={css.agentRole}>{agent.role}</span>
                </div>
                <span className={clsx(css.kindBadge, kindBadgeClass(agent.kind))}>
                  {agent.kind}
                </span>
              </div>

              <p className={css.agentDesc}>{agent.description}</p>

              <div className={css.agentMeta}>
                <div className={css.metaRow}>
                  <span className={css.metaLabel}>Model:</span>
                  <span className={css.metaValue}>{agent.model}</span>
                </div>
                <div className={css.metaRow} style={{ alignItems: 'flex-start', flexDirection: 'column', gap: '6px' }}>
                  <span className={css.metaLabel}>Tools & Capabilities:</span>
                  <div className={css.toolTags}>
                    {agent.tools.map(tool => (
                      <span key={tool} className={css.toolTag}>{tool}</span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function kindBadgeClass(kind: string): string {
  if (kind === 'graph') return css.kindGraph ?? ''
  if (kind === 'subagent') return css.kindSubagent ?? ''
  return css.kindService ?? ''
}
