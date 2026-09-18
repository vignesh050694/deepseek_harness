/**
 * SonarQube reviewer: the script it runs and what it reads back.
 * @module @deepseek-ai/dsh-story-run/tests/sonar
 */

import { describe, expect, it } from 'vitest'
import {
  SONAR_ISSUES_PREFIX,
  buildSonarScript,
  readSonarIssues,
  readSonarOutput,
  sonarProjectKeyFor,
} from '../src/sonar.ts'

const request = {
  workdir: '/tmp/run/api',
  serverUrl: 'http://sonar.internal:9000/',
  projectKey: 'acme_api',
  scannerCommand: 'sonar-scanner',
  timeoutSeconds: 900,
}

describe('buildSonarScript', () => {
  it('never puts the token in the script, taking it from stdin instead', () => {
    const script = buildSonarScript(request)
    // The whole point: this text is recorded on the run and shown in the
    // Terminal tab, so a token anywhere in it is a leak.
    expect(script).not.toContain('sonar.login')
    expect(script).not.toContain('sonar.token')
    expect(script).toContain('IFS= read -r SONAR_TOKEN')
    expect(script).toContain('export SONAR_TOKEN')
  })

  it('trims the server URL so the API path is not doubled up', () => {
    expect(buildSonarScript(request)).toContain('http://sonar.internal:9000/api/issues/search')
    expect(buildSonarScript(request)).not.toContain('9000//api')
  })

  it('waits for the quality gate, so the issues it then asks for exist', () => {
    expect(buildSonarScript(request)).toContain('-Dsonar.qualitygate.wait=true')
  })
})

describe('readSonarOutput', () => {
  it('reads a missing scanner as skipped rather than a clean scan', () => {
    const result = readSonarOutput('---dsh-sonar--- skipped no-scanner', 'acme/api', 1)
    expect(result.verdict).toBe('skipped')
    expect(result.reason).toBe('no-scanner')
    expect(result.findings).toStrictEqual([])
  })

  it('reads a failed scan as failed, carrying no findings', () => {
    const result = readSonarOutput('noise\n---dsh-sonar--- failed scan-error\n', 'acme/api', 1)
    expect(result.verdict).toBe('failed')
    expect(result.findings).toStrictEqual([])
  })

  it('separates the issues JSON from the scanner log above it', () => {
    const body = JSON.stringify({
      issues: [{
        key: 'AX1',
        rule: 'python:S1244',
        severity: 'CRITICAL',
        message: 'Do not compare floats',
        component: 'acme_api:app/routers/engineering.py',
        line: 175,
      }],
    })
    const stdout = `INFO: Scanner finished\n---dsh-sonar--- passed\n${SONAR_ISSUES_PREFIX}\n${body}`
    const result = readSonarOutput(stdout, 'acme/api', 2)
    expect(result.verdict).toBe('passed')
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({
      id: 'sonar-2-AX1',
      severity: 'blocker',
      summary: 'Do not compare floats',
      file: 'app/routers/engineering.py',
      line: 175,
    })
  })
})

describe('readSonarIssues', () => {
  it('prefers the clean-code impact severity over the legacy one', () => {
    const body = JSON.stringify({
      issues: [{
        key: 'A', rule: 'r', message: 'm', component: 'k:f.py',
        severity: 'INFO',
        impacts: [{ softwareQuality: 'SECURITY', severity: 'HIGH' }],
      }],
    })
    expect(readSonarIssues(body, 'acme/api', 1)[0]?.severity).toBe('blocker')
  })

  it('falls back to the legacy severity when there are no impacts', () => {
    const body = JSON.stringify({
      issues: [{ key: 'A', rule: 'r', message: 'm', component: 'k:f.py', severity: 'MINOR' }],
    })
    expect(readSonarIssues(body, 'acme/api', 1)[0]?.severity).toBe('minor')
  })

  it('yields nothing rather than throwing on a body it cannot read', () => {
    // A server that answers with an HTML error page must not fail the review:
    // the diff behind it has already been read by two agents.
    expect(readSonarIssues('<html>401</html>', 'acme/api', 1)).toStrictEqual([])
    expect(readSonarIssues('', 'acme/api', 1)).toStrictEqual([])
    expect(readSonarIssues('{"issues":"nope"}', 'acme/api', 1)).toStrictEqual([])
  })

  it('skips an issue with no message, which nobody could act on', () => {
    const body = JSON.stringify({ issues: [{ key: 'A', rule: 'r', component: 'k:f.py' }] })
    expect(readSonarIssues(body, 'acme/api', 1)).toStrictEqual([])
  })
})

describe('sonarProjectKeyFor', () => {
  it('derives a key SonarQube accepts from owner/name', () => {
    expect(sonarProjectKeyFor('GUNASEKARAN45/Attendance-Academics-Monitor-backend-'))
      .toBe('GUNASEKARAN45-Attendance-Academics-Monitor-backend')
  })
})
