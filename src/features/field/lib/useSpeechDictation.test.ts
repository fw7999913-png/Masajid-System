import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSpeechDictation } from './useSpeechDictation'

interface FakeRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: unknown) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}

function installFakeSpeechRecognition(): { instances: FakeRecognition[] } {
  const instances: FakeRecognition[] = []
  class MockSpeechRecognition {
    lang = ''
    continuous = false
    interimResults = false
    onresult: ((ev: unknown) => void) | null = null
    onerror: ((ev: { error?: string }) => void) | null = null
    onend: (() => void) | null = null
    start = vi.fn()
    stop = vi.fn()
    constructor() {
      instances.push(this)
    }
  }
  Object.defineProperty(window, 'SpeechRecognition', {
    configurable: true,
    writable: true,
    value: MockSpeechRecognition,
  })
  return { instances }
}

describe('useSpeechDictation permission pre-flight & error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(window, 'SpeechRecognition')
    Reflect.deleteProperty(window, 'webkitSpeechRecognition')
  })

  it('requests getUserMedia({ audio: true }) when permission is prompt, stops all tracks immediately, then starts SpeechRecognition', async () => {
    const { instances } = installFakeSpeechRecognition()
    const order: string[] = []
    const stopTrack = vi.fn(() => {
      order.push('track.stop')
    })
    const getUserMedia = vi.fn(async () => {
      order.push('getUserMedia')
      return { getTracks: () => [{ stop: stopTrack }] }
    })
    const query = vi.fn(async () => ({ state: 'prompt' as PermissionState }))

    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query },
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    const onError = vi.fn()
    const onFallback = vi.fn()
    const { result } = renderHook(() =>
      useSpeechDictation({ onTranscript: vi.fn(), onError, onFallback }),
    )

    await act(async () => {
      await result.current.start()
    })

    expect(query).toHaveBeenCalledWith({ name: 'microphone' })
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true })
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(instances).toHaveLength(1)
    expect(instances[0]!.lang).toBe('ar-SA')
    expect(instances[0]!.start).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['getUserMedia', 'track.stop'])
    expect(onError).not.toHaveBeenCalled()
    expect(onFallback).not.toHaveBeenCalled()
  })

  it('distinguishes denied permission, service-not-allowed, and no-speech clearly', async () => {
    const { instances } = installFakeSpeechRecognition()
    const query = vi.fn(async () => ({ state: 'granted' as PermissionState }))
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query },
    })

    const onError = vi.fn()
    const onFallback = vi.fn()
    const { result } = renderHook(() =>
      useSpeechDictation({ onTranscript: vi.fn(), onError, onFallback }),
    )

    await act(async () => {
      await result.current.start()
    })
    act(() => {
      instances[0]!.onerror?.({ error: 'no-speech' })
    })
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('لم يُلتقط صوت'))
    expect(onFallback).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.start()
    })
    act(() => {
      instances[1]!.onerror?.({ error: 'service-not-allowed' })
    })
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('غير متاحة'))
    expect(onFallback).toHaveBeenCalledTimes(1)

    await act(async () => {
      await result.current.start()
    })
    act(() => {
      instances[2]!.onerror?.({ error: 'not-allowed' })
    })
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('تم رفض إذن الميكروفون'))
    expect(onFallback).toHaveBeenCalledTimes(2)
  })
})
