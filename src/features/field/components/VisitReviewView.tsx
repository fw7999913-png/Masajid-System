// Visit Review & Quick Sorting screen matching Reference Image 3 (0 emojis).
import { useState } from 'react'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  QUICK_SHOTS_SECTION_ID,
  type CameraZoomLevel,
} from '../../../../shared/dailyVisit'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { formatSaudiShortTime } from '../domain/dailyVisitState'
import { useSpeechDictation } from '../lib/useSpeechDictation'
import {
  IconBolt,
  IconCamera,
  IconCheck,
  IconClose,
  IconCopy,
  IconLock,
  IconMic,
  IconSliders,
} from './FieldIcons'

export interface InstantPendingPhoto {
  id: string
  sectionId: string
  file: File
  previewUrl: string
  zoom: CameraZoomLevel
  capturedAt: string
  voiceNote?: string
}

export interface ReviewTagDefinition {
  id: string
  label: string
  isInternal: boolean
  isCustom: boolean
  quickPhrases: readonly string[]
}

export interface VisitReviewViewProps {
  projectName: string
  photos: readonly InstantPendingPhoto[]
  tags: readonly ReviewTagDefinition[]
  notesBySection: Readonly<Record<string, string>>
  prepareForRafidBySection: Readonly<Record<string, boolean>>
  canEdit: boolean
  saving: boolean
  onBackToCamera: () => void
  onOpenSaveSheet: () => void
  onOpenLabelManager: () => void
  onMovePhotos: (photoIds: readonly string[], targetSectionId: string) => void
  onRemovePhoto: (photoId: string) => void
  onChangeNote: (sectionId: string, note: string) => void
  onTogglePrepareForRafid: (sectionId: string, nextValue: boolean) => void
  onCopySummary: (onlySectionId?: string) => void
  onPreviewPhoto: (photo: InstantPendingPhoto, sectionLabel: string) => void
  onNotice: (msg: string) => void
}

function SectionNoteEditor({
  section,
  note,
  canEdit,
  onChangeNote,
  onNotice,
}: {
  section: ReviewTagDefinition
  note: string
  canEdit: boolean
  onChangeNote: (note: string) => void
  onNotice: (msg: string) => void
}) {
  const dictation = useSpeechDictation({
    onTranscript: (text) => {
      const next = note.trim() ? `${note.trim()} ${text}` : text
      onChangeNote(next)
      onNotice(`تمت إضافة الملاحظة الصوتية في «${section.label}»`)
    },
    onUnsupported: () => {
      onNotice('الإملاء الصوتي غير مدعوم في هذا المتصفح — يمكنك الكتابة مباشرة')
    },
    onError: (msg) => {
      onNotice(msg)
    },
  })

  function appendPhrase(phrase: string) {
    if (!canEdit) return
    const next = note.trim() ? `${note.trim()}\n${phrase}` : phrase
    onChangeNote(next)
  }

  return (
    <div className="iv-review-note-block">
      {canEdit && section.quickPhrases.length > 0 && (
        <div className="iv-review-phrases" role="group" aria-label={`جمل سريعة لقسم ${section.label}`}>
          {section.quickPhrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className="iv-phrase-chip"
              onClick={() => appendPhrase(phrase)}
            >
              + {phrase}
            </button>
          ))}
        </div>
      )}

      <div className="iv-review-note-row">
        <textarea
          rows={2}
          maxLength={800}
          className="iv-review-textarea"
          disabled={!canEdit}
          aria-label={`ملاحظة قسم ${section.label}`}
          placeholder={
            section.isInternal
              ? 'ملاحظة داخلية خاصة (تُستبعد تلقائيًا من رافد والمشاركة)...'
              : `ملاحظة اختيارية لقسم ${section.label}...`
          }
          value={note}
          onChange={(e) => onChangeNote(e.target.value)}
        />
        {canEdit && (
          <button
            type="button"
            className={`iv-review-mic-btn${dictation.listening ? ' is-listening' : ''}`}
            aria-label={`إملاء صوتي لقسم ${section.label}`}
            title={dictation.listening ? 'إيقاف الإملاء' : 'إملاء صوتي'}
            onClick={() => dictation.toggle()}
          >
            <IconMic size={18} />
          </button>
        )}
      </div>
    </div>
  )
}

export function VisitReviewView({
  photos,
  tags,
  notesBySection,
  prepareForRafidBySection,
  canEdit,
  saving,
  onBackToCamera,
  onOpenSaveSheet,
  onOpenLabelManager,
  onMovePhotos,
  onRemovePhoto,
  onChangeNote,
  onTogglePrepareForRafid,
  onCopySummary,
  onPreviewPhoto,
  onNotice,
}: VisitReviewViewProps) {
  const [selectedQuickIds, setSelectedQuickIds] = useState<string[]>([])

  const quickPhotos = photos.filter((p) => p.sectionId === QUICK_SHOTS_SECTION_ID)
  const validSelectedIds = selectedQuickIds.filter((id) => quickPhotos.some((p) => p.id === id))
  const allQuickSelected = quickPhotos.length > 0 && validSelectedIds.length === quickPhotos.length

  function toggleQuickPhoto(photoId: string) {
    setSelectedQuickIds((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId],
    )
  }

  function handleToggleSelectAll() {
    if (allQuickSelected) {
      setSelectedQuickIds([])
    } else {
      setSelectedQuickIds(quickPhotos.map((p) => p.id))
    }
  }

  function handleMoveSelected(targetSectionId: string, targetLabel: string) {
    const idsToMove = validSelectedIds.length > 0 ? validSelectedIds : quickPhotos.map((p) => p.id)
    if (idsToMove.length === 0) return
    onMovePhotos(idsToMove, targetSectionId)
    setSelectedQuickIds([])
    onNotice(`تم نقل ${formatNumber(idsToMove.length)} صور إلى «${targetLabel}»`)
  }

  const destinationTags = tags.filter((t) => !t.isInternal)
  const internalTag = tags.find((t) => t.id === CONTRACTOR_DEFECTS_SECTION_ID)

  // Show sections that have at least one photo or note
  const populatedSections = tags.filter((tag) => {
    const hasPhoto = photos.some((p) => p.sectionId === tag.id)
    const hasNote = Boolean((notesBySection[tag.id] ?? '').trim())
    return hasPhoto || hasNote
  })

  return (
    <div className="iv-review-shell">
      {/* Top Sticky Header */}
      <header className="iv-review-header">
        <button
          type="button"
          className="iv-review-cam-btn"
          onClick={onBackToCamera}
        >
          <IconCamera size={17} />
          <span>الكاميرا</span>
        </button>

        <h1 className="iv-review-title">مراجعة الزيارة</h1>

        <button
          type="button"
          className="iv-review-save-btn"
          disabled={saving}
          onClick={onOpenSaveSheet}
        >
          <IconCheck size={16} />
          <span>حفظ وإنهاء</span>
        </button>
      </header>

      <div className="iv-review-body">
        {/* Quick utility row */}
        <div className="iv-review-tools-row">
          <button
            type="button"
            className="iv-tool-pill"
            onClick={() => onCopySummary()}
          >
            <IconCopy size={15} />
            <span>نسخ ملخص الزيارة (دون الداخلي)</span>
          </button>
          <button
            type="button"
            className="iv-tool-pill"
            onClick={onOpenLabelManager}
          >
            <IconSliders size={15} />
            <span>إدارة التسميات</span>
          </button>
        </div>

        {/* Quick Shots Sorting Card */}
        {quickPhotos.length > 0 && (
          <section className="iv-sort-card" aria-label="فرز اللقطات السريعة">
            <div className="iv-sort-card-head">
              <div className="iv-sort-title">
                <IconBolt size={18} className="iv-sort-bolt" />
                <h2>فرز اللقطات السريعة ({formatNumber(quickPhotos.length)})</h2>
              </div>
              <button
                type="button"
                className="iv-select-all-btn"
                onClick={handleToggleSelectAll}
              >
                {allQuickSelected ? 'إلغاء التحديد' : 'تحديد الكل'}
              </button>
            </div>

            <div className="iv-thumb-strip">
              {quickPhotos.map((photo) => {
                const isSelected = validSelectedIds.includes(photo.id)
                const shortTime = formatSaudiShortTime(photo.capturedAt)
                return (
                  <div
                    key={photo.id}
                    className={`iv-review-thumb${isSelected ? ' is-selected' : ''}`}
                  >
                    <button
                      type="button"
                      className="iv-thumb-open-btn"
                      onClick={() => onPreviewPhoto(photo, 'لقطات سريعة')}
                    >
                      <img src={photo.previewUrl} alt="لقطة سريعة" />
                    </button>

                    <span className="iv-zoom-badge">{photo.zoom}</span>
                    {shortTime && <span className="iv-time-badge">{shortTime}</span>}

                    {photo.voiceNote && (
                      <span className="iv-voice-badge" title={photo.voiceNote}>
                        <IconMic size={12} />
                      </span>
                    )}

                    {canEdit && (
                      <button
                        type="button"
                        className={`iv-select-circle${isSelected ? ' is-checked' : ''}`}
                        aria-label={isSelected ? 'إلغاء تحديد الصورة' : 'تحديد الصورة للنقل'}
                        aria-pressed={isSelected}
                        onClick={() => toggleQuickPhoto(photo.id)}
                      >
                        {isSelected && <IconCheck size={12} />}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {canEdit && (
              <div className="iv-sort-targets">
                <p className="iv-sort-hint">
                  اضغط على قسم لنقل {validSelectedIds.length > 0 ? `الصور المحددة (${formatNumber(validSelectedIds.length)})` : 'اللقطات السريعة'} إليه:
                </p>
                <div className="iv-sort-chips">
                  {destinationTags.map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      className="iv-dest-chip"
                      onClick={() => handleMoveSelected(tag.id, tag.label)}
                    >
                      {tag.label}
                    </button>
                  ))}
                  {internalTag && (
                    <button
                      type="button"
                      className="iv-dest-chip iv-dest-chip--internal"
                      onClick={() => handleMoveSelected(internalTag.id, 'داخلي')}
                    >
                      <IconLock size={14} />
                      <span>داخلي</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Populated Section Cards */}
        {populatedSections.length === 0 && quickPhotos.length === 0 && (
          <div className="iv-review-empty">
            <IconCamera size={32} />
            <p>لم تُضف صور أو ملاحظات في هذه الزيارة بعد.</p>
            <button
              type="button"
              className="iv-review-cam-btn"
              onClick={onBackToCamera}
            >
              <IconCamera size={16} />
              <span>العودة للتصوير</span>
            </button>
          </div>
        )}

        {populatedSections.map((section) => {
          const secPhotos = photos.filter((p) => p.sectionId === section.id)
          const secNote = notesBySection[section.id] ?? ''
          const rafidEnabled = section.isInternal
            ? false
            : (prepareForRafidBySection[section.id] ?? true)

          return (
            <section
              key={section.id}
              className={`iv-sec-card${section.isInternal ? ' is-internal' : ''}`}
              aria-label={`قسم ${section.isInternal ? 'داخلي' : section.label}`}
            >
              <div className="iv-sec-card-head">
                <div className="iv-sec-title-group">
                  <h2 className="iv-sec-title">
                    {section.isInternal && <IconLock size={16} />}
                    <span>{section.isInternal ? 'داخلي' : section.label}</span>
                  </h2>
                  <span className="iv-sec-count-pill">
                    {formatNumber(secPhotos.length)} صور
                  </span>
                </div>

                {section.isInternal ? (
                  <span className="iv-rafid-toggle is-off" aria-label="مستبعد من رافد تلقائيًا">
                    <IconLock size={13} />
                    <span>مستبعد من رافد</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`iv-rafid-toggle${rafidEnabled ? ' is-on' : ' is-off'}`}
                    aria-pressed={rafidEnabled}
                    disabled={!canEdit}
                    onClick={() => onTogglePrepareForRafid(section.id, !rafidEnabled)}
                  >
                    {rafidEnabled && <IconCheck size={14} />}
                    <span>{rafidEnabled ? 'يُجهّز لرافد' : 'غير مُدرج في رافد'}</span>
                  </button>
                )}
              </div>

              {secPhotos.length > 0 && (
                <div className="iv-thumb-strip">
                  {secPhotos.map((photo) => {
                    const shortTime = formatSaudiShortTime(photo.capturedAt)
                    return (
                      <div key={photo.id} className="iv-review-thumb">
                        <button
                          type="button"
                          className="iv-thumb-open-btn"
                          onClick={() => onPreviewPhoto(photo, section.isInternal ? 'داخلي' : section.label)}
                        >
                          <img src={photo.previewUrl} alt={section.label} />
                        </button>

                        <span className="iv-zoom-badge">{photo.zoom}</span>
                        {shortTime && <span className="iv-time-badge">{shortTime}</span>}

                        {photo.voiceNote && (
                          <span className="iv-voice-badge" title={photo.voiceNote}>
                            <IconMic size={12} />
                          </span>
                        )}

                        {canEdit && (
                          <button
                            type="button"
                            className="iv-thumb-del-btn"
                            aria-label="حذف الصورة"
                            onClick={() => onRemovePhoto(photo.id)}
                          >
                            <IconClose size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              <SectionNoteEditor
                section={section}
                note={secNote}
                canEdit={canEdit}
                onChangeNote={(next) => onChangeNote(section.id, next)}
                onNotice={onNotice}
              />

              {!section.isInternal && (
                <div className="iv-sec-card-foot">
                  <button
                    type="button"
                    className="iv-sec-share-btn"
                    onClick={() => onCopySummary(section.id)}
                  >
                    <IconCopy size={14} />
                    <span>نسخ ملخص القسم</span>
                  </button>
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
