import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createInventoryOperation,
  fetchInventoryItems,
  fetchInventoryOperations,
  getInventoryAttachmentFileUrl,
  getInventoryErrorMessage,
  uploadInventoryAttachment,
} from '../api/inventoryApi'
import {
  formatInvFileSize,
  formatInvNumber,
  INV_FORM_TEMPLATES,
  INV_OPERATION_STATUS_LABELS,
  type InvBootstrapResponse,
  type InvCreateOperationLinePayload,
  type InvItemDto,
  type InvOperationDto,
} from '../domain/contracts'
import type { InvAttachmentType, InvDispenseScope, InvOpType } from '../domain/types'
import { InvIcon } from './InvIcons'

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024 // 10 MB
const ALLOWED_MIME_SET = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])
const ALLOWED_EXT_REGEX = /\.(jpe?g|png|webp|pdf)$/i

interface DraftLine {
  uid: string
  isCustom: boolean
  categoryCode: string
  itemId: string
  customItemName: string
  quantity: string
  unit: string
  notes: string
}

interface QueuedAttachment {
  uid: string
  file: File
  attachmentType: InvAttachmentType
}

interface FailedUpload {
  uid: string
  file: File
  attachmentType: InvAttachmentType
  errorMessage: string
}

interface SubmissionSuccess {
  operation: InvOperationDto
  uploadedCount: number
  failedUploads: FailedUpload[]
}

function todayIsoDate(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

let lineUidSeq = 1
function createEmptyLine(defaultCategoryCode = ''): DraftLine {
  lineUidSeq += 1
  return {
    uid: `line-${lineUidSeq}`,
    isCustom: false,
    categoryCode: defaultCategoryCode,
    itemId: '',
    customItemName: '',
    quantity: '1',
    unit: 'عدد',
    notes: '',
  }
}

export function OperationsView({
  bootstrap,
  onOperationCreated,
}: {
  bootstrap: InvBootstrapResponse
  onOperationCreated?: () => void
}) {
  const { user, activeYear, categories } = bootstrap
  const yearNumber = activeYear?.year_number ?? 2026
  const isYearClosed = Boolean(activeYear?.is_closed)
  const canCreate = user.permissions.canCreateOperations && !isYearClosed

  // Operation mode & scope
  const [opType, setOpType] = useState<InvOpType>('dispense')
  const [dispenseScope, setDispenseScope] = useState<InvDispenseScope>('internal')

  // Operation details
  const [operationDate, setOperationDate] = useState<string>(() => todayIsoDate())
  const [mosqueName, setMosqueName] = useState<string>('')
  const [district, setDistrict] = useState<string>('')
  const [imamName, setImamName] = useState<string>('')
  const [imamPhone, setImamPhone] = useState<string>('')
  const [counterpartyName, setCounterpartyName] = useState<string>('') // receiverName for dispense, delivererName for supply
  const [receiverIdNumber, setReceiverIdNumber] = useState<string>('')
  const [registryNumber, setRegistryNumber] = useState<string>('')
  const [formTemplateKey, setFormTemplateKey] = useState<string>('')
  const [notes, setNotes] = useState<string>('')

  // Line items
  const defaultCategoryCode = categories[0]?.code ?? ''
  const [lines, setLines] = useState<DraftLine[]>(() => [createEmptyLine(defaultCategoryCode)])

  // Queued attachments
  const [queuedFiles, setQueuedFiles] = useState<QueuedAttachment[]>([])
  const [fileError, setFileError] = useState<string>('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Inventory items lookup for the active year
  const [items, setItems] = useState<InvItemDto[]>([])
  const [itemsLoading, setItemsLoading] = useState<boolean>(true)
  const [itemsError, setItemsError] = useState<string>('')

  // Submission state
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [submitError, setSubmitError] = useState<string>('')
  const [successInfo, setSuccessInfo] = useState<SubmissionSuccess | null>(null)
  const [retryingUploadUid, setRetryingUploadUid] = useState<string | null>(null)

  // Recent operations collapsible section
  const [recentOpen, setRecentOpen] = useState<boolean>(false)
  const [recentOps, setRecentOps] = useState<InvOperationDto[]>([])
  const [recentLoading, setRecentLoading] = useState<boolean>(false)
  const [recentError, setRecentError] = useState<string>('')
  const [recentReloadTick, setRecentReloadTick] = useState<number>(0)

  // Load items for the selected fiscal year
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadItems() {
      setItemsLoading(true)
      setItemsError('')
      try {
        const res = await fetchInventoryItems({ year: yearNumber }, controller.signal)
        if (!active || controller.signal.aborted) return
        setItems(res.items)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setItemsError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setItemsLoading(false)
        }
      }
    }

    void loadItems()
    return () => {
      active = false
      controller.abort()
    }
  }, [yearNumber])

  // Load recent operations for the selected fiscal year
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadRecent() {
      setRecentLoading(true)
      setRecentError('')
      try {
        const res = await fetchInventoryOperations(
          { year: yearNumber, limit: 15 },
          controller.signal,
        )
        if (!active || controller.signal.aborted) return
        setRecentOps(res.operations)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setRecentError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setRecentLoading(false)
        }
      }
    }

    void loadRecent()
    return () => {
      active = false
      controller.abort()
    }
  }, [yearNumber, recentReloadTick])

  const itemsById = useMemo(() => {
    const map = new Map<string, InvItemDto>()
    for (const item of items) {
      map.set(item.id, item)
    }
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

  const isExternalDispense = opType === 'dispense' && dispenseScope === 'external'
  const isInternalDispense = opType === 'dispense' && dispenseScope === 'internal'
  const defaultAttachmentType: InvAttachmentType = opType === 'supply' ? 'supply_doc' : 'request_doc'

  const handleOpTypeChange = useCallback(
    (nextType: InvOpType) => {
      setOpType(nextType)
      setSubmitError('')
      // Reset custom lines when switching to supply
      if (nextType === 'supply') {
        setLines((prev) =>
          prev.map((l) =>
            l.isCustom ? { ...l, isCustom: false, customItemName: '', itemId: '' } : l,
          ),
        )
      }
      // Update queued attachment types to match mode
      const nextAttType: InvAttachmentType = nextType === 'supply' ? 'supply_doc' : 'request_doc'
      setQueuedFiles((prev) => prev.map((q) => ({ ...q, attachmentType: nextAttType })))
    },
    [],
  )

  const handleScopeChange = useCallback((nextScope: InvDispenseScope) => {
    setDispenseScope(nextScope)
    setSubmitError('')
    if (nextScope === 'internal') {
      setLines((prev) =>
        prev.map((l) =>
          l.isCustom ? { ...l, isCustom: false, customItemName: '', itemId: '' } : l,
        ),
      )
    }
  }, [])

  const updateLine = useCallback((uid: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)))
  }, [])

  const handleAddLine = useCallback(() => {
    setLines((prev) => [...prev, createEmptyLine(defaultCategoryCode)])
  }, [defaultCategoryCode])

  const handleRemoveLine = useCallback((uid: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.uid !== uid) : prev))
  }, [])

  const handleSelectFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return
      setFileError('')

      const added: QueuedAttachment[] = []
      const errors: string[] = []

      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i]!
        const validType =
          ALLOWED_MIME_SET.has(file.type.toLowerCase()) || ALLOWED_EXT_REGEX.test(file.name)
        if (!validType) {
          errors.push(`الملف «${file.name}» غير مدعوم (يُسمح بـ JPG/PNG/WebP/PDF فقط).`)
          continue
        }
        if (file.size === 0) {
          errors.push(`الملف «${file.name}» فارغ.`)
          continue
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          errors.push(`الملف «${file.name}» يتجاوز الحد الأقصى (10 MB).`)
          continue
        }
        added.push({
          uid: `att-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          attachmentType: defaultAttachmentType,
        })
      }

      if (errors.length > 0) {
        setFileError(errors.join(' '))
      }
      if (added.length > 0) {
        setQueuedFiles((prev) => [...prev, ...added])
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    },
    [defaultAttachmentType],
  )

  const handleRemoveQueuedFile = useCallback((uid: string) => {
    setQueuedFiles((prev) => prev.filter((f) => f.uid !== uid))
  }, [])

  const resetForm = useCallback(() => {
    setOperationDate(todayIsoDate())
    setMosqueName('')
    setDistrict('')
    setImamName('')
    setImamPhone('')
    setCounterpartyName('')
    setReceiverIdNumber('')
    setRegistryNumber('')
    setFormTemplateKey('')
    setNotes('')
    setLines([createEmptyLine(defaultCategoryCode)])
    setQueuedFiles([])
    setFileError('')
    setSubmitError('')
  }, [defaultCategoryCode])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canCreate || submitting) return

    setSubmitError('')
    setSuccessInfo(null)

    const preparedLines: InvCreateOperationLinePayload[] = []
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!
      const rowNum = idx + 1
      const qty = Number(line.quantity)
      if (!Number.isFinite(qty) || qty <= 0) {
        setSubmitError(`الرجاء إدخال كمية صحيحة أكبر من 0 في البند رقم ${rowNum}.`)
        return
      }

      if (isExternalDispense && line.isCustom) {
        const cleanName = line.customItemName.trim()
        if (!cleanName) {
          setSubmitError(`الرجاء كتابة اسم البند الخارجي في السطر رقم ${rowNum}.`)
          return
        }
        preparedLines.push({
          itemId: null,
          categoryCode: line.categoryCode || null,
          customItemName: cleanName,
          quantity: Number(qty.toFixed(2)),
          unit: line.unit.trim() || 'عدد',
          notes: line.notes.trim() || null,
        })
      } else {
        if (!line.itemId) {
          setSubmitError(`الرجاء اختيار الصنف في السطر رقم ${rowNum}.`)
          return
        }
        const matched = itemsById.get(line.itemId)
        preparedLines.push({
          itemId: line.itemId,
          quantity: Number(qty.toFixed(2)),
          unit: line.unit.trim() || matched?.unit || 'عدد',
          notes: line.notes.trim() || null,
        })
      }
    }

    setSubmitting(true)
    try {
      const created = await createInventoryOperation({
        yearNumber,
        opType,
        dispenseScope: opType === 'dispense' ? dispenseScope : null,
        operationDate: operationDate || todayIsoDate(),
        mosqueName: mosqueName.trim() || null,
        district: district.trim() || null,
        imamName: imamName.trim() || null,
        imamPhone: imamPhone.trim() || null,
        delivererName: opType === 'supply' ? counterpartyName.trim() || null : null,
        receiverName: opType === 'dispense' ? counterpartyName.trim() || null : null,
        receiverIdNumber: receiverIdNumber.trim() || null,
        registryNumber: registryNumber.trim() || null,
        formTemplateKey: formTemplateKey || null,
        notes: notes.trim() || null,
        items: preparedLines,
      })

      // Upload queued attachments right after saving the operation
      let uploadedCount = 0
      const failedUploads: FailedUpload[] = []
      const uploadedAttachments = [...created.attachments]

      for (const queued of queuedFiles) {
        try {
          const att = await uploadInventoryAttachment(
            created.id,
            queued.file,
            queued.attachmentType,
          )
          uploadedCount += 1
          uploadedAttachments.unshift(att)
        } catch (err) {
          failedUploads.push({
            uid: queued.uid,
            file: queued.file,
            attachmentType: queued.attachmentType,
            errorMessage: getInventoryErrorMessage(err),
          })
        }
      }

      const finalOperation: InvOperationDto = {
        ...created,
        attachments: uploadedAttachments,
      }

      setSuccessInfo({
        operation: finalOperation,
        uploadedCount,
        failedUploads,
      })

      resetForm()
      setRecentReloadTick((t) => t + 1)
      onOperationCreated?.()
    } catch (err) {
      setSubmitError(getInventoryErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleRetryFailedUpload = async (failed: FailedUpload) => {
    if (!successInfo || retryingUploadUid) return
    setRetryingUploadUid(failed.uid)
    try {
      const att = await uploadInventoryAttachment(
        successInfo.operation.id,
        failed.file,
        failed.attachmentType,
      )
      setSuccessInfo((prev) => {
        if (!prev) return prev
        return {
          operation: {
            ...prev.operation,
            attachments: [att, ...prev.operation.attachments],
          },
          uploadedCount: prev.uploadedCount + 1,
          failedUploads: prev.failedUploads.filter((f) => f.uid !== failed.uid),
        }
      })
      setRecentReloadTick((t) => t + 1)
    } catch (err) {
      const msg = getInventoryErrorMessage(err)
      setSuccessInfo((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          failedUploads: prev.failedUploads.map((f) =>
            f.uid === failed.uid ? { ...f, errorMessage: msg } : f,
          ),
        }
      })
    } finally {
      setRetryingUploadUid(null)
    }
  }

  return (
    <div className="inv-ops-stack">
      {/* Hero Banner */}
      <section className="inv-bento-hero" aria-label="شاشة الصرف والتوريد">
        <div className="inv-bento-hero-text">
          <h1>الصرف والتوريد</h1>
          <p>
            إنشاء طلبات الصرف الداخلي والخارجي وطلبات التوريد للسنة المالية{' '}
            <strong className="inv-num">{formatInvNumber(yearNumber)}</strong> — تُرسل تلقائياً
            لتبويب الاعتماد دون تعديل أرصدة المخزون قبل الاعتماد والاستلام.
          </p>
        </div>
        <div className="inv-hero-meta">
          <span className="inv-status-pill">
            <InvIcon name="clock" size={16} />
            <span>
              بانتظار الاعتماد:{' '}
              <strong className="inv-num">
                {formatInvNumber(bootstrap.counts.pendingApprovalCount)}
              </strong>
            </span>
          </span>
        </div>
      </section>

      {/* Closed Fiscal Year Warning */}
      {isYearClosed && (
        <div className="inv-ops-alert inv-ops-alert--warn" role="alert">
          <InvIcon name="alert" size={20} />
          <div>
            <strong>السنة المالية {formatInvNumber(yearNumber)} مغلقة للقراءة فقط</strong>
            <p>لا يمكن إنشاء طلبات صرف أو توريد جديدة في سنة مالية مغلقة. اختر سنة مفتوحة من الأعلى.</p>
          </div>
        </div>
      )}

      {/* Success Card */}
      {successInfo && (
        <section className="inv-ops-success-card" role="status" aria-live="polite">
          <div className="inv-ops-success-head">
            <span className="inv-ops-success-icon">
              <InvIcon name="checkCircle" size={24} />
            </span>
            <div>
              <h2>
                تم إرسال الطلب بنجاح — رقم العملية:{' '}
                <span className="inv-num inv-ops-code-badge">
                  {successInfo.operation.operationCode}
                </span>
              </h2>
              <p>
                أُرسل الطلب إلى تبويب <strong>«الاعتماد»</strong> بحالة{' '}
                <strong>قيد اعتماد المدير</strong>، ولم يتم تعديل أرصدة المستودع بعد.
                {successInfo.uploadedCount > 0 && (
                  <>
                    {' '}
                    تم رفع{' '}
                    <strong className="inv-num">{formatInvNumber(successInfo.uploadedCount)}</strong>{' '}
                    مرفق بنجاح.
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              className="inv-toast-close"
              aria-label="إغلاق إشعار النجاح"
              onClick={() => setSuccessInfo(null)}
            >
              <InvIcon name="close" size={18} />
            </button>
          </div>

          {successInfo.failedUploads.length > 0 && (
            <div className="inv-ops-failed-uploads" role="alert">
              <strong>
                تم حفظ العملية برقم <span className="inv-num">{successInfo.operation.operationCode}</span>{' '}
                لكن تعذّر رفع بعض المرفقات:
              </strong>
              <ul>
                {successInfo.failedUploads.map((f) => (
                  <li key={f.uid}>
                    <span>
                      {f.file.name} — {f.errorMessage}
                    </span>
                    <button
                      type="button"
                      className="inv-btn inv-btn--outline"
                      disabled={retryingUploadUid === f.uid}
                      onClick={() => void handleRetryFailedUpload(f)}
                    >
                      {retryingUploadUid === f.uid ? 'جارٍ الرفع…' : 'إعادة الرفع'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Main Operation Form */}
      <form className="inv-bento-card inv-ops-form" onSubmit={handleSubmit} noValidate>
        {/* 1. Mode Switcher (Dispense vs Supply) */}
        <div className="inv-ops-section">
          <div className="inv-ops-mode-grid" role="group" aria-label="نوع العملية">
            <button
              type="button"
              className={`inv-ops-mode-btn${opType === 'dispense' ? ' is-active' : ''}`}
              aria-pressed={opType === 'dispense'}
              onClick={() => handleOpTypeChange('dispense')}
            >
              <span className="inv-ops-mode-title">صرف مواد</span>
              <span className="inv-ops-mode-sub">تسليم مواد للمساجد أو الجهات المستفيدة</span>
            </button>
            <button
              type="button"
              className={`inv-ops-mode-btn inv-ops-mode-btn--supply${opType === 'supply' ? ' is-active' : ''}`}
              aria-pressed={opType === 'supply'}
              onClick={() => handleOpTypeChange('supply')}
            >
              <span className="inv-ops-mode-title">توريد للمخزون</span>
              <span className="inv-ops-mode-sub">إدخال وتوثيق كميات جديدة للمستودع</span>
            </button>
          </div>

          {/* Dispense Scope Selector */}
          {opType === 'dispense' && (
            <div className="inv-ops-scope-grid" role="group" aria-label="نطاق الصرف">
              <button
                type="button"
                className={`inv-ops-scope-card${dispenseScope === 'internal' ? ' is-active' : ''}`}
                aria-pressed={dispenseScope === 'internal'}
                onClick={() => handleScopeChange('internal')}
              >
                <div className="inv-ops-scope-top">
                  <strong>صرف داخلي (من المستودع)</strong>
                  <span className="inv-ops-scope-badge inv-ops-scope-badge--internal">
                    داخلي
                  </span>
                </div>
                <p>يُخصم من المخزون بعد الاعتماد وتأكيد الاستلام.</p>
              </button>

              <button
                type="button"
                className={`inv-ops-scope-card inv-ops-scope-card--external${dispenseScope === 'external' ? ' is-active' : ''}`}
                aria-pressed={dispenseScope === 'external'}
                onClick={() => handleScopeChange('external')}
              >
                <div className="inv-ops-scope-top">
                  <strong>صرف خارجي (خارج المستودع)</strong>
                  <span className="inv-ops-scope-badge inv-ops-scope-badge--external">
                    خارجي
                  </span>
                </div>
                <p>لا يُخصم من أرصدة المستودع — يدعم البنود المسجلة أو كتابة بند خارجي.</p>
              </button>
            </div>
          )}
        </div>

        {/* 2. Operation Metadata & Smart Auto-Fill */}
        <div className="inv-ops-section">
          <h2 className="inv-ops-section-title">
            <InvIcon name="user" size={18} />
            <span>بيانات العملية والتعبئة التلقائية</span>
          </h2>

          <div className="inv-form-grid">
            {/* Auto-filled locked account field */}
            <label className="inv-field">
              <span className="inv-ops-label-row">
                <span>
                  {opType === 'dispense'
                    ? 'اسم المسلِّم (من الجمعية)'
                    : 'اسم المستلم (داخل الجمعية)'}
                </span>
                <span className="inv-ops-auto-badge">
                  <InvIcon name="lock" size={12} />
                  <span>🔒 تلقائي من الحساب</span>
                </span>
              </span>
              <input
                type="text"
                className="inv-ops-readonly-input"
                value={user.fullName}
                readOnly
                aria-readonly="true"
              />
            </label>

            {/* Editable counterparty field */}
            <label className="inv-field">
              <span>
                {opType === 'dispense' ? 'اسم المستلم' : 'اسم المسلِّم / المورّد'}
              </span>
              <input
                type="text"
                value={counterpartyName}
                onChange={(e) => setCounterpartyName(e.target.value)}
                placeholder={
                  opType === 'dispense'
                    ? 'اكتب اسم المستلم'
                    : 'اكتب اسم المسلِّم أو مندوب المورّد'
                }
                maxLength={200}
              />
            </label>

            <label className="inv-field">
              <span>تاريخ العملية</span>
              <input
                type="date"
                className="inv-num"
                value={operationDate}
                onChange={(e) => setOperationDate(e.target.value)}
              />
            </label>

            <label className="inv-field">
              <span>
                {opType === 'dispense'
                  ? 'اسم المسجد / الجهة المستفيدة'
                  : 'جهة التوريد / المورّد'}
              </span>
              <input
                type="text"
                value={mosqueName}
                onChange={(e) => setMosqueName(e.target.value)}
                placeholder={
                  opType === 'dispense'
                    ? 'مثال: جامع الراجحي'
                    : 'مثال: مؤسسة الإمداد للتوريدات'
                }
                maxLength={300}
              />
            </label>

            <label className="inv-field">
              <span>الحي</span>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="اسم الحي (اختياري)"
                maxLength={200}
              />
            </label>

            <label className="inv-field">
              <span>{opType === 'dispense' ? 'اسم الإمام / المسؤول' : 'اسم المسؤول / المندوب'}</span>
              <input
                type="text"
                value={imamName}
                onChange={(e) => setImamName(e.target.value)}
                placeholder="الاسم الكامل (اختياري)"
                maxLength={200}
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
                placeholder="05XXXXXXXX"
                maxLength={64}
              />
            </label>

            <label className="inv-field">
              <span>رقم الهوية (اختياري)</span>
              <input
                type="text"
                inputMode="numeric"
                className="inv-num"
                value={receiverIdNumber}
                onChange={(e) => setReceiverIdNumber(e.target.value)}
                placeholder="10 أرقام"
                maxLength={64}
              />
            </label>

            <label className="inv-field">
              <span>رقم السجل / الطلب (اختياري)</span>
              <input
                type="text"
                className="inv-num"
                value={registryNumber}
                onChange={(e) => setRegistryNumber(e.target.value)}
                placeholder="مثال: REQ-2026-15"
                maxLength={64}
              />
            </label>

            <label className="inv-field">
              <span>نوع المحضر الرسمي المرتبط (اختياري)</span>
              <select
                value={formTemplateKey}
                onChange={(e) => setFormTemplateKey(e.target.value)}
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
                placeholder="أي ملاحظات إضافية تخص الصرف أو التوريد…"
                maxLength={2000}
              />
            </label>
          </div>
        </div>

        {/* 3. Multi-Line Items Builder */}
        <div className="inv-ops-section">
          <div className="inv-ops-section-head">
            <h2 className="inv-ops-section-title">
              <InvIcon name="category" size={18} />
              <span>
                البنود والكميات (<span className="inv-num">{formatInvNumber(lines.length)}</span>)
              </span>
            </h2>
            <button
              type="button"
              className="inv-btn inv-btn--outline"
              onClick={handleAddLine}
              disabled={isYearClosed}
            >
              <InvIcon name="plus" size={17} />
              <span>إضافة بند</span>
            </button>
          </div>

          {itemsError && (
            <div className="inv-form-error" role="alert">
              تعذّر تحميل أصناف المستودع: {itemsError}
            </div>
          )}

          <div className="inv-ops-lines">
            {lines.map((line, index) => {
              const categoryItems = line.categoryCode
                ? (itemsByCategory.get(line.categoryCode) ?? [])
                : items
              const selectedItem = line.itemId ? itemsById.get(line.itemId) : undefined
              const parsedQty = Number(line.quantity)
              const exceedsStock =
                isInternalDispense
                && selectedItem !== undefined
                && Number.isFinite(parsedQty)
                && parsedQty > selectedItem.remainingQty

              return (
                <div key={line.uid} className="inv-ops-line-card">
                  <div className="inv-ops-line-head">
                    <span className="inv-ops-line-index">
                      البند <strong className="inv-num">#{index + 1}</strong>
                    </span>

                    <div className="inv-ops-line-head-actions">
                      {isExternalDispense && (
                        <label className="inv-ops-custom-toggle">
                          <input
                            type="checkbox"
                            checked={line.isCustom}
                            onChange={(e) => {
                              const checked = e.target.checked
                              updateLine(line.uid, {
                                isCustom: checked,
                                itemId: checked ? '' : line.itemId,
                                customItemName: checked ? line.customItemName : '',
                                unit: checked ? line.unit || 'عدد' : 'عدد',
                              })
                            }}
                          />
                          <span>بند خارج البنود المسجلة</span>
                        </label>
                      )}

                      {lines.length > 1 && (
                        <button
                          type="button"
                          className="inv-ops-remove-btn"
                          aria-label={`حذف البند رقم ${index + 1}`}
                          onClick={() => handleRemoveLine(line.uid)}
                        >
                          <InvIcon name="trash" size={16} />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="inv-ops-line-grid">
                    {/* Category selector */}
                    <label className="inv-field">
                      <span>{line.isCustom ? 'القسم (اختياري)' : 'القسم'}</span>
                      <select
                        value={line.categoryCode}
                        onChange={(e) => {
                          const nextCat = e.target.value
                          updateLine(line.uid, {
                            categoryCode: nextCat,
                            itemId: '',
                          })
                        }}
                      >
                        <option value="">{line.isCustom ? 'بدون قسم محدد' : 'جميع الأقسام'}</option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.code}>
                            {cat.name_ar}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* Registered item selector OR free custom item input */}
                    {isExternalDispense && line.isCustom ? (
                      <label className="inv-field inv-ops-field-wide">
                        <span>اسم البند الخارجي</span>
                        <input
                          type="text"
                          value={line.customItemName}
                          onChange={(e) =>
                            updateLine(line.uid, { customItemName: e.target.value })
                          }
                          placeholder="اكتب اسم المادة أو البند الخارجي"
                          maxLength={300}
                        />
                      </label>
                    ) : (
                      <label className="inv-field inv-ops-field-wide">
                        <span>البند</span>
                        <select
                          value={line.itemId}
                          disabled={itemsLoading}
                          onChange={(e) => {
                            const nextItemId = e.target.value
                            const matched = itemsById.get(nextItemId)
                            updateLine(line.uid, {
                              itemId: nextItemId,
                              categoryCode: matched?.categoryCode ?? line.categoryCode,
                              unit: matched?.unit ?? line.unit,
                            })
                          }}
                        >
                          <option value="">
                            {itemsLoading ? 'جارٍ تحميل الأصناف…' : 'اختر الصنف من المستودع'}
                          </option>
                          {categoryItems.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.nameAr} — المتاح: {formatInvNumber(it.remainingQty)} {it.unit}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {/* Quantity */}
                    <label className="inv-field">
                      <span>الكمية</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        step="any"
                        className="inv-num"
                        value={line.quantity}
                        onChange={(e) => updateLine(line.uid, { quantity: e.target.value })}
                      />
                    </label>

                    {/* Unit */}
                    <label className="inv-field">
                      <span>الوحدة</span>
                      <input
                        type="text"
                        value={line.unit}
                        readOnly={!line.isCustom && Boolean(selectedItem)}
                        onChange={(e) => updateLine(line.uid, { unit: e.target.value })}
                        placeholder="عدد"
                        maxLength={64}
                      />
                    </label>
                  </div>

                  {/* Available stock info & excess warning for internal dispense */}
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
                        <span className="inv-ops-stock-warn" role="alert">
                          <InvIcon name="alert" size={14} />
                          <span>
                            تنبيه: الكمية المطلوبة (
                            <span className="inv-num">{formatInvNumber(parsedQty)}</span>) تتجاوز
                            المتاح بالمستودع (
                            <span className="inv-num">
                              {formatInvNumber(selectedItem.remainingQty)}
                            </span>
                            )
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* 4. Attachments Section */}
        <div className="inv-ops-section">
          <div className="inv-ops-section-head">
            <h2 className="inv-ops-section-title">
              <InvIcon name="paperclip" size={18} />
              <span>
                {opType === 'supply'
                  ? 'المرفقات (فاتورة التوريد — موصى به)'
                  : 'المرفقات (خطاب / طلب الصرف — اختياري)'}
              </span>
            </h2>
          </div>

          <div className="inv-ops-upload-box">
            <input
              ref={fileInputRef}
              id="inv-ops-file-input"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
              multiple
              className="inv-sr-only"
              disabled={isYearClosed}
              onChange={(e) => handleSelectFiles(e.target.files)}
            />
            <label
              htmlFor="inv-ops-file-input"
              className={`inv-btn inv-btn--outline${isYearClosed ? ' is-disabled' : ''}`}
            >
              <InvIcon name="upload" size={17} />
              <span>اختيار صورة أو ملف PDF</span>
            </label>
            <span className="inv-ops-upload-hint">
              الأنواع المسموحة: JPG, PNG, WebP, PDF — بحد أقصى{' '}
              <span className="inv-num">10 MB</span> للملف.
            </span>
          </div>

          {fileError && (
            <div className="inv-form-error" role="alert">
              {fileError}
            </div>
          )}

          {queuedFiles.length > 0 && (
            <ul className="inv-ops-file-list" aria-label="المرفقات المحددة للرفع">
              {queuedFiles.map((q) => (
                <li key={q.uid} className="inv-ops-file-item">
                  <div className="inv-ops-file-info">
                    <InvIcon name="paperclip" size={16} />
                    <span className="inv-ops-file-name" title={q.file.name}>
                      {q.file.name}
                    </span>
                    <span className="inv-ops-file-size inv-num">
                      {formatInvFileSize(q.file.size)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="inv-ops-remove-btn"
                    aria-label={`إزالة المرفق ${q.file.name}`}
                    onClick={() => handleRemoveQueuedFile(q.uid)}
                  >
                    <InvIcon name="close" size={15} />
                    <span>إزالة</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Form-level error & Submit */}
        {submitError && (
          <div className="inv-form-error" role="alert">
            {submitError}
          </div>
        )}

        <div className="inv-ops-submit-bar">
          <button
            type="submit"
            className="inv-btn inv-btn--primary inv-ops-submit-btn"
            disabled={!canCreate || submitting}
          >
            <InvIcon name="check" size={18} />
            <span>
              {submitting
                ? 'جارٍ حفظ الطلب ورفع المرفقات…'
                : opType === 'dispense'
                  ? 'إرسال طلب الصرف للاعتماد'
                  : 'إرسال طلب التوريد للاعتماد'}
            </span>
          </button>
        </div>
      </form>

      {/* 5. Collapsible Recent Submitted Operations */}
      <section className="inv-bento-card inv-ops-recent-card" aria-label="أحدث الطلبات المُرسَلة">
        <button
          type="button"
          className="inv-ops-recent-toggle"
          aria-expanded={recentOpen}
          onClick={() => setRecentOpen((v) => !v)}
        >
          <span className="inv-ops-section-title">
            <InvIcon name="clock" size={18} />
            <span>
              أحدث الطلبات المُرسَلة (
              <span className="inv-num">{formatInvNumber(recentOps.length)}</span>)
            </span>
          </span>
          <span className={`inv-ops-chevron${recentOpen ? ' is-open' : ''}`}>
            <InvIcon name="chevronDown" size={18} />
          </span>
        </button>

        {recentOpen && (
          <div className="inv-ops-recent-body">
            {recentLoading ? (
              <p className="inv-ops-muted-msg">جارٍ تحميل أحدث الطلبات…</p>
            ) : recentError ? (
              <div className="inv-form-error" role="alert">
                {recentError}
              </div>
            ) : recentOps.length === 0 ? (
              <p className="inv-ops-muted-msg">
                لا توجد طلبات صرف أو توريد مُرسَلة بعد في السنة المالية{' '}
                <span className="inv-num">{formatInvNumber(yearNumber)}</span>.
              </p>
            ) : (
              <ul className="inv-ops-recent-list">
                {recentOps.map((op) => (
                  <li key={op.id} className="inv-ops-recent-item">
                    <div className="inv-ops-recent-top">
                      <div className="inv-ops-recent-badges">
                        <strong className="inv-num inv-ops-code-badge">{op.operationCode}</strong>
                        <span
                          className={`inv-ops-type-pill ${
                            op.opType === 'supply'
                              ? 'inv-ops-type-pill--supply'
                              : op.dispenseScope === 'external'
                                ? 'inv-ops-type-pill--external'
                                : 'inv-ops-type-pill--internal'
                          }`}
                        >
                          {op.opType === 'supply'
                            ? 'توريد'
                            : op.dispenseScope === 'external'
                              ? 'صرف خارجي'
                              : 'صرف داخلي'}
                        </span>
                        <span className={`inv-ops-status-pill inv-ops-status-pill--${op.status}`}>
                          {INV_OPERATION_STATUS_LABELS[op.status]}
                        </span>
                      </div>
                      {op.operationDate && (
                        <span className="inv-ops-recent-date inv-num">{op.operationDate}</span>
                      )}
                    </div>

                    <div className="inv-ops-recent-meta">
                      {op.mosqueName && <span>الجهة: <strong>{op.mosqueName}</strong></span>}
                      <span>
                        البنود: <strong className="inv-num">{formatInvNumber(op.items.length)}</strong>
                      </span>
                      {op.delivererName && <span>المسلِّم: {op.delivererName}</span>}
                      {op.receiverName && <span>المستلم: {op.receiverName}</span>}
                    </div>

                    {op.attachments.length > 0 && (
                      <div className="inv-ops-recent-attachments">
                        {op.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={getInventoryAttachmentFileUrl(att.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inv-ops-att-link"
                          >
                            <InvIcon name="paperclip" size={14} />
                            <span>{att.fileName}</span>
                            <InvIcon name="externalLink" size={13} />
                          </a>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
