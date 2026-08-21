// @vitest-environment jsdom
/**
 * TestsView behavior over the standard kit an outlet bakes: the panel reads a
 * session's suite on mount, generates and runs on request, reports each case's
 * Pass/Fail with its evidence, and names the seam's own failure in the reader's
 * terms.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type TestsKey } from '../src/client/locales.ts'
import { mergeSuite, resultsOf, TestsView } from '../src/client/TestsView.tsx'
import type {
  TestCase,
  TestCaseId,
  TestCaseResult,
  TestRun,
  TestRunId,
  TestSuite,
  TestsCallResult,
  TestsViewInjected,
} from '../src/client/TestsView.tsx'

const SID = 's1' as SessionId

afterEach(cleanup)

/**
 * Bound locale reader over the shipped English dictionary, interpolating like
 * the real one. Typed as the framework seat rather than this package's own key
 * union, because the seat's domain also carries the shared `common` vocabulary;
 * a common key this view never uses renders as itself.
 */
const t: TranslateNS<'tests'> = (key, params) =>
  (key in en ? en[key as TestsKey] : key).replace(/\{(\w+)\}/g, (whole, name: string) =>
    (params !== undefined && name in params ? String(params[name]) : whole))

const SCREENSHOT = {
  attachmentId: 'sha256:1',
  mediaType: 'image/png',
  bytes: 3,
  width: 800,
  height: 600,
} as unknown as ImageAttachmentRef

/** Build one case, defaulting every field a test does not exercise. */
function testCase(overrides: Partial<TestCase> = {}): TestCase {
  return {
    caseId: 'c1' as TestCaseId,
    name: 'Access the Tests tab',
    kind: 'frontend',
    criterion: 'Given the user is in an active chat session',
    code: 'test("opens", async ({ page }) => {})',
    expectation: 'The Tests panel opens.',
    origin: 'generated',
    ...overrides,
  }
}

/** Build one case result, defaulting every field a test does not exercise. */
function result(overrides: Partial<TestCaseResult> = {}): TestCaseResult {
  return {
    caseId: 'c1' as TestCaseId,
    name: 'Access the Tests tab',
    kind: 'frontend',
    status: 'passed',
    durationMs: 1_200,
    failure: null,
    evidence: { screenshots: [], exchanges: [], logs: '', stack: null, browser: null },
    ...overrides,
  }
}

/** Build one run, deriving its summary from the results it carries. */
function run(overrides: Partial<TestRun> = {}): TestRun {
  const results = overrides.results ?? [result()]
  const byStatus = { passed: 0, failed: 0, skipped: 0, error: 0 }
  let durationMs = 0
  for (const item of results) {
    byStatus[item.status] += 1
    durationMs += item.durationMs
  }
  return {
    runId: 'r1' as TestRunId,
    sessionId: SID,
    status: 'completed',
    outcome: byStatus.failed + byStatus.error > 0 ? 'failed' : 'passed',
    startedAt: 0,
    endedAt: 1,
    failure: null,
    progress: null,
    summary: { total: results.length, byStatus, durationMs },
    ...overrides,
    results,
  }
}

/** Build one suite, defaulting to one generated case and no runs. */
function suite(overrides: Partial<TestSuite> = {}): TestSuite {
  return {
    sessionId: SID,
    cases: [testCase()],
    generatedAt: 1,
    generator: 'subagent',
    runs: [],
    ...overrides,
  }
}

/** An empty suite: what a session nothing has generated for reports. */
function emptySuite(): TestSuite {
  return { sessionId: SID, cases: [], generatedAt: null, generator: null, runs: [] }
}

/** The standard kit an outlet bakes; the panel reads only `sessionId` from it. */
const runtimeProps = { sessionId: SID } as unknown as ConvViewProps

/** Compose the injected face, defaulting each call to a benign success. */
function injected(overrides: Partial<TestsViewInjected> = {}): TestsViewInjected {
  return {
    listSuite: vi.fn(
      (): Promise<TestsCallResult<TestSuite>> => Promise.resolve({ ok: true, value: emptySuite() }),
    ),
    generateSuite: vi.fn(
      (): Promise<TestsCallResult<TestSuite>> => Promise.resolve({ ok: true, value: suite() }),
    ),
    runTests: vi.fn(
      (): Promise<TestsCallResult<TestRun>> => Promise.resolve({ ok: true, value: run() }),
    ),
    loadScreenshot: vi.fn((): Promise<string> => Promise.resolve('blob:shot')),
    ...overrides,
  }
}

/** Render the panel and let its mount read settle. */
async function renderView(face: TestsViewInjected): Promise<void> {
  await act(async () => {
    render(<TestsView {...runtimeProps} {...face} t={t} />)
    await Promise.resolve()
  })
}

/** Click one control and let the operation it starts settle. */
async function click(label: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByText(label))
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('reading a session\'s suite', () => {
  it('invites a first generation when the session has none', async () => {
    await renderView(injected())
    expect(screen.getByText(en['tests.empty'])).toBeTruthy()
  })

  it('reads the suite for the session it was mounted on', async () => {
    const face = injected()
    await renderView(face)
    expect(face.listSuite).toHaveBeenCalledWith(SID)
  })

  it('says so when a generation produced no cases at all', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: { ...emptySuite(), generatedAt: 5, generator: 'subagent' },
      }),
    }))
    expect(screen.getByText(en['tests.emptySuite'])).toBeTruthy()
  })

  it('shows a generated case as not run before any run exists', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
    }))
    expect(screen.getByText('Access the Tests tab')).toBeTruthy()
    expect(screen.getByText(en['tests.case.notRun'])).toBeTruthy()
  })

  it('refuses to run a suite that has no cases', async () => {
    await renderView(injected())
    const button = screen.getByText(en['tests.run'])
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('reporting a run', () => {
  it('shows the pass, fail, and skip counts of the newest run', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          cases: [
            testCase(),
            testCase({ caseId: 'c2' as TestCaseId, name: 'Submits the form' }),
            testCase({ caseId: 'c3' as TestCaseId, name: 'Skipped case' }),
          ],
          runs: [run({
            results: [
              result(),
              result({ caseId: 'c2' as TestCaseId, status: 'failed', failure: 'expected 200, got 500' }),
              result({ caseId: 'c3' as TestCaseId, status: 'skipped' }),
            ],
          })],
        }),
      }),
    }))
    expect(screen.getByText(/✅ 1 passed, ❌ 1 failed, ⏭️ 1 skipped/u)).toBeTruthy()
  })

  it('counts an errored case among the failures rather than hiding it', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({ results: [result({ status: 'error', failure: 'no runner' })] })],
        }),
      }),
    }))
    expect(screen.getByText(/❌ 1 failed/u)).toBeTruthy()
  })

  it('shows a failing case\'s message without the reader opening anything', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({ results: [result({ status: 'failed', failure: 'expected 200, got 500' })] })],
        }),
      }),
    }))
    expect(screen.getByText('expected 200, got 500')).toBeTruthy()
  })

  it('shows a failed run\'s reason rather than an empty panel', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            status: 'failed',
            outcome: null,
            failure: 'playwright is not installed',
            results: [],
          })],
        }),
      }),
    }))
    expect(screen.getByText('playwright is not installed')).toBeTruthy()
    expect(screen.getByText(en['tests.status.failed'])).toBeTruthy()
  })

  it('distinguishes a passed outcome from a failed one', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite({ runs: [run()] }) }),
    }))
    expect(screen.getByText(/PASSED/u)).toBeTruthy()
  })

  it('reports what a run under way is doing', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            status: 'in-progress',
            outcome: null,
            endedAt: null,
            results: [],
            progress: { stage: 'running', detail: null, completed: 1, total: 3, updatedAt: 0 },
          })],
        }),
      }),
    }))
    expect(screen.getByText(en['tests.progress.running'])).toBeTruthy()
    expect(screen.getByText('1 of 3')).toBeTruthy()
  })
})

describe('opening a case', () => {
  it('shows what the case checks and the criterion it covers', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(/The Tests panel opens\./u)).toBeTruthy()
    expect(screen.getByText(/Given the user is in an active chat session/u)).toBeTruthy()
  })

  it('says a case that has not run captured no evidence', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(en['tests.evidence.none'])).toBeTruthy()
  })

  it('loads each screenshot the case captured', async () => {
    const face = injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [SCREENSHOT],
                exchanges: [],
                logs: 'console output',
                stack: null,
                browser: { name: 'chromium', version: '', viewportWidth: 1280, viewportHeight: 720 },
              },
            })],
          })],
        }),
      }),
    })
    await renderView(face)
    await click('Access the Tests tab')
    expect(face.loadScreenshot).toHaveBeenCalledWith(SID, SCREENSHOT)
    expect(screen.getByText('console output')).toBeTruthy()
    expect(screen.getByText(/chromium/u)).toBeTruthy()
  })

  it('shows a captured API exchange with its status and body', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [],
                exchanges: [{
                  method: 'POST',
                  url: '/api/login',
                  status: 401,
                  requestBody: null,
                  responseBody: '{"error":"invalid"}',
                }],
                logs: '',
                stack: null,
                browser: null,
              },
            })],
          })],
        }),
      }),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(/POST \/api\/login → 401/u)).toBeTruthy()
    expect(screen.getByText('{"error":"invalid"}')).toBeTruthy()
  })

  it('reports a screenshot that could not be loaded without disturbing the case', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [SCREENSHOT],
                exchanges: [],
                logs: '',
                stack: null,
                browser: null,
              },
            })],
          })],
        }),
      }),
      loadScreenshot: () => Promise.reject(new Error('gone')),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(en['tests.evidence.imageFailed'])).toBeTruthy()
    expect(screen.getByText(en['tests.case.passed'])).toBeTruthy()
  })
})

describe('acting on the suite', () => {
  it('generates a suite for the session it was mounted on', async () => {
    const face = injected()
    await renderView(face)
    await click(en['tests.generate'])
    expect(face.generateSuite).toHaveBeenCalledWith(SID)
    expect(screen.getByText('Access the Tests tab')).toBeTruthy()
  })

  it('runs the stored suite and adopts the settled run', async () => {
    const face = injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
    })
    await renderView(face)
    await click(en['tests.run'])
    expect(face.runTests).toHaveBeenCalledWith(SID)
    expect(screen.getByText(en['tests.case.passed'])).toBeTruthy()
  })

  it('offers a re-run once a run exists', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite({ runs: [run()] }) }),
    }))
    expect(screen.getByText(en['tests.rerun'])).toBeTruthy()
  })
})

describe('naming what went wrong', () => {
  it('explains a deployment with no runner composed', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: false, code: 'no-runner' }),
    }))
    expect(screen.getByText(en['tests.error.noRunner'])).toBeTruthy()
  })

  it('explains a session that changed no files', async () => {
    await renderView(injected({
      generateSuite: () => Promise.resolve({ ok: false, code: 'nothing-to-test' }),
    }))
    await click(en['tests.generate'])
    expect(screen.getByText(en['tests.error.nothingToTest'])).toBeTruthy()
  })

  it('explains a session with no working directory', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
      runTests: () => Promise.resolve({ ok: false, code: 'no-workspace' }),
    }))
    await click(en['tests.run'])
    expect(screen.getByText(en['tests.error.noWorkspace'])).toBeTruthy()
  })

  it('falls back to one generic line for a code it does not know', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: false, code: 'transport' }),
    }))
    expect(screen.getByText(en['tests.error.generic'])).toBeTruthy()
  })
})

describe('following a run under way', () => {
  it('keeps a run it already holds settled over an in-progress copy from a later read', async () => {
    const settled = run({ runId: 'r-newest' as TestRunId })
    const running = run({
      runId: 'r-older' as TestRunId,
      status: 'in-progress',
      outcome: null,
      endedAt: null,
      results: [],
      progress: { stage: 'preparing', detail: null, completed: 0, total: 1, updatedAt: 0 },
    })
    let reads = 0
    const face = injected({
      listSuite: () => {
        reads += 1
        // The poll reports the newest run as still under way — the shape an
        // out-of-order response takes when it overlaps the settlement.
        return Promise.resolve({
          ok: true,
          value: suite({
            runs: reads === 1
              ? [settled, running]
              : [{ ...settled, status: 'in-progress', outcome: null, endedAt: null, results: [] }, running],
          }),
        })
      },
    })

    await renderView(face)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(reads).toBeGreaterThan(1)
    expect(screen.getByText(en['tests.case.passed'])).toBeTruthy()
    expect(screen.getByText(en['tests.status.completed'])).toBeTruthy()
  })

  it('reports a run whose executor has not said how many cases it will attempt', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            status: 'in-progress',
            outcome: null,
            endedAt: null,
            results: [],
            progress: { stage: 'preparing', detail: 'materializing', completed: 0, total: null, updatedAt: 0 },
          })],
        }),
      }),
    }))

    expect(screen.getByText('materializing')).toBeTruthy()
    expect(screen.queryByText(/of/u)).toBeNull()
  })

  it('does not resurrect a suite the reader has already left', async () => {
    let settleRun!: (value: TestsCallResult<TestRun>) => void
    const face = injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
      runTests: () => new Promise<TestsCallResult<TestRun>>((resolve) => { settleRun = resolve }),
    })
    const view = render(<TestsView {...runtimeProps} {...face} t={t} />)
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      fireEvent.click(screen.getByText(en['tests.run']))
      await Promise.resolve()
    })

    // Re-mounting on another session clears the held suite while the run is
    // still in flight; its late answer must not restore the old session's.
    await act(async () => {
      view.rerender(
        <TestsView
          {...({ sessionId: 's2' } as unknown as ConvViewProps)}
          {...injected({ listSuite: () => new Promise<TestsCallResult<TestSuite>>(() => {}) })}
          t={t}
        />,
      )
      await Promise.resolve()
    })
    await act(async () => {
      settleRun({ ok: true, value: run() })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByText(en['tests.empty'])).toBeTruthy()
  })
})

describe('the panel\'s own controls', () => {
  it('collapses a case the reader opens twice', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite() }),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(/The Tests panel opens\./u)).toBeTruthy()

    await click('Access the Tests tab')

    expect(screen.queryByText(/The Tests panel opens\./u)).toBeNull()
  })

  it('reports a generation in flight and refuses a second action while it runs', async () => {
    const face = injected({ generateSuite: () => new Promise(() => {}) })
    await renderView(face)

    await act(async () => {
      fireEvent.click(screen.getByText(en['tests.generate']))
      await Promise.resolve()
    })

    expect(screen.getAllByText(en['tests.generating']).length).toBeGreaterThan(0)
    expect(screen.getByText<HTMLButtonElement>(en['tests.run']).disabled).toBe(true)
  })
})

describe('the evidence a case carries', () => {
  it('shows a stack trace on its own, with no other evidence beside it', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              status: 'failed',
              failure: 'expected visible',
              evidence: {
                screenshots: [],
                exchanges: [],
                logs: '',
                stack: 'at Object.<anonymous> (case-0.spec.ts:3:5)',
                browser: null,
              },
            })],
          })],
        }),
      }),
    }))
    await click('Access the Tests tab')

    expect(screen.getByText('at Object.<anonymous> (case-0.spec.ts:3:5)')).toBeTruthy()
    expect(screen.queryByText(en['tests.evidence.none'])).toBeNull()
  })

  it('names the browser version when the executor reported one', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [],
                exchanges: [],
                logs: 'output',
                stack: null,
                browser: { name: 'firefox', version: '129', viewportWidth: 800, viewportHeight: 600 },
              },
            })],
          })],
        }),
      }),
    }))
    await click('Access the Tests tab')

    expect(screen.getByText(/firefox 129/u)).toBeTruthy()
  })
})

describe('folding a fresh read into what the panel holds', () => {
  it('adopts the whole read when the panel holds nothing yet', () => {
    const fresh = suite({ runs: [run()] })
    expect(mergeSuite(null, fresh)).toBe(fresh)
  })

  it('keeps a run it already holds settled over an in-progress copy', () => {
    const settled = run({ runId: 'r1' as TestRunId })
    const held = suite({ runs: [settled] })
    const fresh = suite({
      runs: [{ ...settled, status: 'in-progress', outcome: null, endedAt: null }],
    })

    expect(mergeSuite(held, fresh).runs[0]).toBe(settled)
  })

  it('takes a run the panel has never seen from the fresh read', () => {
    const held = suite({ runs: [] })
    const arrived = run({ runId: 'r-new' as TestRunId })

    expect(mergeSuite(held, suite({ runs: [arrived] })).runs[0]).toBe(arrived)
  })

  it('prefers the fresh copy of a run it holds unfinished', () => {
    const unfinished = run({ runId: 'r1' as TestRunId, status: 'in-progress', outcome: null, endedAt: null })
    const finished = run({ runId: 'r1' as TestRunId })

    expect(mergeSuite(suite({ runs: [unfinished] }), suite({ runs: [finished] })).runs[0]).toBe(finished)
  })
})

describe('joining results to the cases that produced them', () => {
  it('indexes a run\'s results by case', () => {
    const indexed = resultsOf(run())
    expect(indexed.get('c1' as TestCaseId)?.status).toBe('passed')
  })

  it('reports an empty index for a session with no run at all', () => {
    expect(resultsOf(undefined).size).toBe(0)
  })
})

describe('cases the reader leaves before they finish', () => {
  it('drops the mount read of a session the reader has already left', async () => {
    let settleRead!: (value: TestsCallResult<TestSuite>) => void
    const view = render(
      <TestsView
        {...runtimeProps}
        {...injected({
          listSuite: () => new Promise<TestsCallResult<TestSuite>>((resolve) => { settleRead = resolve }),
        })}
        t={t}
      />,
    )

    view.unmount()
    await act(async () => {
      settleRead({ ok: true, value: suite() })
      await Promise.resolve()
    })

    expect(screen.queryByText('Access the Tests tab')).toBeNull()
  })

  it('drops a screenshot that resolves after the case is closed again', async () => {
    let settleLoad!: (url: string) => void
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [SCREENSHOT],
                exchanges: [],
                logs: '',
                stack: null,
                browser: null,
              },
            })],
          })],
        }),
      }),
      loadScreenshot: () => new Promise<string>((resolve) => { settleLoad = resolve }),
    }))
    await click('Access the Tests tab')
    expect(screen.getByText(en['tests.evidence.imageLoading'])).toBeTruthy()

    await click('Access the Tests tab')
    await act(async () => {
      settleLoad('blob:late')
      await Promise.resolve()
    })

    expect(screen.queryByText(en['tests.evidence.imageLoading'])).toBeNull()
  })

  it('drops a screenshot that fails after the case is closed again', async () => {
    let rejectLoad!: (reason: Error) => void
    await renderView(injected({
      listSuite: () => Promise.resolve({
        ok: true,
        value: suite({
          runs: [run({
            results: [result({
              evidence: {
                screenshots: [SCREENSHOT],
                exchanges: [],
                logs: '',
                stack: null,
                browser: null,
              },
            })],
          })],
        }),
      }),
      loadScreenshot: () => new Promise<string>((_resolve, reject) => { rejectLoad = reject }),
    }))
    await click('Access the Tests tab')

    await click('Access the Tests tab')
    await act(async () => {
      rejectLoad(new Error('gone'))
      await Promise.resolve()
    })

    expect(screen.queryByText(en['tests.evidence.imageFailed'])).toBeNull()
  })
})

describe('a case that captured nothing', () => {
  it('says so for an executed case whose evidence is entirely empty', async () => {
    await renderView(injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite({ runs: [run()] }) }),
    }))

    await click('Access the Tests tab')

    expect(screen.getByText(en['tests.evidence.none'])).toBeTruthy()
  })
})

describe('re-running a suite', () => {
  it('puts the new run in front of the one it replaces', async () => {
    const previous = run({ runId: 'r-old' as TestRunId, results: [result({ status: 'failed', failure: 'was broken' })] })
    const face = injected({
      listSuite: () => Promise.resolve({ ok: true, value: suite({ runs: [previous] }) }),
      runTests: () => Promise.resolve({ ok: true, value: run({ runId: 'r-new' as TestRunId }) }),
    })
    await renderView(face)
    expect(screen.getByText('was broken')).toBeTruthy()

    await click(en['tests.rerun'])

    expect(screen.queryByText('was broken')).toBeNull()
    expect(screen.getByText(en['tests.case.passed'])).toBeTruthy()
    expect(screen.getByText(/2 runs/u)).toBeTruthy()
  })
})

describe('a poll that answers badly', () => {
  it('leaves the panel alone when a poll read fails', async () => {
    let reads = 0
    await renderView(injected({
      listSuite: () => {
        reads += 1
        return reads === 1
          ? Promise.resolve({
            ok: true,
            value: suite({
              runs: [run({
                status: 'in-progress',
                outcome: null,
                endedAt: null,
                results: [],
                progress: { stage: 'running', detail: null, completed: 0, total: 1, updatedAt: 0 },
              })],
            }),
          })
          : Promise.resolve({ ok: false, code: 'transport' })
      },
    }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(reads).toBeGreaterThan(1)
    // A failed poll is not a state change: the run it was following is still
    // the run on screen, and no error line replaces it.
    expect(screen.getByText(en['tests.progress.running'])).toBeTruthy()
    expect(screen.queryByText(en['tests.error.generic'])).toBeNull()
  })
})
