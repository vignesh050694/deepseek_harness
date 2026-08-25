/**
 * ModelsPage: Model Catalogue view in Cadence Factory.
 * @module @deepseek-ai/dsh-client-ui-projects/ModelsPage
 */

import { useState } from 'react'
import clsx from 'clsx'
import css from './ModelsPage.module.css'

interface ModelCatalogueEntry {
  id: string
  name: string
  provider: string
  description: string
  contextWindow: string
  inputPrice: string
  outputPrice: string
  reasoning: boolean
}

const MODELS: ModelCatalogueEntry[] = [
  {
    id: 'deepseek-chat',
    name: 'DeepSeek V3',
    provider: 'DeepSeek',
    description: 'High-performance multilingual and coding LLM with exceptional speed and tool calling capability.',
    contextWindow: '64k tokens',
    inputPrice: '$0.14 / 1M',
    outputPrice: '$0.28 / 1M',
    reasoning: false,
  },
  {
    id: 'deepseek-reasoner',
    name: 'DeepSeek R1',
    provider: 'DeepSeek',
    description: 'Advanced reasoning model with deep chain-of-thought verification for complex logic, math, and code architecture.',
    contextWindow: '64k tokens',
    inputPrice: '$0.55 / 1M',
    outputPrice: '$2.19 / 1M',
    reasoning: true,
  },
  {
    id: 'claude-3-5-sonnet-latest',
    name: 'Claude 3.5 Sonnet',
    provider: 'Anthropic',
    description: 'Premier agentic model with benchmark-topping code generation, nuance comprehension, and visual analysis.',
    contextWindow: '200k tokens',
    inputPrice: '$3.00 / 1M',
    outputPrice: '$15.00 / 1M',
    reasoning: false,
  },
  {
    id: 'gpt-4o',
    name: 'GPT-4o',
    provider: 'OpenAI',
    description: 'Omni-modal flagship model with comprehensive function calling and high throughput.',
    contextWindow: '128k tokens',
    inputPrice: '$2.50 / 1M',
    outputPrice: '$10.00 / 1M',
    reasoning: false,
  },
  {
    id: 'claude-3-5-haiku-latest',
    name: 'Claude 3.5 Haiku',
    provider: 'Anthropic',
    description: 'Ultra-fast, cost-effective model ideal for subagent tasks, quick search summarization, and lightweight routines.',
    contextWindow: '200k tokens',
    inputPrice: '$0.80 / 1M',
    outputPrice: '$4.00 / 1M',
    reasoning: false,
  },
  {
    id: 'gemini-1-5-pro',
    name: 'Gemini 1.5 Pro',
    provider: 'Google',
    description: 'Breakthrough 2M token context window model capable of ingesting whole repository architectures.',
    contextWindow: '2,000k tokens',
    inputPrice: '$3.50 / 1M',
    outputPrice: '$10.50 / 1M',
    reasoning: false,
  },
]

export function ModelsPage() {
  const [search, setSearch] = useState('')
  const [provider, setProvider] = useState('all')

  const providers = ['all', 'DeepSeek', 'Anthropic', 'OpenAI', 'Google']

  const filtered = MODELS.filter((m) => {
    if (provider !== 'all' && m.provider.toLowerCase() !== provider.toLowerCase()) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)
  })

  return (
    <div className={css.page}>
      <div className={css.inner}>
        <header className={css.header}>
          <h1 className={css.title}>Model Catalogue</h1>
          <p className={css.subtitle}>
            Browse available AI models across providers, their pricing structures, and reasoning capabilities.
          </p>
        </header>

        <div className={css.searchFilterBar}>
          <input
            type="text"
            className={css.searchInput}
            placeholder="Search models..."
            value={search}
            onChange={(e) => { setSearch(e.target.value) }}
          />
          <div className={css.providersList}>
            {providers.map(p => (
              <button
                key={p}
                type="button"
                className={clsx(css.providerBtn, provider === p && css.active)}
                onClick={() => { setProvider(p) }}
              >
                {p === 'all' ? 'All Providers' : p}
              </button>
            ))}
          </div>
        </div>

        <div className={css.modelGrid}>
          {filtered.map(model => (
            <div key={model.id} className={css.modelCard}>
              <div className={css.modelHeader}>
                <div>
                  <h3 className={css.modelName}>{model.name}</h3>
                  <span className={css.modelId}>{model.id}</span>
                </div>
                <span className={css.providerBadge}>{model.provider}</span>
              </div>

              <p className={css.modelDesc}>{model.description}</p>

              <div className={css.specsGrid}>
                <div className={css.specItem}>
                  <span className={css.specLabel}>Context Window</span>
                  <span className={css.specValue}>{model.contextWindow}</span>
                </div>
                <div className={css.specItem}>
                  <span className={css.specLabel}>Reasoning Mode</span>
                  <span className={css.specValue}>{model.reasoning ? 'Enabled (R1)' : 'Standard'}</span>
                </div>
                <div className={css.specItem}>
                  <span className={css.specLabel}>Prompt Input</span>
                  <span className={css.specValue}>{model.inputPrice}</span>
                </div>
                <div className={css.specItem}>
                  <span className={css.specLabel}>Completion Output</span>
                  <span className={css.specValue}>{model.outputPrice}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
