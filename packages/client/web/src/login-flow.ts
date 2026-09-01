/**
 * The login screen's flow-state store: what the Connect to GitHub gesture is
 * doing right now (idle form → starting → showing the device code, or an
 * error). Kernel-owned like the auth gate itself — the boot chain writes it
 * from the device-flow callbacks and the LoginScreen renders it; component
 * state would lose the code across the AppRoot re-render that mounts it.
 * @module @deepseek-ai/dsh-client-web/src/login-flow
 */
import type { KernelSignal } from './loader-status.ts'

/** One stage of the Connect to GitHub flow. */
export type LoginFlowState =
  | { readonly stage: 'idle' }
  | { readonly stage: 'starting' }
  | { readonly stage: 'code'; readonly userCode: string; readonly verificationUri: string }
  | { readonly stage: 'error'; readonly message: string }

/** Writable login-flow state over the kernel signal face. */
export interface LoginFlowStore extends KernelSignal<LoginFlowState> {
  /**
   * Publish a new stage.
   * @param next - the state to render.
   */
  set: (next: LoginFlowState) => void
}

/**
 * Create the login-flow store (idle until a connect run moves it).
 * @returns the store.
 */
export function createLoginFlowStore(): LoginFlowStore {
  let value: LoginFlowState = { stage: 'idle' }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    set: (next) => {
      value = next
      for (const fn of [...listeners]) fn()
    },
  }
}
