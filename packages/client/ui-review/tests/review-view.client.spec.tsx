// @vitest-environment jsdom
/**
 * ReviewView behavior over the standard kit an outlet bakes: the panel reads a
 * session's review history on mount, runs a review on request, names the seam's
 * own failure in the reader's terms, and records a decision against one finding.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { en, type ReviewKey } from '../src/client/locales.ts'
import { ReviewView } from '../src/client/ReviewView.tsx'
import type {
  Review,
  ReviewCallResult,
  ReviewComment,
  ReviewCommentId,
  ReviewId,
  ReviewViewInjected,
} from '../src/client/ReviewView.tsx'

const SID = 's1' as SessionId

afterEach(cleanup)

/**
 * Bound locale reader over the shipped English dictionary, interpolating like
 * the real one. Typed as the framework seat rather than this package's own key
 * union, because the seat's domain also carries the shared `common` vocabulary;
 * a common key this view never uses renders as itself.
 */
const t: TranslateNS<'review'> = (key, params) =>
  (key in en ? en[key as ReviewKey] : key).replace(/\{(\w+)\}/g, (whole, name: string) =>
    (params !== undefined && name in params ? String(params[name]) : whole))

/** Build one finding, defaulting every field a test does not exercise. */
function comment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    commentId: 'c1' as ReviewCommentId,
    filePath: 'src/auth.ts',
    startLine: 42,
    endLine: 48,
    severity: 'blocker',
    category: 'security',
    description: 'The login endpoint does not validate the email format.',
    recommendation: 'Validate the address before the lookup.',
    state: 'open',
    note: null,
    updatedAt: 0,
    ...overrides,
  }
}

/** Build one run, deriving its summary from the findings it carries. */
function review(overrides: Partial<Review> = {}): Review {
  const comments = overrides.comments ?? [comment()]
  const byCategory = { bug: 0, security: 0, design: 0, test: 0, quality: 0 }
  const bySeverity = { blocker: 0, critical: 0, major: 0, minor: 0 }
  for (const item of comments) {
    byCategory[item.category] += 1
    bySeverity[item.severity] += 1
  }
  return {
    reviewId: 'r1' as ReviewId,
    sessionId: SID,
    messageId: null,
    status: 'completed',
    verdict: 'changes-requested',
    startedAt: 0,
    endedAt: 1,
    reviewer: 'subagent',
    reviewerModel: 'test-model',
    failure: null,
    progress: null,
    summary: {
      total: comments.length,
      open: comments.filter(item => item.state === 'open').length,
      byCategory,
      bySeverity,
    },
    ...overrides,
    comments,
  }
}

/** The standard kit an outlet bakes; the panel reads only `sessionId` from it. */
const runtimeProps = { sessionId: SID } as unknown as ConvViewProps

/** Compose the injected face, defaulting each call to a benign success. */
function injected(overrides: Partial<ReviewViewInjected> = {}): ReviewViewInjected {
  return {
    listReviews: vi.fn(
      (): Promise<ReviewCallResult<readonly Review[]>> => Promise.resolve({ ok: true, value: [] }),
    ),
    runReview: vi.fn(
      (): Promise<ReviewCallResult<Review>> => Promise.resolve({ ok: true, value: review() }),
    ),
    fixWithAgent: vi.fn(
      (): Promise<ReviewCallResult<void>> => Promise.resolve({ ok: true, value: undefined }),
    ),
    annotate: vi.fn(
      (): Promise<ReviewCallResult<ReviewComment>> => Promise.resolve({ ok: true, value: comment() }),
    ),
    ...overrides,
  }
}

/** Render the panel and let its mount read settle. */
async function renderView(face: ReviewViewInjected): Promise<void> {
  await act(async () => {
    render(<ReviewView {...runtimeProps} {...face} t={t} />)
    await Promise.resolve()
  })
}

describe('reading a session\'s reviews', () => {
  it('invites a first review when the session has none', async () => {
    await renderView(injected())
    expect(screen.getByText(en['review.empty'])).toBeTruthy()
  })

  it('reads the history for the session it was mounted on', async () => {
    const face = injected()
    await renderView(face)
    expect(face.listReviews).toHaveBeenCalledWith(SID)
  })

  it('shows the newest run\'s verdict and status', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
    }))
    expect(screen.getByText(en['review.status.completed'])).toBeTruthy()
    expect(screen.getByText(/CHANGES REQUESTED/)).toBeTruthy()
  })

  it('shows a passing verdict distinctly from a failing one', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ verdict: 'pass', comments: [] })],
      }),
    }))
    expect(screen.getByText(/PASS/)).toBeTruthy()
    expect(screen.getByText(en['review.summary.clean'])).toBeTruthy()
  })

  it('shows a failed run\'s reason rather than an empty panel', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({
          status: 'failed',
          verdict: null,
          comments: [],
          failure: 'the provider refused the request',
        })],
      }),
    }))
    expect(screen.getByText(en['review.status.failed'])).toBeTruthy()
    expect(screen.getByText('the provider refused the request')).toBeTruthy()
    // A run that never produced a judgement holds no findings by construction,
    // so the clean-summary copy would read as a clean bill of health for a
    // review that did not happen.
    expect(screen.queryByText(en['review.summary.clean'])).toBeNull()
  })

  it('counts completed runs in the history line', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review(), review({ reviewId: 'r2' as ReviewId })],
      }),
    }))
    expect(screen.getByText(/2 reviews completed/)).toBeTruthy()
  })
})

describe('presenting one finding', () => {
  it('names the severity, the location, the defect, and the recommendation', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
    }))
    expect(screen.getByText(/Blocker/)).toBeTruthy()
    expect(screen.getByText('src/auth.ts:42-48')).toBeTruthy()
    expect(screen.getByText(/does not validate the email format/)).toBeTruthy()
    expect(screen.getByText(/Validate the address before the lookup/)).toBeTruthy()
  })

  it('renders a single-line finding without a range', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ comments: [comment({ startLine: 7, endLine: 7 })] })],
      }),
    }))
    expect(screen.getByText('src/auth.ts:7')).toBeTruthy()
  })

  it('says whole file when the reviewer reported no line range', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ comments: [comment({ startLine: null, endLine: null })] })],
      }),
    }))
    expect(screen.getByText(/whole file/)).toBeTruthy()
  })

  it('breaks the summary down by category', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({
          comments: [
            comment({ category: 'bug' }),
            comment({ commentId: 'c2' as ReviewCommentId, category: 'security' }),
          ],
        })],
      }),
    }))
    expect(screen.getByText(/1 bugs/)).toBeTruthy()
    expect(screen.getByText(/1 vulnerabilities/)).toBeTruthy()
  })
})

describe('running a review', () => {
  it('runs on request and shows the settled run', async () => {
    const face = injected()
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.run']))
      await Promise.resolve()
    })
    expect(face.runReview).toHaveBeenCalledWith(SID)
    expect(screen.getByText(/CHANGES REQUESTED/)).toBeTruthy()
  })

  it('replaces an earlier record of the same run rather than listing it twice', async () => {
    const face = injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ status: 'in-progress', verdict: null, endedAt: null, comments: [] })],
      }),
      runReview: () => Promise.resolve({ ok: true, value: review() }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.run']))
      await Promise.resolve()
    })
    expect(screen.getByText(/1 reviews completed/)).toBeTruthy()
  })

  it('marks the run busy while the examination is under way', async () => {
    let settle: ((result: ReviewCallResult<Review>) => void) | undefined
    const face = injected({
      runReview: () => new Promise((resolve) => { settle = resolve }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.run']))
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.running'])).toBeTruthy()
    await act(async () => {
      settle?.({ ok: true, value: review() })
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.run'])).toBeTruthy()
  })
})

describe('naming a failure in the reader\'s terms', () => {
  it.each([
    ['no-reviewer', en['review.error.noReviewer']],
    ['nothing-to-review', en['review.error.nothingToReview']],
    ['already-running', en['review.error.alreadyRunning']],
    ['session-not-found', en['review.error.sessionNotFound']],
  ])('explains %s specifically', async (code, message) => {
    const face = injected({ runReview: () => Promise.resolve({ ok: false, code }) })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.run']))
      await Promise.resolve()
    })
    expect(screen.getByText(message)).toBeTruthy()
  })

  it('falls back to a generic message for a code it has no copy for', async () => {
    const face = injected({ runReview: () => Promise.resolve({ ok: false, code: 'transport' }) })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.run']))
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.error.generic'])).toBeTruthy()
  })
})

describe('switching between sessions', () => {
  it('reports a history read that failed rather than showing an empty session', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({ ok: false, code: 'session-not-found' }),
    }))
    expect(screen.getByText(en['review.error.sessionNotFound'])).toBeTruthy()
  })

  it('drops a history read that lands after the panel moved on', async () => {
    let settle: ((result: ReviewCallResult<readonly Review[]>) => void) | undefined
    const face = injected({
      listReviews: () => new Promise((resolve) => { settle = resolve }),
    })
    const view = render(<ReviewView {...runtimeProps} {...face} t={t} />)
    view.unmount()
    await act(async () => {
      settle?.({ ok: true, value: [review()] })
      await Promise.resolve()
    })
    expect(screen.queryByText(/CHANGES REQUESTED/)).toBeNull()
  })
})

describe('recording a decision', () => {
  it('writes the decision through and reflects it on the finding', async () => {
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
      annotate: vi.fn(() => Promise.resolve({
        ok: true as const,
        value: comment({ state: 'acknowledged' }),
      })),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.acknowledge']))
      await Promise.resolve()
    })
    expect(face.annotate).toHaveBeenCalledWith(SID, 'r1', 'c1', 'acknowledged', null)
    expect(screen.getByText(en['review.state.acknowledged'])).toBeTruthy()
  })

  it('leaves the run\'s other findings untouched when one is decided', async () => {
    const first = comment({ description: 'first defect' })
    const second = comment({
      commentId: 'c2' as ReviewCommentId,
      severity: 'minor',
      description: 'second defect',
    })
    const face = injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ comments: [first, second] })],
      }),
      annotate: () => Promise.resolve({ ok: true, value: { ...first, state: 'fixed' } }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getAllByText(en['review.action.fixed'])[0] as HTMLElement)
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.state.fixed'])).toBeTruthy()
    expect(screen.getByText('second defect')).toBeTruthy()
    expect(screen.getAllByText(en['review.action.acknowledge'])).toHaveLength(1)
  })

  it('offers only a reopen once a finding has been decided', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ comments: [comment({ state: 'ignored' })] })],
      }),
    }))
    expect(screen.getByText(en['review.action.reopen'])).toBeTruthy()
    expect(screen.queryByText(en['review.action.acknowledge'])).toBeNull()
  })

  it('leaves the session\'s other runs untouched when a decision lands', async () => {
    const older = review({ reviewId: 'r0' as ReviewId })
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review(), older] }),
      annotate: () => Promise.resolve({ ok: true, value: comment({ state: 'fixed' }) }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.fixed']))
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.state.fixed'])).toBeTruthy()
    expect(screen.getByText(/2 reviews completed/)).toBeTruthy()
  })

  it('reports a rejected decision instead of showing it as recorded', async () => {
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
      annotate: () => Promise.resolve({ ok: false, code: 'comment-not-found' }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.ignore']))
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.error.generic'])).toBeTruthy()
    expect(screen.queryByText(en['review.state.ignored'])).toBeNull()
  })
})

describe('following a run under way', () => {
  /** Build a run still under way, optionally carrying what the reviewer is doing. */
  function running(progress: Review['progress'] = null): Review {
    return review({
      status: 'in-progress',
      verdict: null,
      endedAt: null,
      comments: [],
      progress,
    })
  }

  it('reports what the reviewer is doing rather than only that it is busy', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [running({
          stage: 'examining',
          detail: 'read src/auth.ts',
          filesExamined: 3,
          updatedAt: 5,
        })],
      }),
    }))
    expect(screen.getByText(en['review.progress.examining'])).toBeTruthy()
    expect(screen.getByText('read src/auth.ts')).toBeTruthy()
    expect(screen.getByText('3 files read')).toBeTruthy()
  })

  it('names the stage alone before the reviewer has opened anything', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [running({ stage: 'preparing', detail: null, filesExamined: 0, updatedAt: 5 })],
      }),
    }))
    expect(screen.getByText(en['review.progress.preparing'])).toBeTruthy()
    expect(screen.queryByText(/files read/)).toBeNull()
  })

  it('says nothing about activity for a run whose host reported none', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({ ok: true, value: [running()] }),
    }))
    expect(screen.getByText(en['review.status.inProgress'])).toBeTruthy()
    expect(screen.queryByText(en['review.progress.preparing'])).toBeNull()
  })

  it('renders a run from a host that carries no progress field at all', async () => {
    // The field arrives over a JSON boundary, so a host predating live progress
    // omits it entirely. Reading absence as a progress object took the whole tab
    // down when this ran against a stale host build.
    const { progress: _absent, ...withoutProgress } = running()
    await renderView(injected({
      listReviews: () => Promise.resolve({ ok: true, value: [withoutProgress as Review] }),
    }))
    expect(screen.getByText(en['review.status.inProgress'])).toBeTruthy()
  })

  it('re-reads a run under way until it settles, then stops', async () => {
    vi.useFakeTimers()
    try {
      // Whatever the host holds at the moment of each read, so the test asserts
      // what the panel does with a changing record rather than a call ordering.
      let current: Review = running()
      const listReviews = vi.fn(() => Promise.resolve({ ok: true as const, value: [current] }))
      await act(async () => {
        render(<ReviewView {...runtimeProps} {...injected({ listReviews })} t={t} />)
        await Promise.resolve()
      })
      expect(screen.getByText(en['review.status.inProgress'])).toBeTruthy()

      current = running({ stage: 'thinking', detail: null, filesExamined: 1, updatedAt: 5 })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500)
      })
      expect(screen.getByText(en['review.progress.thinking'])).toBeTruthy()

      current = review()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500)
      })
      expect(screen.getByText(en['review.status.completed'])).toBeTruthy()

      // The run settled, so the panel stops asking: a finished review must not
      // keep one poll per session running for as long as the tab is open.
      const settledReads = listReviews.mock.calls.length
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000)
      })
      expect(listReviews.mock.calls.length).toBe(settledReads)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a run it already holds settled over a slower read carrying the older record', async () => {
    // Two reads overlap while a second run keeps the panel following. The
    // slower one answers with the record from before the first run settled;
    // taking it would show a finished review as still running.
    const answers: Array<(result: ReviewCallResult<readonly Review[]>) => void> = []
    const face = injected({
      listReviews: () => new Promise((resolve) => { answers.push(resolve) }),
    })
    render(<ReviewView {...runtimeProps} {...face} t={t} />)

    const older = review({ reviewId: 'r0' as ReviewId })
    const stillRunning = running()
    await act(async () => {
      answers[0]?.({ ok: true, value: [stillRunning, older] })
      await Promise.resolve()
    })
    await act(async () => {
      answers[1]?.({ ok: true, value: [stillRunning, older] })
      await Promise.resolve()
    })
    expect(screen.getByText(/1 reviews completed/)).toBeTruthy()

    await act(async () => {
      answers[2]?.({
        ok: true,
        value: [stillRunning, review({ reviewId: 'r0' as ReviewId, status: 'in-progress', verdict: null, endedAt: null })],
      })
      await Promise.resolve()
    })
    expect(screen.getByText(/1 reviews completed/)).toBeTruthy()
  })

  it('keeps what it holds when a read of a run under way fails', async () => {
    const answers: Array<(result: ReviewCallResult<readonly Review[]>) => void> = []
    const face = injected({
      listReviews: () => new Promise((resolve) => { answers.push(resolve) }),
    })
    render(<ReviewView {...runtimeProps} {...face} t={t} />)
    await act(async () => {
      answers[0]?.({ ok: true, value: [running({ stage: 'thinking', detail: null, filesExamined: 2, updatedAt: 5 })] })
      await Promise.resolve()
    })
    await act(async () => {
      answers[1]?.({ ok: false, code: 'session-not-found' })
      await Promise.resolve()
    })
    // A failed refresh is not evidence the run vanished.
    expect(screen.getByText(en['review.progress.thinking'])).toBeTruthy()
  })

  it('drops a read of a run under way that lands after the panel is gone', async () => {
    const answers: Array<(result: ReviewCallResult<readonly Review[]>) => void> = []
    const face = injected({
      listReviews: () => new Promise((resolve) => { answers.push(resolve) }),
    })
    const view = render(<ReviewView {...runtimeProps} {...face} t={t} />)
    await act(async () => {
      answers[0]?.({ ok: true, value: [running()] })
      await Promise.resolve()
    })
    view.unmount()
    await act(async () => {
      answers[1]?.({ ok: true, value: [review()] })
      await Promise.resolve()
    })
    expect(screen.queryByText(en['review.status.completed'])).toBeNull()
  })
})

describe('handing a finding to the coding agent', () => {
  it('sends the finding and records that the reader acted on it', async () => {
    const sent = comment({ state: 'acknowledged', note: en['review.sentToAgent'] })
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
      annotate: vi.fn(() => Promise.resolve({ ok: true as const, value: sent })),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.fixWithAgent']))
      await Promise.resolve()
    })
    expect(face.fixWithAgent).toHaveBeenCalledWith(SID, comment())
    expect(face.annotate)
      .toHaveBeenCalledWith(SID, 'r1', 'c1', 'acknowledged', en['review.sentToAgent'])
    expect(screen.getByText(en['review.state.acknowledged'])).toBeTruthy()
    expect(screen.getByText(en['review.sentToAgent'])).toBeTruthy()
  })

  it('leaves the finding open when the prompt could not be delivered', async () => {
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
      fixWithAgent: vi.fn(() => Promise.resolve({ ok: false as const, code: 'no-conversation' })),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.fixWithAgent']))
      await Promise.resolve()
    })
    expect(screen.getByText(en['review.error.noConversation'])).toBeTruthy()
    // Recording the hand-off after a failed send would tell the reader the
    // finding is being worked on when nothing was delivered.
    expect(face.annotate).not.toHaveBeenCalled()
    expect(screen.queryByText(en['review.state.acknowledged'])).toBeNull()
  })

  it('reports a hand-off the seam refused to record after the prompt was delivered', async () => {
    const face = injected({
      listReviews: () => Promise.resolve({ ok: true, value: [review()] }),
      annotate: () => Promise.resolve({ ok: false, code: 'comment-not-found' }),
    })
    await renderView(face)
    await act(async () => {
      fireEvent.click(screen.getByText(en['review.action.fixWithAgent']))
      await Promise.resolve()
    })
    expect(face.fixWithAgent).toHaveBeenCalled()
    expect(screen.getByText(en['review.error.generic'])).toBeTruthy()
  })

  it('offers no hand-off for a finding the reader already decided', async () => {
    await renderView(injected({
      listReviews: () => Promise.resolve({
        ok: true,
        value: [review({ comments: [comment({ state: 'fixed' })] })],
      }),
    }))
    expect(screen.queryByText(en['review.action.fixWithAgent'])).toBeNull()
  })
})
