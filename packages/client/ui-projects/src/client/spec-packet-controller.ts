/**
 * Importing a specification bundle, and reading back what it became.
 *
 * The import is deliberately two steps with a person between them. `import`
 * reads the archive and stores it; `createStories` schedules a selection. The
 * gap is the whole point: a bundle can carry sixteen packets, several of them
 * export-controlled and every one of them a week of work, and an operator is
 * owed the chance to see what arrived before any of it becomes a queue.
 *
 * @module @deepseek-ai/dsh-client-ui-projects/spec-packet-controller
 */

import type {
  SpecBundle,
  SpecPacket,
  SpecPacketFileContent,
  SpecStorySelection,
} from '@deepseek-ai/dsh-spec-packet/client'
import type { SpecPacketActionResult, SpecPacketRemote } from './slots.ts'

/** How the import surface stands right now. */
export interface SpecBundleView {
  /** Where the surface is. */
  readonly status: 'idle' | 'importing' | 'ready' | 'error'
  /** The bundle just imported, absent before one is. */
  readonly bundle?: SpecBundle
  /** Its packets in dependency order, empty before an import. */
  readonly packets: readonly SpecPacket[]
  /** Every bundle already imported into the open project, newest first. */
  readonly history: readonly SpecBundle[]
  /** Why the last operation failed, absent when it did not. */
  readonly error?: string
}

/** The packet behind one open story, as its Spec tab reads it. */
export interface StorySpecView {
  /** The packet, absent when the story has none or it has been deleted. */
  readonly packet?: SpecPacket
  /** Its documents, empty until they are read. */
  readonly documents: readonly SpecPacketFileContent[]
  /** Whether a read is in flight. */
  readonly loading: boolean
}

/** The view a surface sees before anything is imported. */
const EMPTY: SpecBundleView = { status: 'idle', packets: [], history: [] }

/** The view a story with no packet read yet shows. */
const NO_SPEC: StorySpecView = { documents: [], loading: false }

/**
 * Read one browser file as base64.
 *
 * Base64 over the ordinary Remote call rather than a bespoke upload route: it
 * is the transport this harness already uses for image attachments, and a
 * specification bundle is well inside what one call carries — the delivery
 * this was built against is half a megabyte.
 *
 * @param file - the archive the operator chose.
 * @returns its bytes, base64-encoded.
 */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  // Chunked because a single spread of a megabyte-long array overflows the
  // call stack in every engine this runs in.
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

/** Imports specification bundles and reads back what they became. */
export class SpecPacketController {
  private state: SpecBundleView = EMPTY
  private readonly listeners = new Set<() => void>()
  private projectId: string | undefined
  private disposed = false
  private specState: StorySpecView = NO_SPEC
  private readonly specListeners = new Set<() => void>()
  private openPacketId: string | undefined

  /**
   * @param remote - the spec-packet Remote, absent when the host does not compose the domain.
   */
  constructor(private readonly remote: SpecPacketRemote | undefined) {}

  /** The current view. */
  getSnapshot = (): SpecBundleView => this.state

  /**
   * Subscribe to view changes.
   * @param listener - called after every state replacement.
   * @returns the unsubscriber.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private set(next: SpecBundleView): void {
    this.state = next
    this.emit()
  }

  /**
   * Point the controller at one project and read its import history.
   *
   * Clears any bundle staged for a different project: a preview left over from
   * the last project would offer to schedule its packets into this one.
   *
   * @param projectId - the project whose bundles are shown.
   */
  open(projectId: string | undefined): void {
    if (this.projectId === projectId) return
    this.projectId = projectId
    this.set(EMPTY)
    if (projectId !== undefined) void this.refresh()
  }

  /**
   * Read the open project's bundle history.
   * @returns after the read settles.
   */
  async refresh(): Promise<void> {
    const remote = this.remote
    const projectId = this.projectId
    if (remote === undefined || projectId === undefined || this.isDisposed()) return
    const result = await remote.list({ projectId })
    if (this.isDisposed() || this.projectId !== projectId || !result.ok) return
    this.set({ ...this.state, history: result.value.bundles })
  }

  /**
   * Stage a bundle that was imported earlier, so its packets can be scheduled
   * now.
   *
   * Importing stores and scheduling queues, and the two are meant to be
   * separable in TIME as well as in sequence: an operator can import a delivery
   * on Monday and decide what to build from it on Wednesday. Without this, a
   * bundle whose modal was closed before the review step could only be
   * scheduled by uploading the same archive again.
   *
   * @param bundleId - the stored bundle to stage.
   * @returns ok, or the host's own refusal.
   */
  async selectBundle(bundleId: string): Promise<SpecPacketActionResult> {
    const remote = this.remote
    if (remote === undefined) {
      return {
        ok: false,
        error: { code: 'SPEC_PACKET_UNAVAILABLE', message: 'this deployment composes no specification-packet domain' },
      }
    }
    this.set({ status: 'importing', packets: this.state.packets, history: this.state.history })
    const result = await remote.get({ bundleId })
    if (this.isDisposed()) return { ok: true }
    if (!result.ok) {
      this.set({ ...this.state, status: 'error', error: result.error.message })
      return { ok: false, error: result.error }
    }
    const bundle = result.value.bundle
    if (bundle === undefined) {
      const error = { code: 'SPEC_BUNDLE_NOT_FOUND', message: 'that bundle is no longer stored' }
      this.set({ ...this.state, status: 'error', error: error.message })
      return { ok: false, error }
    }
    this.set({
      status: 'ready',
      bundle,
      packets: result.value.packets,
      history: this.state.history,
    })
    return { ok: true }
  }

  /** Discard the staged bundle without deleting it, so the modal can reopen clean. */
  clear(): void {
    this.set({ ...EMPTY, history: this.state.history })
  }

  /**
   * Import one archive and stage what it found.
   *
   * Nothing is scheduled here. The packets are returned for a person to look
   * at, and only {@link createStories} turns any of them into work.
   *
   * @param file - the archive the operator chose.
   * @returns ok, or the host's own refusal, which names what to go and fix.
   */
  async importArchive(file: File): Promise<SpecPacketActionResult> {
    const remote = this.remote
    const projectId = this.projectId
    if (remote === undefined || projectId === undefined) {
      return {
        ok: false,
        error: { code: 'SPEC_PACKET_UNAVAILABLE', message: 'this deployment composes no specification-packet domain' },
      }
    }

    // Rebuilt without `error` rather than setting it undefined: the view type
    // treats an absent message and a present-but-undefined one as different,
    // and only the first says "nothing has gone wrong".
    this.set({ status: 'importing', packets: this.state.packets, history: this.state.history })
    const dataBase64 = await fileToBase64(file)
    const result = await remote.import({ projectId, name: file.name, dataBase64 })
    if (this.isDisposed()) return { ok: true }
    if (!result.ok) {
      this.set({ ...this.state, status: 'error', error: result.error.message })
      return { ok: false, error: result.error }
    }
    this.set({
      status: 'ready',
      bundle: result.value.bundle,
      packets: result.value.packets,
      history: this.state.history,
    })
    await this.refresh()
    return { ok: true }
  }

  /**
   * Schedule the selected packets as stories.
   * @param selections - which packets to create stories for, and how each is targeted.
   * @returns ok, or the host's own refusal.
   */
  async createStories(selections: readonly SpecStorySelection[]): Promise<SpecPacketActionResult> {
    const remote = this.remote
    const bundleId = this.state.bundle?.id
    if (remote === undefined || bundleId === undefined) {
      return {
        ok: false,
        error: { code: 'SPEC_PACKET_NO_BUNDLE', message: 'no imported bundle is staged' },
      }
    }
    const result = await remote.createStories({ bundleId, selections })
    if (!result.ok) {
      if (!this.isDisposed()) this.set({ ...this.state, error: result.error.message })
      return { ok: false, error: result.error }
    }
    if (!this.isDisposed()) this.clear()
    return { ok: true }
  }

  /**
   * Read the packet and documents behind one open story.
   *
   * Documents are fetched only when a story is actually opened, never with the
   * board: a project of sixteen packets holds about a megabyte of prose, and
   * none of it is needed to draw a column of cards.
   *
   * @param bundleId - the story's bundle, absent when it has no packet.
   * @param packetId - the story's packet, absent when it has none.
   */
  openStory(bundleId: string | undefined, packetId: string | undefined): void {
    if (this.openPacketId === packetId) return
    this.openPacketId = packetId
    if (bundleId === undefined || packetId === undefined) {
      this.setSpec(NO_SPEC)
      return
    }
    this.setSpec({ documents: [], loading: true })
    void this.readStorySpec(bundleId, packetId)
  }

  /** The packet behind the open story. */
  getSpecSnapshot = (): StorySpecView => this.specState

  /**
   * Subscribe to open-story packet changes.
   * @param listener - called after every state replacement.
   * @returns the unsubscriber.
   */
  subscribeSpec = (listener: () => void): (() => void) => {
    this.specListeners.add(listener)
    return () => { this.specListeners.delete(listener) }
  }

  private setSpec(next: StorySpecView): void {
    this.specState = next
    for (const listener of this.specListeners) listener()
  }

  private async readStorySpec(bundleId: string, packetId: string): Promise<void> {
    const remote = this.remote
    if (remote === undefined) {
      this.setSpec(NO_SPEC)
      return
    }
    const bundle = await remote.get({ bundleId })
    if (this.isDisposed() || this.openPacketId !== packetId) return
    const packet = bundle.ok
      ? bundle.value.packets.find(candidate => candidate.id === packetId)
      : undefined
    if (packet === undefined) {
      this.setSpec(NO_SPEC)
      return
    }
    const files = await remote.files({ packetId })
    if (this.isDisposed() || this.openPacketId !== packetId) return
    this.setSpec({ packet, documents: files.ok ? files.value.files : [], loading: false })
  }

  /**
   * Whether this controller has been disposed. Read through a method so a
   * check before an `await` cannot narrow away the check after it.
   * @returns true once `dispose` has run.
   */
  private isDisposed(): boolean {
    return this.disposed
  }

  /** Stop reading and release every listener. */
  dispose(): void {
    this.disposed = true
    this.listeners.clear()
    this.specListeners.clear()
  }
}
