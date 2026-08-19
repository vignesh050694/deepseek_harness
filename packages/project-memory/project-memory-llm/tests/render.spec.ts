import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  EMPTY_DIGEST,
  SUMMARIZER_SYSTEM_PROMPT,
  buildSummarizerInput,
  samplingNote,
  truncateUtf8,
} from '../src/render.ts'

describe('byte budget', () => {
  it('keeps text that already fits', () => {
    expect(truncateUtf8('hello', 5)).toBe('hello')
    expect(truncateUtf8('hello', 50)).toBe('hello')
  })

  it('never cuts a multibyte character in half', () => {
    // Each CJK character is three UTF-8 bytes, so a four-byte budget must
    // yield one character, not one character plus a partial second.
    const cut = truncateUtf8('世界世', 4)
    expect(cut).toBe('世')
    expect(Buffer.byteLength(cut, 'utf8')).toBeLessThanOrEqual(4)
  })
})

describe('summarizer input assembly', () => {
  const files = [
    { path: 'README.md', content: '# Demo project' },
    { path: 'package.json', content: '{"name":"demo"}' },
  ]

  it('carries the workspace, the file count, the commits and each file', () => {
    const input = buildSummarizerInput({
      workspacePath: '/w',
      files,
      totalFiles: 2,
      commits: ['abc123 first', 'def456 second'],
      maxInputBytes: 10_000,
    })

    expect(input.text).toContain('Project directory: /w')
    expect(input.text).toContain('Files found: 2')
    expect(input.text).toContain('- abc123 first')
    expect(input.text).toContain('## README.md')
    expect(input.text).toContain('# Demo project')
    expect(input.text).toContain('{"name":"demo"}')
    expect(input.sampledFiles).toBe(2)
  })

  it('omits the commit section entirely when the workspace has no history', () => {
    const input = buildSummarizerInput({
      workspacePath: '/w', files, totalFiles: 2, commits: [], maxInputBytes: 10_000,
    })
    expect(input.text).not.toContain('Recent commits')
  })

  it('spends the budget in order, truncating the last file that still fits', () => {
    const input = buildSummarizerInput({
      workspacePath: '/w',
      files: [
        { path: 'README.md', content: 'r'.repeat(200) },
        { path: 'trailing.ts', content: 't'.repeat(200) },
      ],
      totalFiles: 2,
      commits: [],
      maxInputBytes: 300,
    })

    // The earlier file survives whole; the later one is carried in part,
    // because a truncated manifest still names what a project depends on.
    expect(input.text).toContain(`## README.md\n\n${'r'.repeat(200)}`)
    expect(input.text).toContain('## trailing.ts')
    expect(input.text).not.toContain('t'.repeat(200))
    expect(input.sampledFiles).toBe(2)
    expect(Buffer.byteLength(input.text, 'utf8')).toBeLessThanOrEqual(300)
  })

  it('stops before a file the budget cannot give any content to', () => {
    const input = buildSummarizerInput({
      workspacePath: '/w',
      files: [
        { path: 'README.md', content: 'r'.repeat(200) },
        { path: 'trailing.ts', content: 't'.repeat(200) },
      ],
      totalFiles: 2,
      commits: [],
      maxInputBytes: 260,
    })

    expect(input.text).toContain('## README.md')
    expect(input.text).not.toContain('trailing.ts')
    expect(input.sampledFiles).toBe(1)
    expect(Buffer.byteLength(input.text, 'utf8')).toBeLessThanOrEqual(260)
  })

  it('carries no file at all when the budget cannot hold one heading', () => {
    const input = buildSummarizerInput({
      workspacePath: '/w', files, totalFiles: 2, commits: [], maxInputBytes: 1024,
    })
    // The header alone consumes the budget below, so nothing is left to frame.
    const starved = buildSummarizerInput({
      workspacePath: '/w', files, totalFiles: 2, commits: [], maxInputBytes: 30,
    })
    expect(input.sampledFiles).toBe(2)
    expect(starved.sampledFiles).toBe(0)
  })
})

describe('digest annotations', () => {
  it('states the sample size a reader has to know about', () => {
    expect(samplingNote(60, 24_000)).toBe('Sampled 60/24000 files due to workspace size.')
  })

  it('answers an empty workspace rather than leaving it undescribed', () => {
    expect(EMPTY_DIGEST).toBe('Empty workspace. No source code detected.')
  })

  it('instructs the model to describe only what it was shown', () => {
    expect(SUMMARIZER_SYSTEM_PROMPT).toContain('Describe only what the provided material shows')
    expect(SUMMARIZER_SYSTEM_PROMPT).toContain('credentials')
  })
})
