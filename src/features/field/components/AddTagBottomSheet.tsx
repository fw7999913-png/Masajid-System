// Bottom Sheet matching Reference Image 2: "إضافة وسم جديد" (0 emojis).
import { useEffect, useRef } from 'react'
import { IconCheck, IconClose } from './FieldIcons'

export interface AddTagBottomSheetProps {
  open: boolean
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onClose: () => void
}

export function AddTagBottomSheet({
  open,
  value,
  onChange,
  onSubmit,
  onClose,
}: AddTagBottomSheetProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [open])

  if (!open) return null

  return (
    <div
      className="iv-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="iv-add-tag-title"
      onClick={onClose}
    >
      <div
        className="iv-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="iv-sheet-handle" aria-hidden="true" />

        <div className="iv-sheet-head">
          <h2 id="iv-add-tag-title" className="iv-sheet-title">
            إضافة وسم جديد
          </h2>
          <button
            type="button"
            className="iv-sheet-close"
            aria-label="إغلاق"
            onClick={onClose}
          >
            <IconClose size={18} />
          </button>
        </div>

        <form
          className="iv-sheet-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (value.trim()) onSubmit()
          }}
        >
          <input
            ref={inputRef}
            type="text"
            maxLength={60}
            className="iv-sheet-input"
            aria-label="اسم الوسم الجديد"
            placeholder="مثال: البلاط، العزل المائي، التكييف..."
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />

          <button
            type="submit"
            className="iv-sheet-primary-btn"
            disabled={!value.trim()}
          >
            <IconCheck size={18} />
            <span>إضافة الوسم</span>
          </button>
        </form>
      </div>
    </div>
  )
}
