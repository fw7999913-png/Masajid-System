import { useEffect, useRef, useState } from 'react'
import { MAX_CUSTOM_ITEM_TEXT } from '../../../../shared/v17Customization'
import type { V17FormItem, V17ItemData } from '../../../../shared/forms'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  detectRepeatableColumnSeries,
  formatShortMonthDay,
  getMultiDaySummary,
  resolveSubfieldColumns,
  resolveSubfieldEntryRowCount,
  type IndexedPdfPhoto,
} from '../domain/v17FormState'

export const ITEM_NOTE_MAX = 300
export const SUBFIELD_MAX = 40

function autoResizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${Math.max(40, el.scrollHeight)}px`
}

function CharCounter({ value, max }: { value: string; max: number }) {
  const len = value.length
  const threshold = Math.floor(max * 0.8)
  if (len < threshold) return null
  const isAtMax = len >= max
  return (
    <span
      className={`fe-char-counter${isAtMax ? ' is-max' : ''}`}
      dir="ltr"
      aria-live="polite"
    >
      {len} / {max}
    </span>
  )
}

export function V17ItemEditorCard({
  item,
  data,
  photos,
  canEdit,
  isUploading,
  structureEditMode,
  isFirstInSection,
  isLastInSection,
  isDictatingThis,
  onToggleDictation,
  onToggleChecked,
  onChangeNote,
  onChangeSubfield,
  onAddSubfieldColumn,
  onRemoveSubfieldColumn,
  onAddSubfieldEntryRow,
  onRemoveSubfieldEntryRow,
  onAddDay,
  onToggleFixedDay,
  onRemoveDay,
  onEditText,
  onDeleteItem,
  onMoveItem,
  onDragStartItem,
  onDropOnItem,
  onOpenAttachMenu,
  onPreviewPhoto,
  onDeletePhoto,
}: {
  item: V17FormItem
  data: V17ItemData
  photos: readonly IndexedPdfPhoto[]
  canEdit: boolean
  isUploading: boolean
  structureEditMode: boolean
  isFirstInSection: boolean
  isLastInSection: boolean
  isDictatingThis: boolean
  onToggleDictation: () => void
  onToggleChecked: () => void
  onChangeNote: (val: string) => void
  onChangeSubfield: (cellKey: string, val: string) => void
  onAddSubfieldColumn: () => void
  onRemoveSubfieldColumn: (colIdx: number) => void
  onAddSubfieldEntryRow: () => void
  onRemoveSubfieldEntryRow: (rowIdx: number) => void
  onAddDay: () => void
  onToggleFixedDay: (dayId: string) => void
  onRemoveDay: (dayId: string) => void
  onEditText: (text: string) => void
  onDeleteItem: () => void
  onMoveItem: (delta: -1 | 1) => void
  onDragStartItem: () => void
  onDropOnItem: () => void
  onOpenAttachMenu: () => void
  onPreviewPhoto: (photo: IndexedPdfPhoto) => void
  onDeletePhoto: (photo: IndexedPdfPhoto) => void
}) {
  const hasNote = data.note.trim().length > 0
  const [noteExpanded, setNoteExpanded] = useState(hasNote)
  const [dragOver, setDragOver] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  const isFixedDays = item.itemType === 'multi_day' && Boolean(item.dayLabels && item.dayLabels.length > 0)
  const multiSummary = item.itemType === 'multi_day' ? getMultiDaySummary(item, data) : null

  // Automatically open note field when dictation starts or note becomes non-empty
  useEffect(() => {
    if (isDictatingThis || hasNote) {
      setNoteExpanded(true)
    }
  }, [isDictatingThis, hasNote])

  const showNoteBox = noteExpanded || hasNote || isDictatingThis

  return (
    <article
      className={`fe-item-row${data.checked ? ' is-checked' : ''}${structureEditMode ? ' is-struct-edit' : ''}${dragOver ? ' is-drag-over' : ''}`}
      draggable={structureEditMode && canEdit}
      onDragStart={(e) => {
        if (!structureEditMode || !canEdit) return
        e.dataTransfer.effectAllowed = 'move'
        onDragStartItem()
      }}
      onDragOver={(e) => {
        if (!structureEditMode || !canEdit) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!structureEditMode || !canEdit) return
        e.preventDefault()
        setDragOver(false)
        onDropOnItem()
      }}
    >
      {/* Clean Mobile-First Single Row: Big Check Circle | Full Item Text | Compact Note / Mic / Camera Icons */}
      <div className="fe-item-main-row">
        {structureEditMode && canEdit ? (
          <span className="fe-drag-handle" aria-hidden="true" title="اسحب لإعادة الترتيب">
            <Icon name="grip" />
          </span>
        ) : (
          <button
            type="button"
            className={`fe-check-circle${data.checked ? ' is-checked' : ''}`}
            aria-label={`مطابقة البند ${item.number}: ${item.text}`}
            aria-pressed={data.checked}
            disabled={!canEdit}
            onClick={onToggleChecked}
          >
            {data.checked ? <Icon name="check" /> : null}
          </button>
        )}

        <div className="fe-item-text-col">
          {structureEditMode && canEdit ? (
            <div className="fe-struct-item-editor">
              <span className="fe-item-num-inline">{formatNumber(item.number)}</span>
              <textarea
                className="fe-struct-text-input"
                aria-label={`تعديل نص البند ${item.number}`}
                value={item.text}
                maxLength={MAX_CUSTOM_ITEM_TEXT}
                rows={2}
                onChange={(e) => onEditText(e.target.value)}
              />
            </div>
          ) : (
            <div
              className="fe-item-text-tap"
              onClick={() => {
                if (canEdit && item.itemType === 'check') onToggleChecked()
              }}
            >
              <span className="fe-item-text-full">{item.text}</span>
            </div>
          )}
        </div>

        {/* Desktop Structure Edit Controls ONLY when structureEditMode is ON (hidden on mobile) */}
        {structureEditMode && canEdit ? (
          <div className="fe-struct-item-controls">
            <button
              type="button"
              className="fe-icon-square-btn"
              disabled={isFirstInSection}
              aria-label={`نقل البند ${item.number} للأعلى`}
              onClick={() => onMoveItem(-1)}
            >
              <Icon name="arrowUp" />
            </button>
            <button
              type="button"
              className="fe-icon-square-btn"
              disabled={isLastInSection}
              aria-label={`نقل البند ${item.number} للأسفل`}
              onClick={() => onMoveItem(1)}
            >
              <Icon name="arrowDown" />
            </button>
            <button
              type="button"
              className="fe-icon-square-btn fe-icon-square-btn--danger"
              aria-label={`حذف البند ${item.number}`}
              onClick={onDeleteItem}
            >
              <Icon name="trash" />
            </button>
          </div>
        ) : (
          <div className="fe-item-quick-icons">
            <button
              type="button"
              className={`fe-quick-icon-btn${hasNote ? ' has-note' : ''}${showNoteBox ? ' is-open' : ''}`}
              aria-label={`ملاحظة البند ${item.number}`}
              aria-expanded={showNoteBox}
              onClick={() => {
                setNoteExpanded((prev) => {
                  const next = !prev
                  if (next) {
                    window.setTimeout(() => noteRef.current?.focus(), 40)
                  }
                  return next
                })
              }}
            >
              <Icon name="message" />
              {hasNote && <span className="fe-dot-badge fe-dot-badge--amber" aria-hidden="true" />}
            </button>

            {canEdit && (
              <button
                type="button"
                className={`fe-quick-icon-btn${isDictatingThis ? ' is-listening' : ''}`}
                aria-label={isDictatingThis ? `إيقاف الإملاء الصوتي للبند ${item.number}` : `إملاء صوتي لملاحظة البند ${item.number}`}
                aria-pressed={isDictatingThis}
                onClick={() => {
                  setNoteExpanded(true)
                  onToggleDictation()
                }}
              >
                <Icon name="mic" />
                {isDictatingThis && <span className="fe-listening-pulse" aria-hidden="true" />}
              </button>
            )}

            <button
              type="button"
              className={`fe-quick-icon-btn${photos.length > 0 ? ' has-photos' : ''}`}
              disabled={isUploading || (!canEdit && photos.length === 0)}
              aria-label={`إرفاق أو عرض صور البند ${item.number}`}
              onClick={() => {
                if (canEdit) onOpenAttachMenu()
                else if (photos[0]) onPreviewPhoto(photos[0])
              }}
            >
              <Icon name="camera" />
              {photos.length > 0 && (
                <span className="fe-count-badge">{formatNumber(photos.length)}</span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Multi-Day Curing Tracker Box (preserved per batch) */}
      {!structureEditMode && item.itemType === 'multi_day' && multiSummary && (
        <div className="fe-multiday-box">
          <div className="fe-multiday-top">
            <span className="fe-multiday-label">{multiSummary.statusText}</span>

            {canEdit && (
              <div className="fe-multiday-actions">
                <button
                  type="button"
                  className="fe-day-add-btn"
                  onClick={onAddDay}
                >
                  {isFixedDays ? '+ تسجيل يوم إضافي' : '+ تسجيل يوم'}
                </button>
                {!isFixedDays && (
                  <button
                    type="button"
                    className={`fe-day-complete-btn${data.checked ? ' is-done' : ''}`}
                    aria-pressed={data.checked}
                    onClick={onToggleChecked}
                  >
                    {data.checked ? '✓ تم اعتماد الاكتمال' : 'اعتماد الاكتمال'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="fe-days-chips">
            {(data.days ?? []).length === 0 && (
              <span className="fe-days-empty-hint">
                اضغط «+ تسجيل يوم» لتسجيل كل يوم رش بتاريخه دون تقييد بعدد مسبق.
              </span>
            )}
            {(data.days ?? []).map((day, idx) => {
              const isPredefinedSlot = isFixedDays && idx < (item.dayLabels?.length ?? 0)
              if (isPredefinedSlot) {
                return (
                  <button
                    key={day.id}
                    type="button"
                    className={`fe-day-chip fe-day-chip--fixed${day.done ? ' is-done' : ''}`}
                    aria-pressed={day.done}
                    disabled={!canEdit}
                    onClick={() => onToggleFixedDay(day.id)}
                  >
                    <span className="fe-day-chip-mark">{day.done ? '✓' : '○'}</span>
                    <span>{day.label}</span>
                    {day.done && day.date && (
                      <span className="fe-day-chip-date" dir="ltr">({formatShortMonthDay(day.date)})</span>
                    )}
                  </button>
                )
              }
              return (
                <span key={day.id} className="fe-day-chip is-done">
                  <span className="fe-day-chip-mark">✓</span>
                  <span>{day.label}</span>
                  {day.date && (
                    <span className="fe-day-chip-date" dir="ltr">({formatShortMonthDay(day.date)})</span>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      className="fe-day-chip-del"
                      aria-label={`حذف ${day.label}`}
                      onClick={() => onRemoveDay(day.id)}
                    >
                      ×
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        </div>
      )}

      {/* Subfields Input Grid / Matrix Table (Tests & Measurements — preserved per batch) */}
      {!structureEditMode && item.itemType === 'subfields' && item.columns && item.columns.length > 0 && (
        <V17SubfieldsEditor
          item={item}
          data={data}
          canEdit={canEdit}
          onChange={onChangeSubfield}
          onAddColumn={onAddSubfieldColumn}
          onRemoveColumn={onRemoveSubfieldColumn}
          onAddEntryRow={onAddSubfieldEntryRow}
          onRemoveEntryRow={onRemoveSubfieldEntryRow}
        />
      )}

      {/* Notes Box — Hidden by default; opens ONLY when note exists or Note/Mic icon clicked */}
      {!structureEditMode && showNoteBox && (
        <div className="fe-item-note-drawer">
          <div className="fe-item-note-input-wrap">
            <textarea
              ref={noteRef}
              rows={2}
              maxLength={ITEM_NOTE_MAX}
              className="fe-item-note-input"
              aria-label={`ملاحظات البند ${item.number}`}
              placeholder={item.noteTemplate || 'اكتب ملاحظة البند أو استخدم الميكروفون للإملاء الصوتي…'}
              disabled={!canEdit}
              value={data.note}
              onChange={(e) => {
                autoResizeTextarea(e.currentTarget)
                onChangeNote(e.target.value.slice(0, ITEM_NOTE_MAX))
              }}
            />
            {canEdit && (
              <button
                type="button"
                className={`fe-inline-mic-btn${isDictatingThis ? ' is-listening' : ''}`}
                aria-label={isDictatingThis ? 'إيقاف الإملاء الصوتي' : 'إملاء صوتي بالعربية'}
                aria-pressed={isDictatingThis}
                onClick={onToggleDictation}
              >
                <Icon name="mic" />
                <span>{isDictatingThis ? 'جارٍ الاستماع…' : 'إملاء'}</span>
              </button>
            )}
          </div>
          <CharCounter value={data.note} max={ITEM_NOTE_MAX} />
        </div>
      )}

      {/* Compact Sequential Thumbnails Strip */}
      {!structureEditMode && photos.length > 0 && (
        <div className="fe-thumb-strip" aria-label={`صور البند ${item.number}`}>
          {photos.map((photo) => (
            <div key={photo.photoKey} className="fe-thumb-card">
              <button
                type="button"
                className="fe-thumb-btn"
                onClick={() => onPreviewPhoto(photo)}
                title={`${photo.codeLabel} — ${photo.caption}`}
              >
                <img src={photo.imageUrl} alt={photo.caption} loading="lazy" />
                <span className="fe-thumb-badge">{photo.codeLabel}</span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  className="fe-thumb-del"
                  aria-label={`حذف ${photo.codeLabel}`}
                  onClick={() => onDeletePhoto(photo)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </article>
  )
}

function V17SubfieldsEditor({
  item,
  data,
  canEdit,
  onChange,
  onAddColumn,
  onRemoveColumn,
  onAddEntryRow,
  onRemoveEntryRow,
}: {
  item: V17FormItem
  data: V17ItemData
  canEdit: boolean
  onChange: (cellKey: string, val: string) => void
  onAddColumn: () => void
  onRemoveColumn: (colIdx: number) => void
  onAddEntryRow: () => void
  onRemoveEntryRow: (rowIdx: number) => void
}) {
  const baseColsLen = item.columns?.length ?? 0
  const cols = resolveSubfieldColumns(item, data)
  const values = data.subfields ?? {}
  const columnSeries = detectRepeatableColumnSeries(item.columns)

  if (item.subRows && item.subRows.length > 0) {
    return (
      <div className="fe-subfields-block">
        <div className="fe-subtable-scroll">
          <table className="fe-subtable">
            <thead>
              <tr>
                <th className="fe-subtable-corner">العنصر</th>
                {cols.map((col, ci) => {
                  const isAdded = ci >= baseColsLen
                  return (
                    <th key={ci}>
                      <div className="fe-subtable-th-inner">
                        <span>{col}</span>
                        {isAdded && canEdit && (
                          <button
                            type="button"
                            className="fe-subfield-del-btn"
                            aria-label={`حذف ${col}`}
                            title={`حذف ${col}`}
                            onClick={() => onRemoveColumn(ci)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {item.subRows.map((rowLabel, ri) => (
                <tr key={ri}>
                  <th scope="row" className="fe-subtable-rowhead">{rowLabel}</th>
                  {cols.map((col, ci) => {
                    const key = `r${ri}_c${ci}`
                    const cellVal = values[key] ?? ''
                    return (
                      <td key={ci}>
                        <div className="fe-field-count-wrap">
                          <input
                            type="text"
                            maxLength={SUBFIELD_MAX}
                            className="fe-subtable-input"
                            aria-label={`${item.text} — ${rowLabel} — ${col}`}
                            placeholder="—"
                            disabled={!canEdit}
                            value={cellVal}
                            onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                          />
                          <CharCounter value={cellVal} max={SUBFIELD_MAX} />
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {columnSeries && canEdit && (
          <div className="fe-subfield-actions">
            <button
              type="button"
              className="fe-subfield-add-btn"
              onClick={onAddColumn}
            >
              {columnSeries.addButtonLabel}
            </button>
          </div>
        )}
      </div>
    )
  }

  if (item.entryRows && item.entryRows > 0) {
    const baseEntryRows = item.entryRows
    const totalRows = resolveSubfieldEntryRowCount(item, data)
    const hasAddedRows = totalRows > baseEntryRows
    return (
      <div className="fe-subfields-block">
        <div className="fe-subtable-scroll">
          <table className="fe-subtable">
            <thead>
              <tr>
                {cols.map((col, ci) => (
                  <th key={ci}>{col}</th>
                ))}
                {hasAddedRows && canEdit && (
                  <th className="fe-subtable-act-col" aria-label="حذف صف" />
                )}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: totalRows }, (_, ri) => {
                const isAddedRow = ri >= baseEntryRows
                return (
                  <tr key={ri}>
                    {cols.map((col, ci) => {
                      const key = `r${ri}_c${ci}`
                      const cellVal = values[key] ?? ''
                      return (
                        <td key={ci}>
                          <div className="fe-field-count-wrap">
                            <input
                              type="text"
                              maxLength={SUBFIELD_MAX}
                              className="fe-subtable-input"
                              aria-label={`${item.text} — صف ${ri + 1} — ${col}`}
                              placeholder={ci === 0 ? String(ri + 1) : 'أدخل القيمة…'}
                              disabled={!canEdit}
                              value={cellVal}
                              onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                            />
                            <CharCounter value={cellVal} max={SUBFIELD_MAX} />
                          </div>
                        </td>
                      )
                    })}
                    {hasAddedRows && canEdit && (
                      <td className="fe-subtable-act-cell">
                        {isAddedRow && (
                          <button
                            type="button"
                            className="fe-subfield-del-btn"
                            aria-label={`حذف الصف ${ri + 1}`}
                            title={`حذف الصف ${ri + 1}`}
                            onClick={() => onRemoveEntryRow(ri)}
                          >
                            ×
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <div className="fe-subfield-actions">
            <button
              type="button"
              className="fe-subfield-add-btn"
              onClick={onAddEntryRow}
            >
              + إضافة صف
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="fe-subfields-block">
      <div className="fe-subcards-grid">
        {cols.map((col, ci) => {
          const key = `r0_c${ci}`
          const cellVal = values[key] ?? ''
          const isAdded = ci >= baseColsLen
          return (
            <div key={ci} className="fe-subcard">
              <div className="fe-subcard-head">
                <span className="fe-subcard-label">{col}</span>
                {isAdded && canEdit && (
                  <button
                    type="button"
                    className="fe-subfield-del-btn"
                    aria-label={`حذف ${col}`}
                    title={`حذف ${col}`}
                    onClick={() => onRemoveColumn(ci)}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="fe-field-count-wrap">
                <input
                  type="text"
                  maxLength={SUBFIELD_MAX}
                  className="fe-subcard-input"
                  aria-label={`${item.text} — ${col}`}
                  placeholder="أدخل القيمة…"
                  disabled={!canEdit}
                  value={cellVal}
                  onChange={(e) => onChange(key, e.target.value.slice(0, SUBFIELD_MAX))}
                />
                <CharCounter value={cellVal} max={SUBFIELD_MAX} />
              </div>
            </div>
          )
        })}
      </div>
      {columnSeries && canEdit && (
        <div className="fe-subfield-actions">
          <button
            type="button"
            className="fe-subfield-add-btn"
            onClick={onAddColumn}
          >
            {columnSeries.addButtonLabel}
          </button>
        </div>
      )}
    </div>
  )
}
