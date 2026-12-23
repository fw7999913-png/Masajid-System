import { describe, expect, it } from 'vitest'
import { shouldRegisterServiceWorker } from './pwa'

describe('PWA Service Worker registration guard', () => {
  it('allows HTTPS and localhost/127.0.0.1 HTTP origins', () => {
    expect(shouldRegisterServiceWorker({ protocol: 'https:', hostname: 'masajid.up.railway.app' })).toBe(true)
    expect(shouldRegisterServiceWorker({ protocol: 'http:', hostname: 'localhost' })).toBe(true)
    expect(shouldRegisterServiceWorker({ protocol: 'http:', hostname: '127.0.0.1' })).toBe(true)
  })

  it('blocks file:// offline preview and plain remote HTTP origins', () => {
    expect(shouldRegisterServiceWorker({ protocol: 'file:', hostname: '' })).toBe(false)
    expect(shouldRegisterServiceWorker({ protocol: 'http:', hostname: '192.168.1.50' })).toBe(false)
  })
})
