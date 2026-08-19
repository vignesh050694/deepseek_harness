import { describe, expect, it } from 'vitest'
import { DeviceFlowTracker } from '../src/device.ts'
import type { DeviceCodeResponse } from '../src/github-api.ts'

const DEVICE: DeviceCodeResponse = {
  deviceCode: 'dc-1',
  userCode: 'ABC-123',
  verificationUri: 'https://github.com/login/device',
  expiresIn: 900,
  interval: 5,
}

describe('DeviceFlowTracker', () => {
  it('starts a flow and reports public display facts', () => {
    const tracker = new DeviceFlowTracker()
    const handle = tracker.start(DEVICE)
    expect(handle.deviceCode).toBe('dc-1')
    expect(tracker.hasActive()).toBe(true)
    expect(tracker.get()).toBe(handle)
    expect(tracker.current(handle.expiresAtMs - 900_000)).toEqual({
      userCode: 'ABC-123',
      verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 900,
      intervalSeconds: 5,
    })
  })

  it('reports expiry from the GitHub lifetime against a given clock', () => {
    const tracker = new DeviceFlowTracker()
    const handle = tracker.start(DEVICE)
    expect(tracker.isExpired(handle.expiresAtMs - 1)).toBe(false)
    expect(tracker.isExpired(handle.expiresAtMs)).toBe(true)
  })

  it('reports not expired when no flow is installed', () => {
    const tracker = new DeviceFlowTracker()
    expect(tracker.isExpired()).toBe(false)
    expect(tracker.hasActive()).toBe(false)
    expect(tracker.current()).toBeUndefined()
    expect(tracker.get()).toBeUndefined()
  })

  it('take claims and clears the flow', () => {
    const tracker = new DeviceFlowTracker()
    const handle = tracker.start(DEVICE)
    expect(tracker.take()).toBe(handle)
    expect(tracker.hasActive()).toBe(false)
    expect(tracker.take()).toBeUndefined()
  })

  it('clear drops the flow without returning it', () => {
    const tracker = new DeviceFlowTracker()
    tracker.start(DEVICE)
    tracker.clear()
    expect(tracker.hasActive()).toBe(false)
    expect(tracker.current()).toBeUndefined()
  })

  it('slowDown only ever widens the interval, and ignores a spent flow', () => {
    const tracker = new DeviceFlowTracker()
    tracker.start(DEVICE)
    tracker.slowDown(12.6)
    expect(tracker.get()?.intervalSeconds).toBe(13)
    // A narrower demand cannot undo a backoff GitHub already required.
    tracker.slowDown(2)
    expect(tracker.get()?.intervalSeconds).toBe(13)
    tracker.clear()
    tracker.slowDown(30)
    expect(tracker.hasActive()).toBe(false)
  })

  it('floors the poll interval to at least one second', () => {
    const tracker = new DeviceFlowTracker()
    tracker.start({ ...DEVICE, interval: 0 })
    expect(tracker.get()?.intervalSeconds).toBe(1)
  })
})
