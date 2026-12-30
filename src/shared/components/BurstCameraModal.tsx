// Full-screen Mobile-First RTL Burst Camera Modal (getUserMedia rear camera)
// Supports continuous shooting without OK/Retry interruptions, real videoWidth x videoHeight capture,
// bottom thumbnail strip with instant delete + URL.revokeObjectURL, conditional torch toggle,
// guaranteed MediaStream track cleanup, and safe fallback to standard file capture.
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react'

export interface BurstCameraModalProps {
  open: boolean
  /** Optional active section/context badge displayed at the top of the viewfinder */
  sectionBadge?: string
  /** Visual tone for the top badge ('danger' for internal contractor defects) */
  badgeVariant?: 'default' | 'danger'
  /** Called with all confirmed captured JPEG files (at least 1) */
  onConfirm: (files: File[]) => void | Promise<void>
  /** Called when modal closes without confirming */
  onClose: () => void
  /** Triggered when user chooses the standard <input type="file" capture="environment"> fallback */
  onFallbackCapture?: () => void
}

interface CapturedShot {
  id: string
  file: File
  previewUrl: string
}

type CameraStatus = 'starting' | 'ready' | 'fallback'

interface ZoomRange {
  min: number
  max: number
  step?: number
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean
  zoom?: ZoomRange
}

interface ExtendedConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean
  zoom?: number
}

type LensKind = 'main' | 'wide'

const WIDE_LENS_LABEL = /ultra|wide|0\.5|عريض/i
const FRONT_LENS_LABEL = /front|user|selfie|أمام/i

function readZoomRange(track: MediaStreamTrack | undefined): ZoomRange | null {
  if (!track || typeof track.getCapabilities !== 'function') return null
  try {
    const zoom = (track.getCapabilities() as ExtendedTrackCapabilities).zoom
    if (zoom && Number.isFinite(zoom.min) && Number.isFinite(zoom.max) && zoom.max > zoom.min) {
      return zoom
    }
  } catch {
    // Unsupported capability inspection
  }
  return null
}

function makeShotId(): string {
  return `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function makeShotFilename(index: number): string {
  const ts = new Date().toISOString().replace(/[:.]/g, '-')
  return `camera-${ts}-${String(index).padStart(2, '0')}.jpg`
}

function mapCameraErrorMessage(err: unknown): string {
  const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'تم رفض إذن الكاميرا. يمكنك تفعيل الإذن من إعدادات المتصفح أو استخدام الكاميرا القياسية بالأسفل.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'لا تتوفر عدسة كاميرا متاحة على هذا الجهاز حاليًا. يمكنك استخدام الكاميرا القياسية أو اختيار صورة.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'الكاميرا مستخدمة حاليًا بواسطة تطبيق آخر. أغلق التطبيق الآخر أو استخدم الكاميرا القياسية.'
  }
  return 'تعذّر تشغيل الكاميرا المدمجة حاليًا. يمكنك المتابعة فورًا عبر الكاميرا القياسية.'
}

function getInitialCameraCheck(): { status: CameraStatus; reason: string } {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      status: 'fallback',
      reason:
        'الكاميرا المدمجة تتطلب اتصالًا آمنًا (HTTPS). يمكنك المتابعة فورًا باستخدام الكاميرا القياسية.',
    }
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      status: 'fallback',
      reason:
        'المتصفح الحالي لا يدعم الكاميرا المدمجة. يمكنك المتابعة فورًا باستخدام الكاميرا القياسية.',
    }
  }
  return { status: 'starting', reason: '' }
}

export function BurstCameraModal(props: BurstCameraModalProps) {
  if (!props.open) return null
  return <BurstCameraDialog {...props} />
}

function BurstCameraDialog({
  sectionBadge,
  badgeVariant = 'default',
  onConfirm,
  onClose,
  onFallbackCapture,
}: BurstCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const thumbStripRef = useRef<HTMLDivElement>(null)
  const capturesRef = useRef<CapturedShot[]>([])
  const shotCounterRef = useRef(0)

  const initialCheck = getInitialCameraCheck()
  const [status, setStatus] = useState<CameraStatus>(initialCheck.status)
  const [fallbackReason, setFallbackReason] = useState(initialCheck.reason)
  const [captures, setCaptures] = useState<CapturedShot[]>([])
  const [flashActive, setFlashActive] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)
  const [captureError, setCaptureError] = useState('')
  const [zoomLevels, setZoomLevels] = useState<number[]>([])
  const [activeZoom, setActiveZoom] = useState(1)
  const [switchingLens, setSwitchingLens] = useState(false)
  const mountedRef = useRef(true)
  const mainDeviceIdRef = useRef<string | null>(null)
  const wideDeviceIdRef = useRef<string | null>(null)
  const lensRef = useRef<LensKind>('main')
  const zoomRangeRef = useRef<ZoomRange | null>(null)
  const currentZoomValueRef = useRef<number>(1)
  const pinchStartDistRef = useRef<number | null>(null)
  const pinchStartZoomRef = useRef<number>(1)
  const pinchBusyRef = useRef<boolean>(false)

  const stopStream = useCallback(() => {
    const active = streamRef.current
    if (active) {
      for (const track of active.getTracks()) {
        try {
          track.stop()
        } catch {
          // Ignore already stopped tracks
        }
      }
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const revokeAllCaptures = useCallback(() => {
    for (const shot of capturesRef.current) {
      try {
        URL.revokeObjectURL(shot.previewUrl)
      } catch {
        // Ignore revocation errors
      }
    }
    capturesRef.current = []
  }, [])

  const closeCleanly = useCallback(() => {
    stopStream()
    revokeAllCaptures()
    onClose()
  }, [stopStream, revokeAllCaptures, onClose])

  // Lock background page scroll while modal is mounted
  useEffect(() => {
    if (typeof document === 'undefined') return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [])

  const inspectTrack = useCallback((stream: MediaStream) => {
    const videoTrack = stream.getVideoTracks()[0]
    zoomRangeRef.current = readZoomRange(videoTrack)
    if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
      try {
        const caps = videoTrack.getCapabilities() as ExtendedTrackCapabilities
        setTorchSupported(Boolean(caps?.torch))
      } catch {
        setTorchSupported(false)
      }
    } else {
      setTorchSupported(false)
    }
  }, [])

  // Detect 0.5x / 1x / 2x support AFTER getUserMedia permission is granted so labels/deviceIds are unlocked.
  // Supports: (1) native hardware zoom with zoom.min < 1, AND (2) multiple rear videoinput cameras even with generic Android labels.
  const detectZoomLevels = useCallback(async (stream: MediaStream) => {
    try {
      const track = stream.getVideoTracks()[0]
      const range = readZoomRange(track)
      mainDeviceIdRef.current = track?.getSettings?.().deviceId ?? null
      wideDeviceIdRef.current = null

      const nativeWide = Boolean(range && range.min < 1)

      if (!nativeWide && navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices()
        const extraRearCameras = devices.filter(
          (d) =>
            d.kind === 'videoinput' &&
            Boolean(d.deviceId) &&
            d.deviceId !== mainDeviceIdRef.current &&
            !FRONT_LENS_LABEL.test(d.label),
        )
        const labeledWide = extraRearCameras.find((d) => WIDE_LENS_LABEL.test(d.label))
        wideDeviceIdRef.current = (labeledWide ?? extraRearCameras[0])?.deviceId ?? null
      }

      const hasWide = nativeWide || wideDeviceIdRef.current !== null
      const hasTele = Boolean(range && range.max >= 2)
      const levels = [hasWide ? 0.5 : null, 1, hasTele ? 2 : null].filter(
        (v): v is number => v !== null,
      )
      if (mountedRef.current) setZoomLevels(levels.length >= 2 ? levels : [])
    } catch {
      if (mountedRef.current) setZoomLevels([])
    }
  }, [])

  async function applyNativeZoom(level: number) {
    const track = streamRef.current?.getVideoTracks()[0]
    const range = zoomRangeRef.current
    if (!track || !range) throw new Error('zoom unsupported')
    const targetVal = level === 0.5 ? range.min : level
    const value = Math.min(range.max, Math.max(range.min, targetVal))
    const constraint: ExtendedConstraintSet = { zoom: value }
    await track.applyConstraints({ advanced: [constraint] })
    currentZoomValueRef.current = value
  }

  async function attachStreamToVideo(next: MediaStream) {
    streamRef.current = next
    const videoEl = videoRef.current
    if (videoEl) {
      videoEl.srcObject = next
      try {
        await videoEl.play()
      } catch {
        // Autoplay may resolve asynchronously on mobile browsers
      }
    }
  }

  // Stop all active tracks FIRST before opening the target deviceId so Android HAL does not reject concurrent rear cameras.
  async function switchLens(target: LensKind) {
    const deviceId = target === 'wide' ? wideDeviceIdRef.current : mainDeviceIdRef.current
    if (!deviceId) throw new Error('lens unavailable')

    stopStream()

    try {
      const next = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      if (!mountedRef.current) {
        for (const track of next.getTracks()) track.stop()
        return
      }
      await attachStreamToVideo(next)
      lensRef.current = target
      currentZoomValueRef.current = target === 'wide' ? 0.5 : 1
      setTorchOn(false)
      inspectTrack(next)
    } catch (err) {
      // Recover main rear camera so viewfinder never remains blank after a failed lens swap
      if (mountedRef.current) {
        try {
          const fallbackConstraints: MediaTrackConstraints = mainDeviceIdRef.current
            ? { deviceId: { exact: mainDeviceIdRef.current }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          const recovered = await navigator.mediaDevices.getUserMedia({
            video: fallbackConstraints,
            audio: false,
          })
          if (mountedRef.current) {
            await attachStreamToVideo(recovered)
            lensRef.current = 'main'
            currentZoomValueRef.current = 1
            inspectTrack(recovered)
          } else {
            for (const track of recovered.getTracks()) track.stop()
          }
        } catch {
          // Recovery failed; caller will drop the unsupported button
        }
      }
      throw err
    }
  }

  async function handleSelectZoom(level: number) {
    if (switchingLens || status !== 'ready' || level === activeZoom) return
    setSwitchingLens(true)
    try {
      const range = zoomRangeRef.current
      if (level === 0.5) {
        if (lensRef.current === 'main' && range && range.min < 1) {
          await applyNativeZoom(0.5)
        } else {
          await switchLens('wide')
        }
      } else {
        if (lensRef.current === 'wide') await switchLens('main')
        if (zoomRangeRef.current) await applyNativeZoom(level)
      }
      if (mountedRef.current) setActiveZoom(level)
    } catch {
      // Unsupported on this device/browser: quietly drop the button, keep normal shooting alive.
      if (mountedRef.current) setZoomLevels((prev) => prev.filter((l) => l !== level))
    } finally {
      if (mountedRef.current) setSwitchingLens(false)
    }
  }

  function handleStageTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (status !== 'ready' || e.touches.length !== 2) return
    const dx = e.touches[0]!.clientX - e.touches[1]!.clientX
    const dy = e.touches[0]!.clientY - e.touches[1]!.clientY
    pinchStartDistRef.current = Math.hypot(dx, dy)
    pinchStartZoomRef.current = currentZoomValueRef.current || activeZoom
  }

  function handleStageTouchMove(e: TouchEvent<HTMLDivElement>) {
    if (status !== 'ready' || e.touches.length !== 2 || pinchStartDistRef.current === null) return
    const dx = e.touches[0]!.clientX - e.touches[1]!.clientX
    const dy = e.touches[0]!.clientY - e.touches[1]!.clientY
    const dist = Math.hypot(dx, dy)
    const ratio = dist / Math.max(1, pinchStartDistRef.current)

    const range = zoomRangeRef.current
    if (range && !pinchBusyRef.current) {
      const desired = Math.min(range.max, Math.max(range.min, pinchStartZoomRef.current * ratio))
      pinchBusyRef.current = true
      void applyNativeZoom(desired)
        .then(() => {
          if (!mountedRef.current) return
          if (desired < 0.85 && zoomLevels.includes(0.5)) setActiveZoom(0.5)
          else if (desired >= 1.6 && zoomLevels.includes(2)) setActiveZoom(2)
          else setActiveZoom(1)
        })
        .catch(() => {})
        .finally(() => {
          pinchBusyRef.current = false
        })
      return
    }

    if (!switchingLens && wideDeviceIdRef.current) {
      if (ratio < 0.78 && activeZoom !== 0.5) {
        pinchStartDistRef.current = null
        void handleSelectZoom(0.5)
      } else if (ratio > 1.28 && activeZoom === 0.5) {
        pinchStartDistRef.current = null
        void handleSelectZoom(1)
      }
    }
  }

  function handleStageTouchEnd() {
    pinchStartDistRef.current = null
  }

  // Start rear camera stream on mount; guarantee cleanup on unmount/visibilitychange/pagehide
  useEffect(() => {
    if (initialCheck.status === 'fallback') return

    let cancelled = false
    mountedRef.current = true

    function handleLeavePage() {
      stopStream()
    }

    function handleVisibilityChange() {
      if (document.hidden) {
        stopStream()
      }
    }

    window.addEventListener('pagehide', handleLeavePage)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        })

        if (cancelled) {
          for (const track of stream.getTracks()) {
            try {
              track.stop()
            } catch {
              // Ignore
            }
          }
          return
        }

        streamRef.current = stream
        const videoEl = videoRef.current
        if (videoEl) {
          videoEl.srcObject = stream
          try {
            await videoEl.play()
          } catch {
            // Autoplay may resolve asynchronously on mobile browsers
          }
        }

        // Detect torch/flash and zoom/wide-lens capability safely
        inspectTrack(stream)
        void detectZoomLevels(stream)

        setStatus('ready')
      } catch (err) {
        if (cancelled) return
        setFallbackReason(mapCameraErrorMessage(err))
        setStatus('fallback')
      }
    }

    void startCamera()

    return () => {
      cancelled = true
      mountedRef.current = false
      window.removeEventListener('pagehide', handleLeavePage)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      stopStream()
      revokeAllCaptures()
    }
  }, [initialCheck.status, stopStream, revokeAllCaptures, inspectTrack, detectZoomLevels])

  // Escape key closes modal (with discard confirmation if shots exist)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (confirmDiscardOpen) {
        setConfirmDiscardOpen(false)
      } else if (capturesRef.current.length > 0) {
        setConfirmDiscardOpen(true)
      } else {
        closeCleanly()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [confirmDiscardOpen, closeCleanly])

  async function handleToggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || !torchSupported) return
    const next = !torchOn
    try {
      const constraint: ExtendedConstraintSet = { torch: next }
      await track.applyConstraints({ advanced: [constraint] })
      setTorchOn(next)
    } catch {
      setTorchSupported(false)
      setTorchOn(false)
    }
  }

  async function handleCaptureFrame() {
    if (capturing || confirming || status !== 'ready') return
    const video = videoRef.current
    if (!video) return

    const width = video.videoWidth || 1280
    const height = video.videoHeight || 720
    if (width <= 0 || height <= 0) {
      setCaptureError('الكاميرا لا تزال تتهيأ، حاول بعد لحظة.')
      return
    }

    setCapturing(true)
    setCaptureError('')

    // Brief visual shutter flash + gentle haptic feedback
    setFlashActive(true)
    window.setTimeout(() => setFlashActive(false), 140)
    try {
      navigator.vibrate?.(25)
    } catch {
      // Ignore vibration restrictions
    }

    try {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        setCaptureError('تعذّر تجهيز إطار الصورة.')
        return
      }

      ctx.drawImage(video, 0, 0, width, height)

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.92),
      )
      if (!blob) {
        setCaptureError('تعذّر التقاط الصورة. حاول مرة أخرى.')
        return
      }

      shotCounterRef.current += 1
      const file = new File([blob], makeShotFilename(shotCounterRef.current), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      })
      const previewUrl = URL.createObjectURL(blob)
      const shot: CapturedShot = { id: makeShotId(), file, previewUrl }
      const next = [...capturesRef.current, shot]
      capturesRef.current = next
      setCaptures(next)

      // Keep latest thumbnail visible in the horizontal strip
      requestAnimationFrame(() => {
        if (thumbStripRef.current) {
          thumbStripRef.current.scrollLeft = -thumbStripRef.current.scrollWidth
        }
      })
    } catch {
      setCaptureError('حدث خطأ أثناء التقاط الصورة. حاول مجددًا.')
    } finally {
      setCapturing(false)
    }
  }

  function handleDeleteShot(shotId: string) {
    const target = capturesRef.current.find((s) => s.id === shotId)
    if (target) {
      try {
        URL.revokeObjectURL(target.previewUrl)
      } catch {
        // Ignore
      }
    }
    const next = capturesRef.current.filter((s) => s.id !== shotId)
    capturesRef.current = next
    setCaptures(next)
  }

  async function handleConfirmShots() {
    if (confirming || capturesRef.current.length === 0) return
    setConfirming(true)
    const files = capturesRef.current.map((s) => s.file)
    stopStream()
    revokeAllCaptures()
    try {
      await onConfirm(files)
    } finally {
      setConfirming(false)
      onClose()
    }
  }

  function handleRequestClose() {
    if (capturesRef.current.length > 0) {
      setConfirmDiscardOpen(true)
    } else {
      closeCleanly()
    }
  }

  function handleUseFallback() {
    stopStream()
    revokeAllCaptures()
    onClose()
    if (onFallbackCapture) {
      onFallbackCapture()
    }
  }

  return (
    <div
      className="bcm-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="الكاميرا المتتابعة المدمجة"
    >
      {/* Top Bar: Close, Active Section Badge, Counter & Torch */}
      <header className="bcm-topbar">
        <button
          type="button"
          className="bcm-top-btn"
          onClick={handleRequestClose}
          disabled={confirming}
        >
          ✕ إغلاق
        </button>

        <div className="bcm-top-center">
          {sectionBadge && (
            <span
              className={`bcm-section-badge${badgeVariant === 'danger' ? ' is-danger' : ''}`}
            >
              {sectionBadge}
            </span>
          )}
          <span className="bcm-counter-pill" aria-live="polite">
            {captures.length === 0
              ? 'جاهز للتصوير'
              : `${captures.length} ${captures.length === 1 ? 'صورة' : 'صور'}`}
          </span>
        </div>

        <div className="bcm-top-end">
          {torchSupported && status === 'ready' && (
            <button
              type="button"
              className={`bcm-top-btn bcm-torch-btn${torchOn ? ' is-on' : ''}`}
              aria-pressed={torchOn}
              aria-label={torchOn ? 'إطفاء الفلاش' : 'تشغيل الفلاش'}
              onClick={() => void handleToggleTorch()}
            >
              ⚡ {torchOn ? 'الفلاش يعمل' : 'فلاش'}
            </button>
          )}
        </div>
      </header>

      {/* Main Viewfinder or Safe Fallback */}
      <div
        className="bcm-stage"
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onTouchCancel={handleStageTouchEnd}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`bcm-video${status === 'ready' ? ' is-visible' : ''}`}
        />

        {flashActive && <div className="bcm-flash" aria-hidden="true" />}

        {status === 'starting' && (
          <div className="bcm-state-card" role="status">
            <span className="bcm-spinner" aria-hidden="true" />
            <p>جارٍ فتح الكاميرا الخلفية…</p>
          </div>
        )}

        {status === 'fallback' && (
          <div className="bcm-state-card bcm-fallback-card" role="alert">
            <h2>تعذّر فتح الكاميرا المدمجة</h2>
            <p>{fallbackReason}</p>
            <div className="bcm-fallback-actions">
              {onFallbackCapture && (
                <button
                  type="button"
                  className="bcm-confirm-btn"
                  onClick={handleUseFallback}
                >
                  📷 فتح الكاميرا القياسية
                </button>
              )}
              <button
                type="button"
                className="bcm-top-btn"
                onClick={closeCleanly}
              >
                إغلاق
              </button>
            </div>
          </div>
        )}

        {status === 'ready' && zoomLevels.length >= 2 && (
          <div className="bcm-zoom-bar" role="group" aria-label="التقريب وعدسة الكاميرا">
            {zoomLevels.map((level) => (
              <button
                key={level}
                type="button"
                className={`bcm-zoom-btn${activeZoom === level ? ' is-active' : ''}`}
                aria-pressed={activeZoom === level}
                aria-label={level === 0.5 ? 'عدسة واسعة 0.5x' : `تقريب ${level}x`}
                disabled={switchingLens || capturing || confirming}
                onClick={() => void handleSelectZoom(level)}
              >
                {level === 0.5 ? '0.5' : String(level)}x
              </button>
            ))}
          </div>
        )}

        {captureError && status === 'ready' && (
          <div className="bcm-inline-error" role="alert">
            {captureError}
          </div>
        )}
      </div>

      {/* Bottom Controls: Thumbnail Strip + Shutter + Confirm */}
      {status !== 'fallback' && (
        <footer className="bcm-bottom">
          {captures.length > 0 && (
            <div
              ref={thumbStripRef}
              className="bcm-thumb-strip"
              aria-label="الصور الملتقطة في هذه الجلسة"
            >
              {captures.map((shot, idx) => (
                <div key={shot.id} className="bcm-thumb-item">
                  <img
                    src={shot.previewUrl}
                    alt={`لقطة ${idx + 1}`}
                    className="bcm-thumb-img"
                  />
                  <span className="bcm-thumb-idx">#{idx + 1}</span>
                  <button
                    type="button"
                    className="bcm-thumb-delete"
                    aria-label={`حذف لقطة ${idx + 1}`}
                    onClick={() => handleDeleteShot(shot.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="bcm-controls-row">
            <button
              type="button"
              className="bcm-confirm-btn"
              disabled={captures.length === 0 || confirming}
              onClick={() => void handleConfirmShots()}
            >
              {confirming
                ? 'جارٍ الاعتماد…'
                : `✓ اعتماد الصور (${captures.length})`}
            </button>

            <button
              type="button"
              className="bcm-shutter-btn"
              disabled={status !== 'ready' || capturing || confirming}
              aria-label="التقاط صورة"
              onClick={() => void handleCaptureFrame()}
            >
              <span className="bcm-shutter-inner" />
            </button>

            <div className="bcm-controls-spacer">
              {onFallbackCapture && (
                <button
                  type="button"
                  className="bcm-fallback-link"
                  onClick={handleUseFallback}
                  title="استخدام كاميرا الجهاز القياسية"
                >
                  كاميرا قياسية
                </button>
              )}
            </div>
          </div>
        </footer>
      )}

      {/* Gentle Discard Confirmation Overlay when unconfirmed captures exist */}
      {confirmDiscardOpen && (
        <div
          className="bcm-discard-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="bcm-discard-title"
        >
          <div className="bcm-discard-card">
            <h3 id="bcm-discard-title">تجاهل الصور غير المعتمدة؟</h3>
            <p>
              لديك {captures.length}{' '}
              {captures.length === 1 ? 'صورة ملتقطة' : 'صور ملتقطة'} لم تُعتمد بعد. هل تريد تجاهلها وإغلاق الكاميرا؟
            </p>
            <div className="bcm-discard-actions">
              <button
                type="button"
                className="bcm-confirm-btn"
                onClick={() => setConfirmDiscardOpen(false)}
              >
                متابعة التصوير
              </button>
              <button
                type="button"
                className="bcm-danger-btn"
                onClick={closeCleanly}
              >
                تجاهل وإغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
