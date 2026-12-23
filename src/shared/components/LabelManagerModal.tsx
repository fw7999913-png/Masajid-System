// Reusable Mobile-First RTL modal for managing customizable label strips
// (rename, delete with last-item protection, add with duplicate prevention, reset defaults).
import { useEffect, useState, type FormEvent } from 'react'
import { MAX_LABEL_LENGTH, type LabelItem } from '../../../shared/labels'

export interface LabelManagerModalProps {
  open: boolean
  title: string
  protectedNote?: string
  items: readonly LabelItem[]
  saving?: boolean
  onClose: () => void
  onAdd: (label: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string }
  onRename: (id: string, label: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string }
  onDelete: (id: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string }
  onReset: () => Promise<void> | void
}

export function LabelManagerModal({
  open,
  title,
  protectedNote,
  items,
  saving = false,
  onClose,
  onAdd,
  onRename,
  onDelete,
  onReset,
}: LabelManagerModalProps) {
  const [newLabel, setNewLabel] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (editingId) {
          setEditingId(null)
          setEditingValue('')
          setError('')
        } else {
          onClose()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, editingId, onClose])

  if (!open) return null

  const canDelete = items.length > 1

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const res = await onAdd(newLabel)
    if (!res.ok) {
      setError(res.error ?? 'تعذّر إضافة التسمية.')
      return
    }
    setNewLabel('')
  }

  async function handleSaveRename(id: string) {
    setError('')
    const res = await onRename(id, editingValue)
    if (!res.ok) {
      setError(res.error ?? 'تعذّر تعديل التسمية.')
      return
    }
    setEditingId(null)
    setEditingValue('')
  }

  async function handleDelete(id: string) {
    setError('')
    const res = await onDelete(id)
    if (!res.ok) {
      setError(res.error ?? 'تعذّر حذف التسمية.')
      return
    }
    if (editingId === id) {
      setEditingId(null)
      setEditingValue('')
    }
  }

  async function handleReset() {
    setError('')
    setEditingId(null)
    setEditingValue('')
    await onReset()
  }

  return (
    <div
      className="lm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lm-modal-title"
      onClick={onClose}
    >
      <div className="lm-card" onClick={(e) => e.stopPropagation()}>
        <div className="lm-head">
          <h2 id="lm-modal-title">✏️ {title}</h2>
          <button
            type="button"
            className="lm-close-btn"
            aria-label="إغلاق إدارة التسميات"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <p className="lm-desc">
          يمكنك تعديل الأسماء أو حذفها أو إضافة تسميات جديدة. السجلات المحفوظة سابقًا تبقى سليمة ومقروءة دائمًا.
        </p>

        {protectedNote && (
          <p className="lm-protected-note">{protectedNote}</p>
        )}

        <form className="lm-add-form" onSubmit={(e) => void handleAddSubmit(e)}>
          <input
            type="text"
            className="lm-input"
            maxLength={MAX_LABEL_LENGTH}
            aria-label="اسم التسمية الجديدة"
            placeholder="أضف تسمية جديدة…"
            value={newLabel}
            onChange={(e) => {
              setNewLabel(e.target.value)
              if (error) setError('')
            }}
          />
          <button
            type="submit"
            className="lm-primary-btn"
            disabled={saving || !newLabel.trim()}
          >
            + إضافة
          </button>
        </form>

        {error && (
          <p className="lm-error" role="alert">
            {error}
          </p>
        )}

        <ul className="lm-list" aria-label="قائمة التسميات الحالية">
          {items.map((item) => {
            const isEditing = editingId === item.id
            return (
              <li key={item.id} className="lm-row">
                {isEditing ? (
                  <div className="lm-edit-inline">
                    <input
                      type="text"
                      className="lm-input"
                      maxLength={MAX_LABEL_LENGTH}
                      aria-label={`تعديل تسمية ${item.label}`}
                      value={editingValue}
                      autoFocus
                      onChange={(e) => {
                        setEditingValue(e.target.value)
                        if (error) setError('')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void handleSaveRename(item.id)
                        }
                      }}
                    />
                    <div className="lm-row-actions">
                      <button
                        type="button"
                        className="lm-save-btn"
                        disabled={saving || !editingValue.trim()}
                        onClick={() => void handleSaveRename(item.id)}
                      >
                        حفظ
                      </button>
                      <button
                        type="button"
                        className="lm-ghost-btn"
                        onClick={() => {
                          setEditingId(null)
                          setEditingValue('')
                          setError('')
                        }}
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <span className="lm-label-text">{item.label}</span>
                    <div className="lm-row-actions">
                      <button
                        type="button"
                        className="lm-icon-btn"
                        disabled={saving}
                        aria-label={`تعديل ${item.label}`}
                        onClick={() => {
                          setEditingId(item.id)
                          setEditingValue(item.label)
                          setError('')
                        }}
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        className="lm-icon-btn lm-icon-btn--danger"
                        disabled={saving || !canDelete}
                        title={canDelete ? `حذف ${item.label}` : 'يجب الإبقاء على تسمية واحدة على الأقل'}
                        aria-label={`حذف ${item.label}`}
                        onClick={() => void handleDelete(item.id)}
                      >
                        حذف
                      </button>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>

        <div className="lm-footer">
          <button
            type="button"
            className="lm-reset-btn"
            disabled={saving}
            onClick={() => void handleReset()}
          >
            ↺ إعادة التسميات الافتراضية
          </button>
          <button
            type="button"
            className="lm-primary-btn"
            onClick={onClose}
          >
            تم
          </button>
        </div>
      </div>
    </div>
  )
}
