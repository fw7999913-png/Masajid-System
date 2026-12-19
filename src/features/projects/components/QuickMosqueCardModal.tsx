import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Project } from '../domain/project'
import {
  loadQuickMosqueCardData,
  saveQuickMosqueCardData,
  type QuickMosqueCardData,
  type QuickMosqueNote,
} from '../data/quickMosqueCardStore'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'

export function QuickMosqueCardModal({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const [data, setData] = useState<QuickMosqueCardData>(() => loadQuickMosqueCardData(project.id))
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<QuickMosqueCardData>(() => loadQuickMosqueCardData(project.id))
  const [newNoteText, setNewNoteText] = useState('')
  const [addingNote, setAddingNote] = useState(false)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const loaded = loadQuickMosqueCardData(project.id)
    setData(loaded)
    setDraft(loaded)
    setEditing(false)
    setAddingNote(false)
    setNewNoteText('')
  }, [project.id])

  useEffect(() => {
    closeBtnRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  function persist(next: QuickMosqueCardData) {
    setData(next)
    setDraft(next)
    saveQuickMosqueCardData(project.id, next)
  }

  function handleSaveDetails(event: FormEvent) {
    event.preventDefault()
    persist({
      ...data,
      caretakerName: draft.caretakerName.trim(),
      caretakerPhone: draft.caretakerPhone.trim(),
      electricityMeterNumber: draft.electricityMeterNumber.trim(),
      electricalPanelLocation: draft.electricalPanelLocation.trim(),
      acType: draft.acType.trim(),
    })
    setEditing(false)
  }

  function handleAddNote(event: FormEvent) {
    event.preventDefault()
    const clean = newNoteText.trim()
    if (!clean) return
    const note: QuickMosqueNote = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: clean,
      done: false,
      createdAt: new Date().toISOString(),
    }
    persist({ ...data, notes: [note, ...data.notes] })
    setNewNoteText('')
    setAddingNote(false)
  }

  function handleToggleNote(noteId: string) {
    persist({
      ...data,
      notes: data.notes.map((n) => (n.id === noteId ? { ...n, done: !n.done } : n)),
    })
  }

  function handleDeleteNote(noteId: string) {
    persist({
      ...data,
      notes: data.notes.filter((n) => n.id !== noteId),
    })
  }

  const remainingNotesCount = data.notes.filter((n) => !n.done).length
  const mosqueTitle = project.mosqueName.trim() || project.name

  return (
    <div
      className="qmc-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="qmc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-mosque-card-title"
      >
        {/* Dark Emerald Header matching Reference Image 2 */}
        <header className="qmc-header">
          <div className="qmc-header-titles">
            <span className="qmc-eyebrow">بطاقة المسجد السريعة</span>
            <h2 id="quick-mosque-card-title">{mosqueTitle}</h2>
          </div>

          <div className="qmc-header-actions">
            <button
              type="button"
              className="qmc-edit-toggle"
              onClick={() => {
                if (editing) {
                  setDraft(data)
                  setEditing(false)
                } else {
                  setDraft(data)
                  setEditing(true)
                }
              }}
            >
              <Icon name="pen" />
              <span>{editing ? 'إلغاء' : 'تعديل'}</span>
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              className="qmc-close-btn"
              aria-label="إغلاق بطاقة المسجد السريعة"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>
        </header>

        {/* White Modal Content */}
        <div className="qmc-body">
          {editing ? (
            <form className="qmc-edit-form" onSubmit={handleSaveDetails}>
              <div className="qmc-row-two">
                <div className="qmc-card qmc-card--edit">
                  <span className="qmc-label">المسؤول / الحارس</span>
                  <div className="qmc-edit-pair">
                    <input
                      type="text"
                      aria-label="اسم المسؤول أو الحارس"
                      placeholder="اسم المسؤول / الحارس"
                      value={draft.caretakerName}
                      onChange={(e) => setDraft({ ...draft, caretakerName: e.target.value })}
                    />
                    <input
                      type="tel"
                      dir="ltr"
                      aria-label="رقم جوال المسؤول أو الحارس"
                      placeholder="05XXXXXXXX"
                      value={draft.caretakerPhone}
                      onChange={(e) => setDraft({ ...draft, caretakerPhone: e.target.value })}
                    />
                  </div>
                </div>

                <div className="qmc-card qmc-card--edit">
                  <label className="qmc-label" htmlFor="qmc-meter">رقم عداد الكهرباء</label>
                  <input
                    id="qmc-meter"
                    type="text"
                    dir="ltr"
                    placeholder="أدخل رقم العداد"
                    value={draft.electricityMeterNumber}
                    onChange={(e) => setDraft({ ...draft, electricityMeterNumber: e.target.value })}
                  />
                </div>
              </div>

              <div className="qmc-card qmc-card--edit">
                <label className="qmc-label" htmlFor="qmc-panel">موقع لوحة الكهرباء</label>
                <input
                  id="qmc-panel"
                  type="text"
                  placeholder="مثال: القبو الشرقي — مفتاح لدى الحارس"
                  value={draft.electricalPanelLocation}
                  onChange={(e) => setDraft({ ...draft, electricalPanelLocation: e.target.value })}
                />
              </div>

              <div className="qmc-card qmc-card--edit">
                <label className="qmc-label" htmlFor="qmc-ac">نوع التكييف بالمسجد</label>
                <input
                  id="qmc-ac"
                  type="text"
                  placeholder="مثال: 24 وحدة كاسيت سقفي"
                  value={draft.acType}
                  onChange={(e) => setDraft({ ...draft, acType: e.target.value })}
                />
              </div>

              <div className="qmc-edit-actions">
                <button type="submit" className="qmc-btn-save">حفظ البيانات</button>
                <button
                  type="button"
                  className="qmc-btn-cancel"
                  onClick={() => {
                    setDraft(data)
                    setEditing(false)
                  }}
                >
                  إلغاء
                </button>
              </div>
            </form>
          ) : (
            <div className="qmc-info-stack">
              <div className="qmc-row-two">
                <div className="qmc-card">
                  <span className="qmc-label">المسؤول / الحارس</span>
                  <div className="qmc-caretaker-row">
                    <strong className={data.caretakerName ? 'qmc-value' : 'qmc-value qmc-value--empty'}>
                      {data.caretakerName || 'غير مسجل'}
                    </strong>
                    {data.caretakerPhone && (
                      <a className="qmc-phone" dir="ltr" href={`tel:${data.caretakerPhone}`}>
                        {data.caretakerPhone}
                      </a>
                    )}
                  </div>
                </div>

                <div className="qmc-card">
                  <span className="qmc-label">رقم عداد الكهرباء</span>
                  <strong
                    className={data.electricityMeterNumber ? 'qmc-value qmc-value--ltr' : 'qmc-value qmc-value--empty'}
                    dir={data.electricityMeterNumber ? 'ltr' : undefined}
                  >
                    {data.electricityMeterNumber || 'غير مسجل'}
                  </strong>
                </div>
              </div>

              <div className="qmc-card">
                <span className="qmc-label">موقع لوحة الكهرباء</span>
                <p className={data.electricalPanelLocation ? 'qmc-text-value' : 'qmc-text-value qmc-value--empty'}>
                  {data.electricalPanelLocation || 'غير مسجل'}
                </p>
              </div>

              <div className="qmc-card">
                <span className="qmc-label">نوع التكييف بالمسجد</span>
                <p className={data.acType ? 'qmc-text-value' : 'qmc-text-value qmc-value--empty'}>
                  {data.acType || 'غير مسجل'}
                </p>
              </div>
            </div>
          )}

          <hr className="qmc-divider" />

          {/* Site Reminder Notes Section matching Reference Image 2 */}
          <section className="qmc-notes-section" aria-label="الملاحظات التذكيرية للموقع">
            <div className="qmc-notes-header">
              <h3>الملاحظات التذكيرية للموقع</h3>
              <div className="qmc-notes-meta">
                <span className="qmc-notes-count">{formatNumber(remainingNotesCount)} متبقية</span>
                <button
                  type="button"
                  className="qmc-add-note-trigger"
                  onClick={() => setAddingNote((prev) => !prev)}
                >
                  <Icon name="plus" />
                  <span>{addingNote ? 'إغلاق' : 'إضافة ملاحظة'}</span>
                </button>
              </div>
            </div>

            {addingNote && (
              <form className="qmc-note-form" onSubmit={handleAddNote}>
                <input
                  type="text"
                  aria-label="نص الملاحظة التذكيرية"
                  placeholder="اكتب ملاحظة تذكيرية للموقع..."
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="qmc-note-submit" disabled={!newNoteText.trim()}>
                  حفظ
                </button>
              </form>
            )}

            {data.notes.length === 0 ? (
              <p className="qmc-notes-empty">لا توجد ملاحظات مسجلة لهذا المسجد.</p>
            ) : (
              <ul className="qmc-notes-list">
                {data.notes.map((note) => (
                  <li key={note.id} className={`qmc-note-item${note.done ? ' is-done' : ''}`}>
                    <label className="qmc-note-check">
                      <input
                        type="checkbox"
                        checked={note.done}
                        onChange={() => handleToggleNote(note.id)}
                      />
                      <span>{note.text}</span>
                    </label>
                    <button
                      type="button"
                      className="qmc-note-delete"
                      aria-label="حذف الملاحظة"
                      onClick={() => handleDeleteNote(note.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
