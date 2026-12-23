import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { ObservationCategory, ObservationRecord, ObservationStatus } from '../../../../shared/field'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { observationStatusLabels } from '../domain/observationStatus'
import { PhotoAttachments } from './PhotoAttachments'

export function ObservationItemCard({
  item,
  categories,
  showVisitDate = false,
  onChanged,
}: {
  item: ObservationRecord
  categories: readonly ObservationCategory[]
  showVisitDate?: boolean
  onChanged: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      await api(
        `projects/${encodeURIComponent(item.projectId)}/observations/${encodeURIComponent(item.id)}`,
        'PATCH',
        {
          description: String(form.get('description') ?? ''),
          notes: String(form.get('notes') ?? ''),
          location: String(form.get('location') ?? ''),
          categoryCode: String(form.get('categoryCode') ?? '') || null,
          status: String(form.get('status') ?? item.status) as ObservationStatus,
        },
      )
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleConfirmDelete() {
    setDeleting(true)
    setDeleteError('')
    try {
      await softDeleteEntity('observation', item.id)
      setDeleteOpen(false)
      onChanged()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  const excerpt = item.description.length > 90 ? `${item.description.slice(0, 90)}…` : item.description

  return (
    <article className="field-item-card" aria-label={item.description}>
      <div className="field-item-head">
        <div className="field-item-badges">
          <span className={`status-pill status-pill--${item.status}`}>
            <Icon name={item.status === 'resolved' ? 'check' : 'clock'} />
            {observationStatusLabels[item.status]}
          </span>
          {item.categoryLabel && <span className="meta-chip">{item.categoryLabel}</span>}
        </div>
        {!editing && (
          <div className="form-actions">
            {item.canEdit && (
              <>
                <Link
                  className="button-secondary compact-btn"
                  to={`/projects/${encodeURIComponent(item.projectId)}/quantities?observationId=${encodeURIComponent(item.id)}`}
                >
                  إضافة مقاس / كمية
                </Link>
                <button type="button" className="button-secondary compact-btn" onClick={() => setEditing(true)}>
                  تعديل البند
                </button>
              </>
            )}
            <button
              type="button"
              className="button-danger compact-btn"
              onClick={() => {
                setDeleteError('')
                setDeleteOpen(true)
              }}
              aria-label={`حذف الملاحظة: ${excerpt}`}
            >
              🗑️ حذف
            </button>
          </div>
        )}
      </div>

      {!editing ? (
        <>
          <h3 className="field-item-title">{item.description}</h3>
          {item.location && (
            <p className="project-area">
              <Icon name="pin" />
              <span>{item.location}</span>
            </p>
          )}
          {item.notes && <p className="field-item-notes">{item.notes}</p>}
          <div className="field-item-meta">
            <span>المنشئ: <strong>{item.createdByName}</strong></span>
            <span>وقت التسجيل: {formatSaudiDateTime(item.createdAt)}</span>
            {showVisitDate && item.visitOccurredAt && (
              <span>تاريخ الزيارة: {formatSaudiDateTime(item.visitOccurredAt)}</span>
            )}
          </div>
        </>
      ) : (
        <form className="project-form inline-edit-form" onSubmit={saveEdit}>
          <label>
            الأعمال التي تمت متابعتها / وصف الملاحظة
            <textarea name="description" defaultValue={item.description} required rows={2} maxLength={10000} />
          </label>
          <div className="form-grid-2">
            <label>
              موقع العمل داخل المسجد (اختياري)
              <input name="location" defaultValue={item.location ?? ''} maxLength={500} />
            </label>
            <label>
              حالة الأعمال
              <select name="status" defaultValue={item.status}>
                {Object.entries(observationStatusLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            التصنيف (اختياري)
            <select name="categoryCode" defaultValue={item.categoryCode ?? ''}>
              <option value="">بدون تصنيف</option>
              {categories.map((cat) => (
                <option key={cat.code} value={cat.code}>{cat.label}</option>
              ))}
            </select>
          </label>
          <label>
            الملاحظات والمشكلات (اختياري)
            <textarea name="notes" defaultValue={item.notes} rows={2} maxLength={10000} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button className="button-link" disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ التعديل'}</button>
            <button className="button-secondary" type="button" disabled={saving} onClick={() => setEditing(false)}>إلغاء</button>
          </div>
        </form>
      )}

      <PhotoAttachments
        projectId={item.projectId}
        visitId={item.visitId}
        observationId={item.id}
        attachments={item.attachments}
        canEdit={item.canEdit}
        label={`صور البند: ${item.description}`}
        onChanged={onChanged}
      />

      <ConfirmDeleteModal
        open={deleteOpen}
        itemName={excerpt}
        itemContext={item.categoryLabel ?? (item.location || 'ملاحظة ميدانية')}
        requireCheckbox={false}
        busy={deleting}
        error={deleteError}
        onConfirm={() => handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteOpen(false)
        }}
      />
    </article>
  )
}
