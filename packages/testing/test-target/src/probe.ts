/**
 * Whether an address is being served right now.
 *
 * The question is deliberately weak: any HTTP response at all means something
 * is listening and the run can proceed. A readiness probe that demanded a `200`
 * would refuse to test an application whose landing route legitimately answers
 * `302`, `401`, or `404`, and this seam has no way to know which of those the
 * project considers healthy.
 *
 * @module @deepseek-ai/dsh-test-target/src/probe
 */

/**
 * Ask one address whether it answers.
 * @param url - absolute base URL to request.
 * @param timeoutMs - whole-millisecond deadline for this single attempt.
 * @param signal - caller cancellation, which ends the attempt as unanswered.
 * @returns true when the address produced an HTTP response, false otherwise.
 */
export async function answers(url: string, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  try {
    const response = await fetch(url, { method: 'GET', redirect: 'manual', signal: deadline })
    // Drained rather than abandoned: an undrained body holds its socket open,
    // and a readiness poll opens one of these every interval until the address
    // answers.
    await response.arrayBuffer()
    return true
  } catch {
    // Connection refused, DNS failure, a body that broke mid-read, this
    // attempt's deadline, and the caller's cancellation are one answer to the
    // caller: not serving yet.
    return false
  }
}
