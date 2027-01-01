// Instant Camera-First Field Visit View matching Reference Image 1 (Zero-Scroll Mobile / Balanced Desktop, 0 emojis).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  QUICK_SHOTS_SECTION_ID,
  type CameraZoomLevel,
} from '../../../../shared/dailyVisit'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { useSpeechDictation } from '../lib/useSpeechDictation'
import {
  IconArrowRight,
  IconBolt,
  IconCamera,
  IconCheck,
  IconClock,
  IconGallery,
  IconLock,
  IconMic,
  IconPlus,
  IconRefresh,
} from './FieldIcons'
import type { InstantPendingPhoto, ReviewTagDefinition } from './VisitReviewView'

interface ExtendedZoomCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number }
}

interface ExtendedZoomConstraints extends MediaTrackConstraintSet {
  zoom?: number
}

const ZOOM_LEVELS: readonly CameraZoomLevel[] = ['0.5x', '1x', '2x']

export interface InstantCameraViewProps {
  projectName: string
  projectBackUrl: string
  tags: readonly ReviewTagDefinition[]
  activeTagId: string
  zoomLevel: CameraZoomLevel
  photos: readonly InstantPendingPhoto[]
  totalCount: number
  autoSavedLabel: string
  bannerMessage: string
  canCapture: boolean
  saving: boolean
  onSelectTag: (tagId: string) => void
  onChangeZoom: (zoom: CameraZoomLevel) => void
  onCaptureFile: (file: File, zoom: CameraZoomLevel) => Promise<void> | void
  onOpenGallery: () => void
  onOpenNativeCamera: () => void
  onOpenAddTag: () => void
  onOpenReview: () => void
  onOpenHistory: () => void
  onVoiceNote: (text: string) => void
  onNotice: (msg: string) => void
}

export function InstantCameraView({
  projectName,
  projectBackUrl,
  tags,
  activeTagId,
  zoomLevel,
  photos,
  totalCount,
  autoSavedLabel,
  bannerMessage,
  canCapture,
  saving,
  onSelectTag,
  onChangeZoom,
  onCaptureFile,
  onOpenGallery,
  onOpenNativeCamera,
  onOpenAddTag,
  onOpenReview,
  onOpenHistory,
  onVoiceNote,
  onNotice,
}: InstantCameraViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const zoomRangeRef = useRef<{ min: number; max: number } | null>(null)
  const [cameraState, setCameraState] = useState<'starting' | 'ready' | 'fallback'>(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return 'fallback'
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      return 'fallback'
    }
    return 'starting'
  })
  const [fallbackHint, setFallbackHint] = useState('')
  const [shutterFlash, setShutterFlash] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [hardwareZoomActive, setHardwareZoomActive] = useState(false)
  const [quickNoteOpen, setQuickNoteOpen] = useState(false)
  const [quickNoteText, setQuickNoteText] = useState('')
  const quickNoteInputRef = useRef<HTMLInputElement>(null)

  const dictation = useSpeechDictation({
    onTranscript: (text) => {
      onVoiceNote(text)
    },
    onUnsupported: () => {
      onNotice('الإملاء الصوتي غير مدعوم هنا — تم فتح حقل الكتابة السريعة')
    },
    onError: (msg) => {
      onNotice(msg)
    },
    onFallback: () => {
      setQuickNoteOpen(true)
      window.setTimeout(() => quickNoteInputRef.current?.focus(), 60)
    },
  })

  const handleSubmitQuickNote = () => {
    const clean = quickNoteText.trim()
    if (!clean) {
      setQuickNoteOpen(false)
      return
    }
    onVoiceNote(clean)
    setQuickNoteText('')
    setQuickNoteOpen(false)
  }

  const stopStream = useCallback(() => {
    const active = streamRef.current
    if (active) {
      for (const track of active.getTracks()) {
        try {
          track.stop()
        } catch {
          // Ignore stopped tracks
        }
      }
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  // Start rear camera stream on mount with guaranteed cleanup on unmount
  useEffect(() => {
    if (!canCapture) return
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return
    if (typeof window !== 'undefined' && window.isSecureContext === false) return

    let cancelled = false

    async function startRearCamera() {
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
          for (const t of stream.getTracks()) t.stop()
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }
        const track = stream.getVideoTracks()[0]
        if (track && typeof track.getCapabilities === 'function') {
          try {
            const caps = track.getCapabilities() as ExtendedZoomCapabilities
            if (caps.zoom && Number.isFinite(caps.zoom.min) && Number.isFinite(caps.zoom.max) && caps.zoom.max > caps.zoom.min) {
              zoomRangeRef.current = { min: caps.zoom.min, max: caps.zoom.max }
            }
          } catch {
            zoomRangeRef.current = null
          }
        }
        if (!cancelled) setCameraState('ready')
      } catch (err) {
        if (cancelled) return
        const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : ''
        setFallbackHint(
          name === 'NotAllowedError' || name === 'PermissionDeniedError'
            ? 'فعّل إذن الكاميرا أو استخدم زر الاستوديو / الكاميرا القياسية بالأسفل.'
            : 'الكاميرا غير متاحة على هذا الجهاز حاليًا — يمكنك التقاط أو رفع صور متعددة من الاستوديو.',
        )
        setCameraState('fallback')
      }
    }

    void startRearCamera()

    return () => {
      cancelled = true
      stopStream()
    }
  }, [canCapture, stopStream])

  // Attempt native hardware zoom whenever user switches 0.5x | 1x | 2x
  const handleSelectZoom = useCallback(
    async (level: CameraZoomLevel) => {
      onChangeZoom(level)
      const numeric = level === '0.5x' ? 0.5 : level === '2x' ? 2 : 1
      const track = streamRef.current?.getVideoTracks()[0]
      const range = zoomRangeRef.current
      if (track && range && typeof track.applyConstraints === 'function') {
        try {
          const target = Math.min(range.max, Math.max(range.min, numeric))
          await track.applyConstraints({
            advanced: [{ zoom: target } as ExtendedZoomConstraints],
          })
          setHardwareZoomActive(level === '2x' ? range.max >= 2 : level === '0.5x' ? range.min < 1 : true)
          return
        } catch {
          // Smoothly fall back to digital zoom preview/crop
        }
      }
      setHardwareZoomActive(false)
    },
    [onChangeZoom],
  )

  const handleCapture = useCallback(async () => {
    if (!canCapture || capturing || saving) return
    if (cameraState !== 'ready' || !videoRef.current || !videoRef.current.videoWidth) {
      onOpenNativeCamera()
      return
    }

    setCapturing(true)
    setShutterFlash(true)
    window.setTimeout(() => setShutterFlash(false), 160)

    try {
      const video = videoRef.current
      const vw = video.videoWidth
      const vh = video.videoHeight

      // Apply clean digital zoom crop if hardware zoom is not active
      const zoomFactor = hardwareZoomActive ? 1 : zoomLevel === '2x' ? 2 : 1
      const cropW = vw / zoomFactor
      const cropH = vh / zoomFactor
      const sx = (vw - cropW) / 2
      const sy = (vh - cropH) / 2

      const canvas = document.createElement('canvas')
      canvas.width = vw
      canvas.height = vh
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, vw, vh)

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.88),
      )
      if (!blob) throw new Error('Capture failed')
      const ts = new Date().toISOString().replace(/[:.]/g, '-')
      const file = new File([blob], `visit-${zoomLevel.replace('.', '_')}-${ts}.jpg`, {
        type: 'image/jpeg',
      })
      await onCaptureFile(file, zoomLevel)
    } catch {
      onNotice('تعذّر التقاط الصورة — يمكنك استخدام الكاميرا القياسية أو الاستوديو.')
    } finally {
      setCapturing(false)
    }
  }, [canCapture, capturing, saving, cameraState, hardwareZoomActive, zoomLevel, onCaptureFile, onOpenNativeCamera, onNotice])

  const activeTag =
    tags.find((t) => t.id === activeTagId) ??
    tags[0] ?? {
      id: QUICK_SHOTS_SECTION_ID,
      label: 'لقطات سريعة',
      isInternal: false,
      isCustom: false,
      quickPhrases: [],
    }
  const latestPhoto = photos.length > 0 ? photos[photos.length - 1] : null
  const previewScale = hardwareZoomActive ? 1 : zoomLevel === '2x' ? 1.55 : zoomLevel === '0.5x' ? 0.94 : 1

  return (
    <div className="iv-camera-frame">
      <div className="iv-camera-stage" aria-label="شاشة العدسة الفورية للزيارة الميدانية">
        {/* Live Camera Video or Clean Fallback Backdrop */}
        <video
          ref={videoRef}
          className={`iv-camera-video${cameraState === 'ready' ? ' is-live' : ''}`}
          style={{ transform: `scale(${previewScale})` }}
          playsInline
          muted
          autoPlay
        />

        {cameraState !== 'ready' && (
          <div className="iv-camera-fallback-bg" aria-hidden="true">
            <div className="iv-camera-grid-arch" />
          </div>
        )}

        {/* Subtle Center Crosshair & Horizon Level Guide */}
        <div className="iv-camera-guides" aria-hidden="true">
          <div className="iv-camera-horizon" />
          <div className="iv-camera-focus-ring">
            <span className="iv-camera-focus-dot" />
          </div>
        </div>

        {/* Shutter Flash */}
        {shutterFlash && <div className="iv-shutter-flash" aria-hidden="true" />}

        {/* Top Floating Bar */}
        <header className="iv-cam-top">
          <div className="iv-cam-top-start">
            <Link
              to={projectBackUrl}
              className="iv-cam-icon-circle iv-cam-back-btn"
              aria-label="العودة لرئيسية المشروع"
              title="العودة لرئيسية المشروع"
            >
              <IconArrowRight size={18} />
            </Link>
            <button
              type="button"
              className="iv-cam-icon-circle"
              aria-label="سجل الزيارات وتجهيز رافد"
              title="سجل الزيارات وتجهيز رافد"
              onClick={onOpenHistory}
            >
              <IconClock size={18} />
            </button>

            <div className="iv-cam-project-stack">
              <div className="iv-cam-project-chip">
                <strong>{projectName}</strong>
                <span className="iv-cam-autosave">
                  <IconCheck size={12} />
                  <span>{autoSavedLabel}</span>
                </span>
              </div>
              <div className="iv-cam-scene-pill">
                <IconRefresh size={12} />
                <span>مشهد: {activeTag.id === CONTRACTOR_DEFECTS_SECTION_ID ? 'داخلي' : activeTag.label}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="iv-cam-review-top-btn"
            disabled={saving}
            onClick={onOpenReview}
          >
            مراجعة وإنهاء ({formatNumber(totalCount)})
          </button>
        </header>

        {/* Transient Center Toast */}
        {bannerMessage && (
          <div className="iv-cam-banner-toast" role="status" aria-live="polite">
            <IconCheck size={15} />
            <span>{bannerMessage}</span>
          </div>
        )}

        {/* Fallback Hint Pill (Desktop / Permission Denied) */}
        {cameraState === 'fallback' && (
          <div className="iv-cam-fallback-card">
            <p>{fallbackHint || 'جاهز للالتقاط السريع أو رفع عدة صور من الاستوديو.'}</p>
            {canCapture && (
              <div className="iv-cam-fallback-actions">
                <button
                  type="button"
                  className="iv-fallback-btn is-primary"
                  onClick={onOpenGallery}
                >
                  <IconGallery size={16} />
                  <span>اختيار صور متعددة</span>
                </button>
                <button
                  type="button"
                  className="iv-fallback-btn"
                  onClick={onOpenNativeCamera}
                >
                  <IconCamera size={16} />
                  <span>كاميرا الجهاز</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Bottom Dock Container (Zero-Scroll) */}
        <div className="iv-cam-bottom-dock">
          {/* Quick Inline Text Fallback when Microphone Dictation Fails / Is Unsupported */}
          {quickNoteOpen && (
            <form
              className="iv-quick-note-bar"
              onSubmit={(e) => {
                e.preventDefault()
                handleSubmitQuickNote()
              }}
            >
              <input
                ref={quickNoteInputRef}
                type="text"
                maxLength={400}
                className="iv-quick-note-input"
                aria-label="كتابة ملاحظة سريعة"
                placeholder="اكتب ملاحظتك السريعة هنا..."
                value={quickNoteText}
                onChange={(e) => setQuickNoteText(e.target.value)}
              />
              <button
                type="submit"
                className="iv-quick-note-save"
                aria-label="حفظ الملاحظة"
              >
                <IconCheck size={16} />
                <span>حفظ</span>
              </button>
              <button
                type="button"
                className="iv-quick-note-cancel"
                aria-label="إغلاق حقل الملاحظة"
                onClick={() => setQuickNoteOpen(false)}
              >
                إلغاء
              </button>
            </form>
          )}

          {/* 0.5x | 1x | 2x Zoom Pill */}
          <div className="iv-zoom-bar" role="group" aria-label="التقريب والعدسات">
            {ZOOM_LEVELS.map((level) => {
              const active = zoomLevel === level
              return (
                <button
                  key={level}
                  type="button"
                  className={`iv-zoom-pill${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => void handleSelectZoom(level)}
                >
                  {level}
                </button>
              )
            })}
          </div>

          {/* Horizontal Scrollable Tag Bar */}
          <div className="iv-cam-tags-scroll" role="tablist" aria-label="أوسمة الزيارة الميدانية">
            {tags.map((tag) => {
              const isActive = activeTag.id === tag.id
              const isQuick = tag.id === QUICK_SHOTS_SECTION_ID
              const isInternal = tag.id === CONTRACTOR_DEFECTS_SECTION_ID
              const count = photos.filter((p) => p.sectionId === tag.id).length

              return (
                <button
                  key={tag.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`iv-cam-tag${isActive ? ' is-active' : ''}${isQuick ? ' is-quick' : ''}${isInternal ? ' is-internal' : ''}`}
                  onClick={() => onSelectTag(tag.id)}
                >
                  {isQuick && <IconBolt size={14} />}
                  {isInternal && <IconLock size={13} />}
                  <span>{isInternal ? 'داخلي' : tag.label}</span>
                  {count > 0 && <span className="iv-cam-tag-count">{formatNumber(count)}</span>}
                </button>
              )
            })}

            {canCapture && (
              <button
                type="button"
                className="iv-cam-tag is-add"
                onClick={onOpenAddTag}
              >
                <IconPlus size={14} />
                <span>وسم</span>
              </button>
            )}
          </div>

          {/* Thumb Bar: Review Thumbnail | Shutter Button | Mic + Gallery */}
          <div className="iv-cam-thumb-bar">
            <button
              type="button"
              className="iv-cam-review-thumb-btn"
              aria-label={`المراجعة (${formatNumber(totalCount)} صور)`}
              onClick={onOpenReview}
            >
              <span className="iv-cam-review-square">
                {latestPhoto ? (
                  <img src={latestPhoto.previewUrl} alt="آخر لقطة" />
                ) : (
                  <span className="iv-cam-review-dot" aria-hidden="true" />
                )}
                <span className="iv-cam-review-badge">{formatNumber(totalCount)}</span>
              </span>
              <span className="iv-cam-review-label">المراجعة</span>
            </button>

            <button
              type="button"
              className="iv-cam-shutter"
              aria-label="التقاط صورة"
              disabled={!canCapture || capturing || saving}
              onClick={() => void handleCapture()}
            >
              <span className="iv-cam-shutter-inner">
                <IconCamera size={28} />
              </span>
            </button>

            <div className="iv-cam-side-controls">
              <button
                type="button"
                className={`iv-cam-action-circle${dictation.listening ? ' is-listening' : ''}`}
                aria-label={dictation.listening ? 'إيقاف الإملاء الصوتي' : 'إملاء ملاحظة صوتية'}
                title="إملاء ملاحظة صوتية"
                disabled={!canCapture || saving}
                onClick={() => dictation.toggle()}
              >
                <IconMic size={20} />
              </button>
              <button
                type="button"
                className="iv-cam-action-circle"
                aria-label="رفع صور من الاستوديو"
                title="الاستوديو (رفع متعدد)"
                disabled={!canCapture || saving}
                onClick={onOpenGallery}
              >
                <IconGallery size={20} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop Companion Hint Panel (shown cleanly beside the viewfinder on wide screens) */}
      <aside className="iv-desktop-side-panel" aria-label="ملخص الزيارة الجارية">
        <div className="iv-desktop-panel-card">
          <p className="iv-desktop-kicker">الزيارة الميدانية الفورية</p>
          <h2 className="iv-desktop-project">{projectName}</h2>
          <p className="iv-desktop-sub">
            التقط الصور مباشرة بالكاميرا أو ارفع عدة صور دفعة واحدة من الجهاز، ثم فرزها وتجهيز حزمة رافد بضغطة واحدة.
          </p>

          <div className="iv-desktop-stats">
            <div className="iv-desktop-stat">
              <span>إجمالي اللقطات</span>
              <strong>{formatNumber(totalCount)}</strong>
            </div>
            <div className="iv-desktop-stat">
              <span>العدسة النشطة</span>
              <strong>{zoomLevel}</strong>
            </div>
          </div>

          <div className="iv-desktop-active-tag">
            <span>الوسم النشط الآن:</span>
            <strong>{activeTag.id === CONTRACTOR_DEFECTS_SECTION_ID ? 'داخلي' : activeTag.label}</strong>
          </div>

          <div className="iv-desktop-actions">
            {canCapture && (
              <button
                type="button"
                className="iv-sheet-primary-btn"
                onClick={onOpenGallery}
              >
                <IconGallery size={18} />
                <span>رفع صور متعددة من الجهاز</span>
              </button>
            )}
            <button
              type="button"
              className="iv-desktop-secondary-btn"
              onClick={onOpenReview}
            >
              <IconCheck size={17} />
              <span>مراجعة الزيارة والفرز السريع ({formatNumber(totalCount)})</span>
            </button>
            <button
              type="button"
              className="iv-desktop-link-btn"
              onClick={onOpenHistory}
            >
              <IconClock size={16} />
              <span>فتح سجل الزيارات وتجهيز رافد</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
