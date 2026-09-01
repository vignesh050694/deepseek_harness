// @vitest-environment jsdom
/** The session-user reader: the login gate's persisted payload, or nothing. */
import { afterEach, describe, expect, it } from 'vitest'
import { readSessionUser, signOutSession } from '../src/client/session-user.ts'

afterEach(() => { window.localStorage.clear() })

/** The login gate's persistence key (session-user.ts contract). */
const AUTH_KEY = 'dsh.web.auth.v1'

describe('readSessionUser', () => {
  it('reads the stored GitHub session with its optional profile fields', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({
      provider: 'github', login: 'octocat', name: 'Octo Cat', avatarUrl: 'https://avatars.example/octocat.png',
    }))
    expect(readSessionUser()).toEqual({
      provider: 'github', login: 'octocat', name: 'Octo Cat', avatarUrl: 'https://avatars.example/octocat.png',
    })
  })

  it('returns undefined without any stored value', () => {
    expect(readSessionUser()).toBeUndefined()
  })

  it('returns undefined on unparseable residue', () => {
    window.localStorage.setItem(AUTH_KEY, '{not json')
    expect(readSessionUser()).toBeUndefined()
  })

  it('returns undefined for a non-object payload', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify(42))
    expect(readSessionUser()).toBeUndefined()
  })

  it('rejects a foreign provider and an empty login', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'gitlab', login: 'octocat' }))
    expect(readSessionUser()).toBeUndefined()
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: '' }))
    expect(readSessionUser()).toBeUndefined()
  })
})

describe('signOutSession', () => {
  it('clears localStorage and fires signout event', () => {
    window.localStorage.setItem(AUTH_KEY, JSON.stringify({ provider: 'github', login: 'octocat' }))
    let fired = false
    window.addEventListener('dsh:auth:signout', () => { fired = true }, { once: true })
    signOutSession()
    expect(window.localStorage.getItem(AUTH_KEY)).toBeNull()
    expect(fired).toBe(true)
  })
})
