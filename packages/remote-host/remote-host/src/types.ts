/**
 * Pure payload vocabulary of the remote-host domain: the configurations a
 * person keeps in Settings, the secret half they supply on write, and the
 * results the Remote answers with. Free of this package's host-side imports
 * (cordis services, storage-domain, ssh2), so the same declarations serve the
 * host through `./types` and the browser through `./client`.
 *
 * The one rule that shapes every type here: **a secret only ever travels
 * inward.** {@link RemoteHostSecret} appears on create, update, and the
 * unsaved-draft connection test; no result type carries it, so a reader of
 * this module cannot construct a response that leaks a password or a key.
 *
 * @module @deepseek-ai/dsh-remote-host/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/**
 * Identifies one remote-host configuration. Minted as `rh` followed by hex,
 * never derived from the name: renaming a sandbox must not orphan the
 * workspaces and the stored secret that point at it.
 */
export type RemoteHostId = Branded<'RemoteHostId'>

/** Which credential a configuration authenticates with. */
export type RemoteHostAuthKind = 'password' | 'privateKey'

/** The default SSH port, applied when a create request omits one. */
export const DEFAULT_SSH_PORT = 22

/**
 * One configured remote sandbox as every reader outside the domain sees it.
 * The credential is represented by {@link authKind} alone; the value itself
 * lives in the credential seam and never enters this projection.
 */
export interface RemoteHost {
  /** Stable identity, referenced by workspaces and by the stored secret. */
  readonly id: RemoteHostId
  /** Operator-chosen display name, unique across the store. */
  readonly name: string
  /** Hostname or IP address of the SSH endpoint. */
  readonly host: string
  /** TCP port of the SSH endpoint. */
  readonly port: number
  /** Login user. */
  readonly username: string
  /** Which credential the stored secret is. */
  readonly authKind: RemoteHostAuthKind
  /**
   * Absolute remote directory every routed command starts in. Absent runs
   * commands in whatever directory the login shell selects, which is the
   * remote user's home on a stock server.
   */
  readonly workdir?: string
  /**
   * SHA-256 fingerprint of the SSH host key this endpoint presented on the
   * connection test that stored it (`SHA256:<base64>`, OpenSSH spelling).
   * Every later connection refuses a different key: the configuration carries
   * a password, and handing it to whatever answers the address is exactly the
   * interception this field exists to stop. Absent only for a record written
   * before a test recorded one.
   */
  readonly hostKeyFingerprint?: string
  /** Epoch milliseconds of the create mutation. */
  readonly createdAt: number
  /** Epoch milliseconds of the last durable mutation (create counts as one). */
  readonly updatedAt: number
  /**
   * Epoch milliseconds of the last connection test this configuration passed,
   * absent while it has never passed one. A configuration is saved only after
   * a passing test, so absence means the credential was rewritten by a later
   * update that was never re-tested.
   */
  readonly verifiedAt?: number
}

/**
 * The credential half of one configuration. Accepted on every write and on an
 * unsaved-draft test; returned by nothing.
 */
export type RemoteHostSecret =
  | {
    readonly kind: 'password'
    /** The login password. */
    readonly password: string
  }
  | {
    readonly kind: 'privateKey'
    /** PEM-encoded private key text. */
    readonly privateKey: string
    /** Passphrase protecting the key, absent for an unencrypted key. */
    readonly passphrase?: string
  }

/** The endpoint fields shared by a create request and an unsaved test draft. */
export interface RemoteHostEndpoint {
  /** Hostname or IP address. */
  readonly host: string
  /** TCP port; omitted uses {@link DEFAULT_SSH_PORT}. */
  readonly port?: number
  /** Login user. */
  readonly username: string
  /** Absolute remote working directory; omitted uses the login shell's default. */
  readonly workdir?: string
}

/** The fields a person supplies when adding one sandbox configuration. */
export interface CreateRemoteHostRequest extends RemoteHostEndpoint {
  /** Display name; non-empty, trimmed, and unique across the store. */
  readonly name: string
  /** The credential to store for this configuration. */
  readonly secret: RemoteHostSecret
}

/**
 * The fields a person may revise. Every field is optional and an omitted one
 * is left as stored; supplying {@link secret} replaces the stored credential
 * and clears the configuration's verified stamp.
 */
export interface UpdateRemoteHostRequest {
  /** The configuration to revise. */
  readonly id: RemoteHostId
  /** New display name. */
  readonly name?: string
  /** New hostname or IP address. */
  readonly host?: string
  /** New TCP port. */
  readonly port?: number
  /** New login user. */
  readonly username?: string
  /** New remote working directory; the empty string clears it. */
  readonly workdir?: string
  /** Replacement credential. */
  readonly secret?: RemoteHostSecret
}

/** Identifies one configuration for a read-only operation. */
export interface RemoteHostRef {
  /** The configuration to address. */
  readonly id: RemoteHostId
}

/** An unsaved form's endpoint and credential, tested before anything is stored. */
export interface RemoteHostDraft extends RemoteHostEndpoint {
  /** The credential to authenticate the test with. */
  readonly secret: RemoteHostSecret
}

/**
 * What to test: a stored configuration by id, or an unsaved draft. The draft
 * arm is what lets the Settings form gate its Save on a passing test, since
 * nothing has been stored to address by id yet.
 */
export type TestRemoteHostRequest =
  | { readonly kind: 'stored'; readonly id: RemoteHostId }
  | { readonly kind: 'draft'; readonly draft: RemoteHostDraft }

/** Every configuration the store holds, in creation order. */
export interface RemoteHostListResult {
  /** The stored configurations, secrets excluded by construction. */
  readonly hosts: readonly RemoteHost[]
}

/** One configuration after a create or update. */
export interface RemoteHostMutationResult {
  /** The stored configuration as it now reads. */
  readonly host: RemoteHost
}

/** Acknowledgement of one deletion. */
export interface DeleteRemoteHostResult {
  /** True when a configuration was deleted; false when the id held none. */
  readonly deleted: boolean
}

/**
 * The outcome of one connection test. A refusal is reported as a value rather
 * than thrown: the form renders the reason beside the fields that produced it,
 * and every arm — timeout, authentication, unreachable host — is a normal
 * answer to "can these credentials reach that machine".
 */
export interface TestRemoteHostResult {
  /** Whether the endpoint accepted the credential and answered a probe command. */
  readonly ok: boolean
  /**
   * The remote's own identification (`uname -sr` output, trimmed) on success.
   * Present only when {@link ok}.
   */
  readonly banner?: string
  /**
   * SHA-256 fingerprint of the host key the endpoint presented, on success.
   * A create or update stores it, so the next connection can refuse a
   * substituted machine.
   */
  readonly hostKeyFingerprint?: string
  /**
   * One sentence naming why the connection failed, safe to render: the
   * credential is never interpolated into it. Present only when not {@link ok}.
   */
  readonly error?: string
  /** Stable classification of the failure, for a surface that branches on it. */
  readonly code?: string
}
