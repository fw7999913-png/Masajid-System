// Arabic (ar-SA) Web Speech API dictation hook with explicit Android Chrome
// microphone permission pre-flight and graceful text-input fallback.
import { useCallback, useEffect, useRef, useState } from 'react'

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean
  readonly 0: { readonly transcript: string }
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number
  readonly results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionInstance {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function isSpeechDictationSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor())
}

async function queryMicrophonePermission(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown'
  }
  try {
    const status = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    })
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state
    }
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

function errorNameOf(err: unknown): string {
  return err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
}

export function useSpeechDictation(options: {
  onTranscript: (text: string) => void
  onUnsupported?: () => void
  onError?: (message: string) => void
  onFallback?: () => void
}) {
  const [listening, setListening] = useState(false)
  const [supported] = useState<boolean>(() => isSpeechDictationSupported())
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)
  const startingRef = useRef(false)
  const callbacksRef = useRef(options)

  useEffect(() => {
    callbacksRef.current = options
  })

  const stop = useCallback(() => {
    startingRef.current = false
    const rec = recognitionRef.current
    if (rec) {
      try {
        rec.stop()
      } catch {
        // Ignore already stopped instances
      }
      recognitionRef.current = null
    }
    setListening(false)
  }, [])

  const start = useCallback(async () => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      callbacksRef.current.onUnsupported?.()
      callbacksRef.current.onFallback?.()
      return
    }
    if (startingRef.current) return

    stop()
    startingRef.current = true

    // Pre-flight microphone permission so Android Chrome shows the official
    // "Allow microphone?" dialog reliably before SpeechRecognition acquires audio.
    const permState = await queryMicrophonePermission()
    if (!startingRef.current) return

    if (permState === 'denied') {
      startingRef.current = false
      callbacksRef.current.onError?.(
        'تم رفض إذن الميكروفون من إعدادات المتصفح. فعّل الإذن أو اكتب الملاحظة مباشرة.',
      )
      callbacksRef.current.onFallback?.()
      return
    }

    if (
      (permState === 'prompt' || permState === 'unknown') &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        // Release all audio tracks immediately so SpeechRecognition has exclusive mic access.
        for (const track of stream.getTracks()) {
          try {
            track.stop()
          } catch {
            // Ignore already stopped tracks
          }
        }
      } catch (err) {
        if (!startingRef.current) return
        startingRef.current = false
        const name = errorNameOf(err)
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          callbacksRef.current.onError?.(
            'تم رفض إذن الميكروفون. يمكنك تفعيل الإذن من إعدادات الموقع أو الكتابة مباشرة.',
          )
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          callbacksRef.current.onError?.(
            'لا يتوفر ميكروفون متاح على هذا الجهاز حاليًا. يمكنك كتابة الملاحظة مباشرة.',
          )
        } else {
          callbacksRef.current.onError?.(
            'تعذّر الوصول إلى الميكروفون حاليًا. يمكنك كتابة الملاحظة مباشرة.',
          )
        }
        callbacksRef.current.onFallback?.()
        return
      }
    }

    if (!startingRef.current) return

    try {
      const rec = new Ctor()
      rec.lang = 'ar-SA'
      rec.continuous = false
      rec.interimResults = false
      rec.onresult = (ev) => {
        const parts: string[] = []
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i]
          if (item?.isFinal && item[0]?.transcript) {
            parts.push(item[0].transcript.trim())
          }
        }
        const text = parts.join(' ').trim()
        if (text) callbacksRef.current.onTranscript(text)
      }
      rec.onerror = (ev) => {
        startingRef.current = false
        setListening(false)
        recognitionRef.current = null
        if (ev.error === 'aborted') return
        if (ev.error === 'no-speech') {
          callbacksRef.current.onError?.('لم يُلتقط صوت — حاول التحدث بوضوح أو اكتب الملاحظة مباشرة.')
          return
        }
        if (ev.error === 'not-allowed') {
          callbacksRef.current.onError?.(
            'تم رفض إذن الميكروفون. يمكنك تفعيل الإذن من إعدادات الموقع أو الكتابة مباشرة.',
          )
          callbacksRef.current.onFallback?.()
          return
        }
        if (ev.error === 'service-not-allowed') {
          callbacksRef.current.onError?.(
            'خدمة الإملاء الصوتي غير متاحة في هذا المتصفح. يمكنك كتابة الملاحظة مباشرة.',
          )
          callbacksRef.current.onFallback?.()
          return
        }
        callbacksRef.current.onError?.('تعذّر تشغيل الإملاء الصوتي الآن. يمكنك كتابة الملاحظة مباشرة.')
        callbacksRef.current.onFallback?.()
      }
      rec.onend = () => {
        startingRef.current = false
        recognitionRef.current = null
        setListening(false)
      }
      recognitionRef.current = rec
      setListening(true)
      rec.start()
    } catch {
      startingRef.current = false
      recognitionRef.current = null
      setListening(false)
      callbacksRef.current.onUnsupported?.()
      callbacksRef.current.onFallback?.()
    }
  }, [stop])

  const toggle = useCallback(() => {
    if (listening) stop()
    else void start()
  }, [listening, start, stop])

  useEffect(() => {
    return () => {
      stop()
    }
  }, [stop])

  return {
    supported,
    listening,
    start,
    stop,
    toggle,
  }
}
