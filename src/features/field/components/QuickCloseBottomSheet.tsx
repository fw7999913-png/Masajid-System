// Bottom Sheet matching Reference Image 4: "بطاقة الإغلاق السريع" (0 emojis).
// Strictly excludes contractor-hide toggle, work/site status, contractor presence, and worker count.
import { useState } from 'react'
import { VISIT_REASON_OPTIONS } from '../../../../shared/dailyVisit'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { useSpeechDictation } from '../lib/useSpeechDictation'
import { IconCheck, IconClose, IconMic, IconPencil } from './FieldIcons'

export interface QuickCloseBottomSheetProps {
  open: boolean
  projectName: string
  supervisorName: string
  formattedDateTime: string
  occurredAtLocal: string
  onChangeOccurredAt: (nextLocal: string) => void
  rafidPhotosCount: number
  sectionNotesCount: number
  internalCount: number
  visitReason: string
  onChangeVisitReason: (nextReason: string) => void
  generalNote: string
  onChangeGeneralNote: (nextNote: string) => void
  saving: boolean
  saveProgress: string
  errorMessageText: string
  onConfirmSave: () => void
  onClose: () => void
  onDictationNotice?: (msg: string) => void
}

export function QuickCloseBottomSheet({
  open,
  projectName,
  supervisorName,
  formattedDateTime,
  occurredAtLocal,
  onChangeOccurredAt,
  rafidPhotosCount,
  sectionNotesCount,
  internalCount,
  visitReason,
  onChangeVisitReason,
  generalNote,
  onChangeGeneralNote,
  saving,
  saveProgress,
  errorMessageText,
  onConfirmSave,
  onClose,
  onDictationNotice,
}: QuickCloseBottomSheetProps) {
  const [editingDate, setEditingDate] = useState(false)

  const dictation = useSpeechDictation({
    onTranscript: (text) => {
      const next = generalNote.trim() ? `${generalNote.trim()} ${text}` : text
      onChangeGeneralNote(next)
      onDictationNotice?.('تمت إضافة الإملاء الصوتي إلى الملاحظة العامة')
    },
    onUnsupported: () => {
      onDictationNotice?.('الإملاء الصوتي غير مدعوم في هذا المتصفح — يمكنك الكتابة مباشرة')
    },
    onError: (msg) => {
      onDictationNotice?.(msg)
    },
  })

  if (!open) return null

  return (
    <div
      className="iv-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="iv-quick-close-title"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="iv-sheet iv-sheet--close"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="iv-sheet-handle" aria-hidden="true" />

        <div className="iv-sheet-head">
          <h2 id="iv-quick-close-title" className="iv-sheet-title">
            بطاقة الإغلاق السريع
          </h2>
          <button
            type="button"
            className="iv-sheet-close"
            aria-label="إغلاق"
            disabled={saving}
            onClick={onClose}
          >
            <IconClose size={18} />
          </button>
        </div>

        {/* Auto Summary Card */}
        <div className="iv-close-summary-card">
          <div className="iv-close-summary-top">
            <div className="iv-close-summary-info">
              <p className="iv-close-project-line">
                <strong>{projectName}</strong>
                <span aria-hidden="true"> • </span>
                <span>المشرف: {supervisorName}</span>
              </p>
              <p className="iv-close-datetime-line">{formattedDateTime}</p>
            </div>
            <button
              type="button"
              className="iv-edit-date-pill"
              disabled={saving}
              onClick={() => setEditingDate((prev) => !prev)}
            >
              <IconPencil size={14} />
              <span>{editingDate ? 'تم' : 'تعديل التاريخ'}</span>
            </button>
          </div>

          {editingDate && (
            <div className="iv-close-date-editor">
              <input
                type="datetime-local"
                aria-label="تاريخ ووقت الزيارة"
                value={occurredAtLocal}
                onChange={(e) => onChangeOccurredAt(e.target.value)}
              />
            </div>
          )}

          <div className="iv-close-badges-row">
            <span className="iv-badge iv-badge--mint">
              صور رافد: {formatNumber(rafidPhotosCount)}
            </span>
            <span className="iv-badge iv-badge--neutral">
              ملاحظات أقسام: {formatNumber(sectionNotesCount)}
            </span>
            <span className="iv-badge iv-badge--blush">
              داخلي: {formatNumber(internalCount)}
            </span>
          </div>
        </div>

        {/* 1. Visit Reason */}
        <div className="iv-close-section">
          <h3 className="iv-close-section-title">١. سبب الزيارة</h3>

          <div className="iv-reason-chips" role="group" aria-label="أسباب الزيارة السريعة">
            {VISIT_REASON_OPTIONS.map((option) => {
              const selected = visitReason.trim() === option
              return (
                <button
                  key={option}
                  type="button"
                  className={`iv-reason-chip${selected ? ' is-active' : ''}`}
                  aria-pressed={selected}
                  disabled={saving}
                  onClick={() => onChangeVisitReason(option)}
                >
                  {option}
                </button>
              )
            })}
          </div>

          <input
            type="text"
            maxLength={120}
            className="iv-sheet-input"
            aria-label="سبب الزيارة"
            placeholder="اختر سببًا أو اكتب سبب الزيارة مباشرة..."
            disabled={saving}
            value={visitReason}
            onChange={(e) => onChangeVisitReason(e.target.value)}
          />
        </div>

        {/* 2. Optional General Visit Note + Voice Dictation */}
        <div className="iv-close-section">
          <div className="iv-close-note-head">
            <label htmlFor="iv-general-visit-note" className="iv-close-section-title">
              ٢. ملاحظة عامة للزيارة <span className="iv-optional-tag">(اختياري)</span>
            </label>
            <button
              type="button"
              className={`iv-dictate-pill${dictation.listening ? ' is-listening' : ''}`}
              disabled={saving}
              onClick={() => dictation.toggle()}
            >
              <IconMic size={15} />
              <span>{dictation.listening ? 'جارٍ الاستماع...' : 'إملاء صوتي'}</span>
            </button>
          </div>
          <textarea
            id="iv-general-visit-note"
            rows={3}
            maxLength={600}
            className="iv-sheet-textarea"
            disabled={saving}
            placeholder="اكتب ملخصًا سريعًا أو استخدم الإملاء الصوتي عند الحاجة..."
            value={generalNote}
            onChange={(e) => onChangeGeneralNote(e.target.value)}
          />
        </div>

        {saveProgress && (
          <p className="iv-sheet-status" role="status">
            {saveProgress}
          </p>
        )}
        {errorMessageText && (
          <p className="iv-sheet-error" role="alert">
            {errorMessageText}
          </p>
        )}

        <button
          type="button"
          className="iv-sheet-primary-btn"
          disabled={saving}
          onClick={onConfirmSave}
        >
          <IconCheck size={18} />
          <span>{saving ? 'جارٍ حفظ الزيارة...' : 'تأكيد وحفظ الزيارة'}</span>
        </button>
      </div>
    </div>
  )
}
