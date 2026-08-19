/**
 * The one request an analysis makes: what its text carries under a budget,
 * and what survives reading the answer back.
 */
import { describe, expect, it } from 'vitest'
import { ANALYZER_SYSTEM_PROMPT, buildAnalyzerInput, extractJsonObject, parseAnalyzerAnswer } from '../src/render.ts'

/** One answer as the model is asked to write it. */
function answer(entries: unknown[]): string {
  return JSON.stringify({ technologies: entries })
}

describe('the request text', () => {
  it('carries each manifest under its own path heading', () => {
    const input = buildAnalyzerInput({
      workspacePath: '/projects/demo',
      files: [{ path: 'frontend/package.json', content: '{"name":"web"}' }],
      maxInputBytes: 10_000,
    })
    expect(input.text).toContain('Project directory: /projects/demo')
    expect(input.text).toContain('## frontend/package.json')
    expect(input.text).toContain('{"name":"web"}')
    expect(input.paths).toEqual(['frontend/package.json'])
  })

  it('leaves out a manifest that does not fit whole rather than cutting it', () => {
    const input = buildAnalyzerInput({
      workspacePath: '/projects/demo',
      files: [
        { path: 'package.json', content: 'a'.repeat(40) },
        { path: 'backend/pyproject.toml', content: 'b'.repeat(4000) },
      ],
      maxInputBytes: 200,
    })
    expect(input.paths).toEqual(['package.json'])
    expect(input.text).not.toContain('bbbb')
  })

  it('states the closed vocabularies the answer is validated against', () => {
    expect(ANALYZER_SYSTEM_PROMPT).toContain('frontend, backend, database, devtools')
    expect(ANALYZER_SYSTEM_PROMPT).toContain('package-manager')
  })
})

describe('reading the answer back', () => {
  const carried = new Set(['frontend/package.json', 'backend/pyproject.toml'])

  it('keeps an entry whose evidence names a file the request carried', () => {
    const parsed = parseAnalyzerAnswer(answer([{
      id: 'React', name: 'React', category: 'frontend', role: 'ui-library',
      version: '18.2.0', evidence: 'frontend/package.json',
    }]), carried)
    expect(parsed).toEqual([{
      id: 'react', name: 'React', category: 'frontend', role: 'ui-library',
      version: '18.2.0', evidence: 'frontend/package.json',
    }])
  })

  it('discards an entry whose evidence names a file the request never carried', () => {
    const parsed = parseAnalyzerAnswer(answer([{
      id: 'django', name: 'Django', category: 'backend', role: 'framework', evidence: 'invented/manage.py',
    }]), carried)
    expect(parsed).toEqual([])
  })

  it('discards an entry outside the category and role vocabularies', () => {
    const parsed = parseAnalyzerAnswer(answer([
      { id: 'a', name: 'A', category: 'mobile', role: 'framework', evidence: 'frontend/package.json' },
      { id: 'b', name: 'B', category: 'backend', role: 'transpiler', evidence: 'frontend/package.json' },
      { id: 'c', name: 'C', category: 'backend', role: 'runtime', evidence: 'frontend/package.json' },
    ]), carried)
    expect(parsed.map(entry => entry.id)).toEqual(['c'])
  })

  it('reports one technology once, and in display order', () => {
    const parsed = parseAnalyzerAnswer(answer([
      { id: 'vitest', name: 'Vitest', category: 'devtools', role: 'testing', evidence: 'frontend/package.json' },
      { id: 'python', name: 'Python', category: 'backend', role: 'language', evidence: 'backend/pyproject.toml' },
      { id: 'python', name: 'Python 3', category: 'backend', role: 'runtime', evidence: 'backend/pyproject.toml' },
    ]), carried)
    expect(parsed.map(entry => entry.id)).toEqual(['python', 'vitest'])
    expect(parsed[0]?.name).toBe('Python')
  })

  it('omits a version the answer did not state', () => {
    const parsed = parseAnalyzerAnswer(answer([{
      id: 'fastapi', name: 'FastAPI', category: 'backend', role: 'server-framework',
      evidence: 'backend/pyproject.toml',
    }]), carried)
    expect(parsed[0] && 'version' in parsed[0]).toBe(false)
  })

  it('recovers an answer the model wrapped in a fence or a sentence', () => {
    const wrapped = `Here is the stack:\n\`\`\`json\n${answer([{
      id: 'react', name: 'React', category: 'frontend', role: 'ui-library', evidence: 'frontend/package.json',
    }])}\n\`\`\`\n`
    expect(parseAnalyzerAnswer(wrapped, carried).map(entry => entry.id)).toEqual(['react'])
    expect(extractJsonObject('no object here')).toBeUndefined()
  })

  it('refuses an answer that is not the asked-for JSON', () => {
    expect(() => parseAnalyzerAnswer('nothing here', carried)).toThrow(/no JSON object/)
    expect(() => parseAnalyzerAnswer('{"technologies": [}', carried)).toThrow(/not valid JSON/)
    expect(() => parseAnalyzerAnswer('{"stack": []}', carried)).toThrow(/does not match/)
  })
})
