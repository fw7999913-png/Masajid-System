import { useMemo, useState } from 'react'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import { Icon } from '../../../shared/components/Icon'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function VisitPhotoPickerModal({
  open,
  visits,
  targetLabel,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean
  visits: readonly VisitRecord[]
  targetLabel: string
  busy: boolean
  error: string
  onClose: () => void
  onConfirm: (attachmentIds: string[]) => Promise<void>
}) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

  const groups = useMemo(() => {
    return visits
      .map((visit) => {
        const photos: AttachmentRecord[] = [
          ...(visit.attachments ?? []),
          ...(visit.observations ?? []).flatMap((obs) => obs.attachments ?? []),
        ]
        // Deduplicate by id just in case
        const unique = Array.from(new Map(photos.map((p) => [p.id, p])).values())
        return {
          visitId: visit.id,
          dateLabel: formatSaudiDateTime(visit.occurredAt),
          notes: visit.notes?.trim() || 'زيارة ميدانية',
          photos: unique,
        }
      })
      .filter((g) => g.photos.length > 0)
  }, [visits])

  const totalPhotos = useMemo(
    () => groups.reduce((sum, g) => sum + g.photos.length, 0),
    [groups],
  )

  if (!open) return null

  function togglePhoto(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleSubmit() {
    if (selectedIds.size === 0 || busy) return
    await onConfirm(Array.from(selectedIds))
    setSelectedIds(new Set())
  }

  return (
    <div
      className="fe-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="visit-photo-picker-title"
      onClick={() => !busy && onClose()}
    >
      <div className="fe-modal-card fe-modal-card--wide fe-sheet-mobile" onClick={(e) => e.stopPropagation()}>
        <div className="fe-modal-head">
          <div>
            <h2 id="visit-photo-picker-title">سحب صور من الزيارات اليومية</h2>
            <p className="fe-modal-sub">{targetLabel}</p>
          </div>
          <button
            type="button"
            className="fe-modal-close"
            aria-label="إغلاق"
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        <p className="fe-modal-desc">
          اختر الصور الملتقطة مسبقًا في الزيارات اليومية لهذا المشروع لإرفاقها مباشرة في البند دون إعادة التصوير (تبقى الصور الأصلية في الزيارة دون تعديل).
        </p>

        {error && <p className="field-error" role="alert">{error}</p>}

        {totalPhotos === 0 ? (
          <div className="fe-empty-box">
            <p>لا توجد صور محفوظة في الزيارات اليومية لهذا المشروع حتى الآن.</p>
          </div>
        ) : (
          <div className="fe-final-picker-groups">
            {groups.map((group) => (
              <section key={group.visitId} className="fe-final-picker-group">
                <div className="fe-final-picker-group-head">
                  <div>
                    <strong>{group.dateLabel}</strong>
                    <span className="fe-final-picker-group-meta">
                      {group.notes.slice(0, 70)} ({formatNumber(group.photos.length)} صورة)
                    </span>
                  </div>
                </div>
                <div className="fe-final-picker-grid">
                  {group.photos.map((att) => {
                    const isSelected = selectedIds.has(att.id)
                    return (
                      <label
                        key={att.id}
                        className={`fe-final-picker-card${isSelected ? ' is-selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={busy}
                          onChange={() => togglePhoto(att.id)}
                        />
                        <div className="fe-final-picker-thumb">
                          <img
                            src={`/api/attachments/${encodeURIComponent(att.id)}/content`}
                            alt={att.caption || 'صورة زيارة يومية'}
                            loading="lazy"
                          />
                          {isSelected && <span className="fe-final-picker-badge fe-final-picker-badge--ok">✓</span>}
                        </div>
                        <span className="fe-final-picker-caption">
                          {att.caption?.trim() || 'صورة زيارة ميدانية'}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        <div className="fe-modal-actions">
          <button
            type="button"
            className="fe-btn fe-btn--primary"
            disabled={busy || selectedIds.size === 0}
            onClick={() => void handleSubmit()}
          >
            {busy
              ? 'جارٍ إرفاق الصور…'
              : `إرفاق الصور المحددة (${formatNumber(selectedIds.size)})`}
          </button>
          <button
            type="button"
            className="fe-btn fe-btn--outline"
            disabled={busy}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  )
}
