// Unified 2-Level Mobile-First RTL Delete Confirmation Modal (Soft Delete -> Trash Bin).
// Level 1 (requireCheckbox = true): for sensitive/medium entities (items 1-7).
// Level 2 (requireCheckbox = false): for quick daily items (items 8-11), with optional photo thumbnail.
import { useEffect, useState } from 'react'

export interface ConfirmDeleteModalProps {
  open: boolean
  /** Highlighted name/excerpt of the item being deleted */
  itemName: string
  /** Optional context line (e.g. mosque name, visit date, section name) */
  itemContext?: string
  /** Optional photo thumbnail preview for Level 2 image deletion */
  thumbnailUrl?: string
  /** Level 1 (true) requires checking the mandatory confirmation box; Level 2 (false) enables confirm immediately */
  requireCheckbox: boolean
  /** Optional busy/loading state while delete request is running */
  busy?: boolean
  /** Optional error message to show inside the modal */
  error?: string
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

export function ConfirmDeleteModal(props: ConfirmDeleteModalProps) {
  if (!props.open) return null
  return <ConfirmDeleteDialog {...props} />
}

function ConfirmDeleteDialog({
  itemName,
  itemContext,
  thumbnailUrl,
  requireCheckbox,
  busy = false,
  error = '',
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        onCancel()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  const canConfirm = !busy && (!requireCheckbox || checked)

  return (
    <div
      className="cdm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cdm-title"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div className="cdm-card" onClick={(e) => e.stopPropagation()}>
        <div className="cdm-head">
          <h2 id="cdm-title">تأكيد الحذف</h2>
          <button
            type="button"
            className="cdm-close-btn"
            aria-label="إغلاق نافذة التأكيد"
            disabled={busy}
            onClick={onCancel}
          >
            ×
          </button>
        </div>

        <div className="cdm-item-box">
          {thumbnailUrl && (
            <img src={thumbnailUrl} alt={itemName} className="cdm-thumb" />
          )}
          <div className="cdm-item-text">
            <strong className="cdm-item-name">{itemName}</strong>
            {itemContext && <span className="cdm-item-context">{itemContext}</span>}
          </div>
        </div>

        <p className="cdm-reassure">
          سيُنقل هذا العنصر إلى <strong>«سلة المحذوفات»</strong> ويمكن استعادته لاحقًا بكامل بياناته ومرفقاته.
        </p>

        {requireCheckbox && (
          <label className="cdm-checkbox-row">
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>أؤكد رغبتي في حذف «{itemName}»</span>
          </label>
        )}

        {error && (
          <p className="cdm-error" role="alert">
            {error}
          </p>
        )}

        <div className="cdm-actions">
          <button
            type="button"
            className="cdm-cancel-btn"
            disabled={busy}
            onClick={onCancel}
          >
            إلغاء
          </button>
          <button
            type="button"
            className="cdm-confirm-btn"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {busy ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
          </button>
        </div>
      </div>
    </div>
  )
}
