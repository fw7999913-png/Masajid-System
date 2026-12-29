import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  getInventoryErrorMessage,
  updateInventoryOperation,
} from '../api/inventoryApi'
import {
  formatInvNumber,
  INV_FORM_TEMPLATES,
  type InvCreateOperationLinePayload,
  type InvItemDto,
  type InvOperationDto,
} from '../domain/contracts'
import type { InvCategory, InvDispenseScope } from '../domain/types'
import { InvIcon } from './InvIcons'

interface EditDraftLine {
  uid: string
  existingId: string | null
  isCustom: boolean
  categoryCode: string
  itemId: string
  customItemName: string
  quantity: string
  unit: string
  notes: string
}

let editLineSeq = 1
function nextUid(): string {
  editLineSeq += 1
  return `edit-line-${editLineSeq}`
}

function buildInitialLines(op: InvOperationDto, fallbackCategoryCode: string): EditDraftLine[] {
  if (op.items.length === 0) {
    return [
      {
        uid: nextUid(),
        existingId: null,
        isCustom: false,
        categoryCode: fallbackCategoryCode,
        itemId: '',
        customItemName: '',
        quantity: '1',
        unit: 'عدد',
        notes: '',
      },
    ]
  }
  return op.items.map((line) => ({
    uid: nextUid(),
    existingId: line.id,
    isCustom: line.isCustomItem,
    categoryCode: line.categoryCode ?? fallbackCategoryCode,
    itemId: line.itemId ?? '',
    customItemName: line.customItemName ?? '',
    quantity: String(line.quantity),
    unit: line.unit || 'عدد',
    notes: line.notes ?? '',
  }))
}

export function OperationEditModal({
  operation,
  categories,
  items,
  itemsLoading,
  onClose,
  onSaved,
}: {
  operation: InvOperationDto
  categories: InvCategory[]
  items: InvItemDto[]
  itemsLoading: boolean
  onClose: () => void
  onSaved: (updated: InvOperationDto, movedToEditApproval: boolean) => void
}) {
  const defaultCategoryCode = categories[0]?.code ?? ''
  const isDispense = operation.opType === 'dispense'
  const wasApproved = operation.status === 'awaiting_receipt'

  const [dispenseScope, setDispenseScope] = useState<InvDispenseScope>(
    operation.dispenseScope ?? 'internal',
  )
  const [operationDate, setOperationDate] = useState<string>(operation.operationDate ?? '')
  const [mosqueName, setMosqueName] = useState<string>(operation.mosqueName ?? '')
  const [district, setDistrict] = useState<string>(operation.district ?? '')
  const [imamName, setImamName] = useState<string>(operation.imamName ?? '')
  const [imamPhone, setImamPhone] = useState<string>(operation.imamPhone ?? '')
  const [counterpartyName, setCounterpartyName] = useState<string>(
    isDispense ? (operation.receiverName ?? '') : (operation.delivererName ?? ''),
  )
  const [receiverIdNumber, setReceiverIdNumber] = useState<string>(operation.receiverIdNumber ?? '')
  const [registryNumber, setRegistryNumber] = useState<string>(operation.registryNumber ?? '')
  const [formTemplateKey, setFormTemplateKey] = useState<string>(operation.formTemplateKey ?? '')
  const [notes, setNotes] = useState<string>(operation.notes ?? '')
  const [lines, setLines] = useState<EditDraftLine[]>(() =>
    buildInitialLines(operation, defaultCategoryCode),
  )

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, submitting])

  const itemsById = useMemo(() => {
    const map = new Map<string, InvItemDto>()
    for (const item of items) map.set(item.id, item)
    return map
  }, [items])

  const itemsByCategory = useMemo(() => {
    const map = new Map<string, InvItemDto[]>()
    for (const item of items) {
      const list = map.get(item.categoryCode) ?? []
      list.push(item)
      map.set(item.categoryCode, list)
    }
    return map
  }, [items])

  const isExternal = isDispense && dispenseScope === 'external'
  const isInternal = isDispense && dispenseScope === 'internal'

  const lockedAutoName = isDispense
    ? (operation.delivererName || operation.createdByName || '—')
    : (operation.receiverName || operation.createdByName || '—')

  const handleScopeChange = useCallback((nextScope: InvDispenseScope) => {
    setDispenseScope(nextScope)
    setError('')
    if (nextScope === 'internal') {
      setLines((prev) =>
        prev.map((l) =>
          l.isCustom ? { ...l, isCustom: false, customItemName: '', itemId: '' } : l,
        ),
      )
    }
  }, [])

  const updateLine = useCallback((uid: string, patch: Partial<EditDraftLine>) => {
    setLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)))
  }, [])

  const addLine = useCallback(() => {
    setLines((prev) => [
      ...prev,
      {
        uid: nextUid(),
        existingId: null,
        isCustom: false,
        categoryCode: defaultCategoryCode,
        itemId: '',
        customItemName: '',
        quantity: '1',
        unit: 'عدد',
        notes: '',
      },
    ])
  }, [defaultCategoryCode])

  const removeLine = useCallback((uid: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.uid !== uid) : prev))
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setError('')

    const preparedLines: InvCreateOperationLinePayload[] = []
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!
      const rowNum = idx + 1
      const qty = Number(line.quantity)
      if (!Number.isFinite(qty) || qty <= 0) {
        setError(`الرجاء إدخال كمية صحيحة أكبر من 0 في البند رقم ${rowNum}.`)
        return
      }

      if (isExternal && line.isCustom) {
        const cleanName = line.customItemName.trim()
        if (!cleanName) {
          setError(`الرجاء كتابة اسم البند الخارجي في السطر رقم ${rowNum}.`)
          return
        }
        preparedLines.push({
          id: line.existingId,
          itemId: null,
          categoryCode: line.categoryCode || null,
          customItemName: cleanName,
          quantity: Number(qty.toFixed(2)),
          unit: line.unit.trim() || 'عدد',
          notes: line.notes.trim() || null,
        })
      } else {
        if (!line.itemId) {
          setError(`الرجاء اختيار الصنف في السطر رقم ${rowNum}.`)
          return
        }
        const matched = itemsById.get(line.itemId)
        preparedLines.push({
          id: line.existingId,
          itemId: line.itemId,
          quantity: Number(qty.toFixed(2)),
          unit: line.unit.trim() || matched?.unit || 'عدد',
          notes: line.notes.trim() || null,
        })
      }
    }

    setSubmitting(true)
    try {
      const updated = await updateInventoryOperation(operation.id, {
        dispenseScope: isDispense ? dispenseScope : null,
        operationDate: operationDate || null,
        mosqueName: mosqueName.trim() || null,
        district: district.trim() || null,
        imamName: imamName.trim() || null,
        imamPhone: imamPhone.trim() || null,
        delivererName: isDispense ? undefined : counterpartyName.trim() || null,
        receiverName: isDispense ? counterpartyName.trim() || null : undefined,
        receiverIdNumber: receiverIdNumber.trim() || null,
        registryNumber: registryNumber.trim() || null,
        formTemplateKey: formTemplateKey || null,
        notes: notes.trim() || null,
        items: preparedLines,
      })

      onSaved(updated, wasApproved && updated.status === 'pending_edit_approval')
    } catch (err) {
      setError(getInventoryErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="inv-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div
        className="inv-modal inv-modal--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-edit-op-title"
      >
        <div className="inv-modal-header">
          <div>
            <h2 id="inv-edit-op-title">
              تعديل الطلب{' '}
              <span className="inv-num inv-ops-code-badge">{operation.operationCode}</span>
            </h2>
          </div>
          <button
            type="button"
            className="inv-modal-close"
            aria-label="إغلاق نافذة التعديل"
            onClick={onClose}
            disabled={submitting}
          >
            <InvIcon name="close" size={18} />
          </button>
        </div>

        <form className="inv-modal-body" onSubmit={handleSubmit} noValidate>
          {wasApproved && (
            <div className="inv-appr-edit-warning" role="alert">
              <InvIcon name="alert" size={20} />
              <div>
                <strong>تنبيه مهم — قاعدة موافقة التعديل</strong>
                <p>أي تعديل بعد القبول سيُعيد الطلب إلى المدير بحالة موافقة تعديل.</p>
              </div>
            </div>
          )}

          {/* Dispense Scope selector for dispense operations */}
          {isDispense && (
            <div className="inv-ops-scope-grid" role="group" aria-label="نطاق الصرف">
              <button
                type="button"
                className={`inv-ops-scope-card${dispenseScope === 'internal' ? ' is-active' : ''}`}
                aria-pressed={dispenseScope === 'internal'}
                onClick={() => handleScopeChange('internal')}
                disabled={submitting}
              >
                <div className="inv-ops-scope-top">
                  <strong>صرف داخلي (من المستودع)</strong>
                  <span className="inv-ops-scope-badge inv-ops-scope-badge--internal">داخلي</span>
                </div>
                <p>يُخصم من المخزون بعد الاعتماد وتأكيد الاستلام.</p>
              </button>

              <button
                type="button"
                className={`inv-ops-scope-card inv-ops-scope-card--external${dispenseScope === 'external' ? ' is-active' : ''}`}
                aria-pressed={dispenseScope === 'external'}
                onClick={() => handleScopeChange('external')}
                disabled={submitting}
              >
                <div className="inv-ops-scope-top">
                  <strong>صرف خارجي (خارج المستودع)</strong>
                  <span className="inv-ops-scope-badge inv-ops-scope-badge--external">خارجي</span>
                </div>
                <p>لا يُخصم من أرصدة المستودع نهائياً.</p>
              </button>
            </div>
          )}

          {/* Metadata Fields */}
          <div className="inv-form-grid">
            <label className="inv-field">
              <span className="inv-ops-label-row">
                <span>
                  {isDispense ? 'اسم المسلِّم (من الجمعية)' : 'اسم المستلم (داخل الجمعية)'}
                </span>
                <span className="inv-ops-auto-badge">
                  <InvIcon name="lock" size={12} />
                  <span>تلقائي من الحساب</span>
                </span>
              </span>
              <input
                type="text"
                className="inv-ops-readonly-input"
                value={lockedAutoName}
                readOnly
                aria-readonly="true"
              />
            </label>

            <label className="inv-field">
              <span>{isDispense ? 'اسم المستلم' : 'اسم المسلِّم / المورّد'}</span>
              <input
                type="text"
                value={counterpartyName}
                onChange={(e) => setCounterpartyName(e.target.value)}
                maxLength={200}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>تاريخ العملية</span>
              <input
                type="date"
                className="inv-num"
                value={operationDate}
                onChange={(e) => setOperationDate(e.target.value)}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>{isDispense ? 'اسم المسجد / الجهة المستفيدة' : 'جهة التوريد / المورّد'}</span>
              <input
                type="text"
                value={mosqueName}
                onChange={(e) => setMosqueName(e.target.value)}
                maxLength={300}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>الحي</span>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                maxLength={200}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>{isDispense ? 'اسم الإمام / المسؤول' : 'اسم المسؤول / المندوب'}</span>
              <input
                type="text"
                value={imamName}
                onChange={(e) => setImamName(e.target.value)}
                maxLength={200}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>جوال الإمام / المستلم</span>
              <input
                type="tel"
                inputMode="tel"
                className="inv-num"
                value={imamPhone}
                onChange={(e) => setImamPhone(e.target.value)}
                maxLength={64}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>رقم الهوية</span>
              <input
                type="text"
                inputMode="numeric"
                className="inv-num"
                value={receiverIdNumber}
                onChange={(e) => setReceiverIdNumber(e.target.value)}
                maxLength={64}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>رقم السجل / الطلب</span>
              <input
                type="text"
                className="inv-num"
                value={registryNumber}
                onChange={(e) => setRegistryNumber(e.target.value)}
                maxLength={64}
                disabled={submitting}
              />
            </label>

            <label className="inv-field">
              <span>المحضر الرسمي المرتبط</span>
              <select
                value={formTemplateKey}
                onChange={(e) => setFormTemplateKey(e.target.value)}
                disabled={submitting}
              >
                <option value="">بدون تحديد محضر</option>
                {INV_FORM_TEMPLATES.map((tpl) => (
                  <option key={tpl.key} value={tpl.key}>
                    {tpl.labelAr}
                  </option>
                ))}
              </select>
            </label>

            <label className="inv-field inv-field--full">
              <span>الملاحظات</span>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
                disabled={submitting}
              />
            </label>
          </div>

          {/* Line Items */}
          <div className="inv-ops-section">
            <div className="inv-ops-section-head">
              <h3 className="inv-ops-section-title">
                <span>بنود العملية ({formatInvNumber(lines.length)})</span>
              </h3>
            </div>

            <div className="inv-ops-lines">
              {lines.map((line, index) => {
                const catItems = line.categoryCode
                  ? (itemsByCategory.get(line.categoryCode) ?? [])
                  : items
                const selectedItem = line.itemId ? itemsById.get(line.itemId) : undefined
                const qtyNum = Number(line.quantity)
                const exceedsStock =
                  isInternal
                  && selectedItem !== undefined
                  && Number.isFinite(qtyNum)
                  && qtyNum > selectedItem.remainingQty

                return (
                  <div
                    key={line.uid}
                    className={`inv-ops-line-card${isExternal ? ' is-external' : ''}`}
                  >
                    <div className="inv-ops-line-head">
                      <span className="inv-ops-line-index">
                        البند <span className="inv-num">#{index + 1}</span>
                      </span>
                      <div className="inv-ops-line-head-actions">
                        {isExternal && (
                          <label className="inv-ops-custom-toggle">
                            <input
                              type="checkbox"
                              checked={line.isCustom}
                              onChange={(e) =>
                                updateLine(line.uid, {
                                  isCustom: e.target.checked,
                                  itemId: e.target.checked ? '' : line.itemId,
                                  customItemName: e.target.checked ? line.customItemName : '',
                                })
                              }
                              disabled={submitting}
                            />
                            <span>بند خارجي حر</span>
                          </label>
                        )}
                        {lines.length > 1 && (
                          <button
                            type="button"
                            className="inv-ops-remove-btn"
                            onClick={() => removeLine(line.uid)}
                            disabled={submitting}
                          >
                            <InvIcon name="trash" size={14} />
                            <span>إزالة</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="inv-ops-line-grid">
                      <label className="inv-field inv-ops-field-cat">
                        <span>القسم</span>
                        <select
                          value={line.categoryCode}
                          onChange={(e) =>
                            updateLine(line.uid, {
                              categoryCode: e.target.value,
                              itemId: '',
                            })
                          }
                          disabled={submitting}
                        >
                          <option value="">كل الأقسام</option>
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.code}>
                              {cat.name_ar}
                            </option>
                          ))}
                        </select>
                      </label>

                      {isExternal && line.isCustom ? (
                        <label className="inv-field inv-ops-field-wide">
                          <span>اسم البند الخارجي</span>
                          <input
                            type="text"
                            value={line.customItemName}
                            onChange={(e) =>
                              updateLine(line.uid, { customItemName: e.target.value })
                            }
                            placeholder="اكتب اسم البند الخارجي…"
                            maxLength={300}
                            disabled={submitting}
                          />
                        </label>
                      ) : (
                        <label className="inv-field inv-ops-field-wide">
                          <span>الصنف</span>
                          <select
                            value={line.itemId}
                            onChange={(e) => {
                              const nextId = e.target.value
                              const matched = itemsById.get(nextId)
                              updateLine(line.uid, {
                                itemId: nextId,
                                categoryCode: matched?.categoryCode ?? line.categoryCode,
                                unit: matched?.unit ?? line.unit,
                              })
                            }}
                            disabled={submitting || itemsLoading}
                          >
                            <option value="">
                              {itemsLoading ? 'جارٍ تحميل الأصناف…' : 'اختر الصنف…'}
                            </option>
                            {catItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.nameAr} (المتبقي: {formatInvNumber(it.remainingQty)} {it.unit})
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <label className="inv-field">
                        <span>الكمية</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0.01"
                          className="inv-num"
                          value={line.quantity}
                          onChange={(e) => updateLine(line.uid, { quantity: e.target.value })}
                          disabled={submitting}
                        />
                      </label>

                      <label className="inv-field">
                        <span>الوحدة</span>
                        <input
                          type="text"
                          value={line.unit}
                          onChange={(e) => updateLine(line.uid, { unit: e.target.value })}
                          maxLength={64}
                          disabled={submitting}
                        />
                      </label>
                    </div>

                    {selectedItem && (
                      <div className="inv-ops-line-meta">
                        <span>
                          الرصيد المتاح حالياً:{' '}
                          <strong className="inv-num">
                            {formatInvNumber(selectedItem.remainingQty)}
                          </strong>{' '}
                          {selectedItem.unit}
                        </span>
                        {exceedsStock && (
                          <span className="inv-ops-stock-warn">
                            <InvIcon name="alert" size={13} />
                            <span>الكمية أكبر من المتاح حالياً (سيُفحص الرصيد عند تأكيد الاستلام)</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <button
              type="button"
              className="inv-ops-add-row-btn"
              onClick={addLine}
              disabled={submitting || lines.length >= 100}
            >
              <InvIcon name="plus" size={16} />
              <span>إضافة بند آخر تحته</span>
            </button>
          </div>

          {error && (
            <div className="inv-form-error" role="alert">
              {error}
            </div>
          )}

          <div className="inv-modal-footer">
            <button
              type="button"
              className="inv-btn inv-btn--outline"
              onClick={onClose}
              disabled={submitting}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="inv-btn inv-btn--primary"
              disabled={submitting}
            >
              <InvIcon name="check" size={17} />
              <span>
                {submitting
                  ? 'جارٍ الحفظ…'
                  : wasApproved
                    ? 'حفظ وإعادة للمدير (موافقة تعديل)'
                    : 'حفظ التعديلات'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
