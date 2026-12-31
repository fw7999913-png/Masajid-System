// Arabic (ar-SA) Web Speech API dictation hook with graceful fallback.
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

export function useSpeechDictation(options: {
  onTranscript: (text: string) => void
  onUnsupported?: () => void
  onError?: (message: string) => void
}) {
  const [listening, setListening] = useState(false)
  const [supported] = useState<boolean>(() => isSpeechDictationSupported())
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)
  const callbacksRef = useRef(options)

  useEffect(() => {
    callbacksRef.current = options
  })

  const stop = useCallback(() => {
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

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      callbacksRef.current.onUnsupported?.()
      return
    }
    stop()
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
        setListening(false)
        recognitionRef.current = null
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          callbacksRef.current.onError?.('تم رفض إذن الميكروفون. يمكنك الكتابة مباشرة بدل الإملاء.')
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          callbacksRef.current.onError?.('تعذّر تشغيل الإملاء الصوتي الآن. يمكنك الكتابة مباشرة.')
        }
      }
      rec.onend = () => {
        recognitionRef.current = null
        setListening(false)
      }
      recognitionRef.current = rec
      setListening(true)
      rec.start()
    } catch {
      recognitionRef.current = null
      setListening(false)
      callbacksRef.current.onUnsupported?.()
    }
  }, [stop])

  const toggle = useCallback(() => {
    if (listening) stop()
    else start()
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
