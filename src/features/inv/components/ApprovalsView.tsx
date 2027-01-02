import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  approveInventoryOperation,
  fetchInventoryItems,
  fetchInventoryOperationSurvey,
  fetchInventoryOperations,
  getInventoryAttachmentFileUrl,
  getInventoryErrorMessage,
  rejectInventoryOperation,
  restoreInventoryOperation,
} from '../api/inventoryApi'
import {
  formatInvDateTime,
  formatInvFileSize,
  formatInvNumber,
  INV_AUDIT_ACTION_LABELS,
  INV_FORM_TEMPLATES,
  INV_OPERATION_STATUS_LABELS,
  type InvBootstrapResponse,
  type InvItemDto,
  type InvOperationAuditEntryDto,
  type InvOperationDto,
} from '../domain/contracts'
import {
  INV_SURVEY_QUESTIONS,
  INV_SURVEY_SOURCE_LABELS,
  type InvSurveyDto,
} from '../domain/surveySchema'
import { ConfirmReceiptModal } from './ConfirmReceiptModal'
import { DirectEsignModal } from './DirectEsignModal'
import { EsignQrModal } from './EsignQrModal'
import { InvIcon } from './InvIcons'
import { OperationEditModal } from './OperationEditModal'

type StatusFilterKey = 'all' | 'pending' | 'awaiting_receipt' | 'completed' | 'rejected'
type TypeFilterKey = 'all' | 'dispense_internal' | 'dispense_external' | 'supply'

interface ToastMessage {
  kind: 'ok' | 'error'
  text: string
}

const RECEIPT_METHOD_LABELS: Record<string, string> = {
  manual_attachment: 'استلام ورقي + استبيان',
  electronic_direct: 'توقيع إلكتروني مباشر',
  electronic_qr: 'توقيع إلكتروني عبر QR',
}

const ATTACHMENT_TYPE_LABELS: Record<string, string> = {
  supply_doc: 'مستند توريد',
  request_doc: 'مستند طلب',
  signed_receipt: 'محضر استلام موقّع',
}

function getTemplateLabel(key: string | null): string | null {
  if (!key) return null
  return INV_FORM_TEMPLATES.find((t) => t.key === key)?.labelAr ?? key
}

function getTypeBadgeMeta(op: InvOperationDto): { label: string; className: string } {
  if (op.opType === 'supply') {
    return { label: 'توريد', className: 'inv-ops-type-pill inv-ops-type-pill--supply' }
  }
  if (op.dispenseScope === 'external') {
    return {
      label: 'صرف خارجي — لا يُخصم',
      className: 'inv-ops-type-pill inv-ops-type-pill--external',
    }
  }
  return { label: 'صرف داخلي', className: 'inv-ops-type-pill inv-ops-type-pill--internal' }
}

function describeAuditEntryExtra(entry: InvOperationAuditEntryDto): string | null {
  const details = entry.details
  if (entry.action === 'operation_rejected' && typeof details.rejectionReason === 'string') {
    return `السبب: ${details.rejectionReason}`
  }
  if (entry.action === 'operation_restored') {
    const parts: string[] = []
    if (details.stockReversed === true) {
      parts.push('تم عكس الأثر المخزني تلقائياً')
    }
    if (typeof details.reason === 'string' && details.reason.trim()) {
      parts.push(`السبب: ${details.reason.trim()}`)
    }
    return parts.length > 0 ? parts.join(' — ') : null
  }
  if (entry.action === 'operation_edited') {
    if (details.triggeredEditApproval === true) {
      return 'أُعيد الطلب إلى المدير بحالة «موافقة تعديل»'
    }
    if (Array.isArray(details.changedFields) && details.changedFields.length > 0) {
      return `تعديل (${formatInvNumber(details.changedFields.length)} حقل)`
    }
  }
  if (entry.action === 'operation_approved') {
    if (details.stockEffect === 'add_supplied') {
      return 'تمت إضافة الكميات للمخزون واكتمال التوريد'
    }
    return 'انتقل إلى «بانتظار الاستلام» دون خصم رصيد'
  }
  if (entry.action === 'receipt_confirmed_manual') {
    return 'تم رفع المحضر الموقّع وحفظ الاستبيان الإلكتروني'
  }
  if (entry.action === 'receipt_confirmed_esign_direct') {
    const signer = typeof details.signerName === 'string' ? `الموقّع: ${details.signerName}` : null
    return signer ? `${signer} — تم حفظ التوقيع المباشر والاستبيان` : 'تم حفظ التوقيع المباشر والاستبيان'
  }
  if (entry.action === 'receipt_confirmed_esign_qr') {
    const signer = typeof details.signerName === 'string' ? `الموقّع: ${details.signerName}` : null
    return signer ? `${signer} — تم التوقيع عبر رابط QR وإغلاقه تلقائياً` : 'تم التوقيع عبر رابط QR وإغلاقه تلقائياً'
  }
  if (entry.action === 'esign_token_created') {
    return 'تم إنشاء رابط مؤقت وباركود QR لتوقيع الإمام'
  }
  if (entry.action === 'esign_token_revoked') {
    return 'تم إبطال الرابط المفتوح'
  }
  return null
}

export function ApprovalsView({
  bootstrap,
  onRefreshBootstrap,
  onOpenOfficialForm,
}: {
  bootstrap: InvBootstrapResponse
  onRefreshBootstrap?: () => void
  onOpenOfficialForm?: (operation: InvOperationDto) => void
}) {
  const { user, activeYear, categories } = bootstrap
  const rawYear = activeYear?.year_number
  const yearNumber =
    typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2200
      ? rawYear
      : 2026
  const yearLabel = String(yearNumber)
  const isYearClosed = Boolean(activeYear?.is_closed)
  const canApprove = user.permissions.canApprove
  const canConfirmReceipt = user.permissions.canConfirmReceipt

  const [operations, setOperations] = useState<InvOperationDto[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [reloadTick, setReloadTick] = useState<number>(0)

  // Filters & search
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('all')
  const [typeFilter, setTypeFilter] = useState<TypeFilterKey>('all')
  const [searchQuery, setSearchQuery] = useState<string>('')

  // Expanded decision-trail cards & survey summaries
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [expandedSurveyIds, setExpandedSurveyIds] = useState<Record<string, boolean>>({})
  const [surveyCache, setSurveyCache] = useState<Record<string, InvSurveyDto | null>>({})
  const [surveyLoadingId, setSurveyLoadingId] = useState<string | null>(null)
  const [surveyErrorMap, setSurveyErrorMap] = useState<Record<string, string>>({})

  // Action feedback
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [busyOpId, setBusyOpId] = useState<string | null>(null)

  // Modals
  const [approveTarget, setApproveTarget] = useState<InvOperationDto | null>(null)
  const [rejectTarget, setRejectTarget] = useState<InvOperationDto | null>(null)
  const [rejectReason, setRejectReason] = useState<string>('')
  const [rejectFormError, setRejectFormError] = useState<string>('')
  const [restoreTarget, setRestoreTarget] = useState<InvOperationDto | null>(null)
  const [restoreReason, setRestoreReason] = useState<string>('')
  const [restoreFormError, setRestoreFormError] = useState<string>('')
  const [editTarget, setEditTarget] = useState<InvOperationDto | null>(null)
  const [confirmReceiptTarget, setConfirmReceiptTarget] = useState<InvOperationDto | null>(null)
  const [directEsignTarget, setDirectEsignTarget] = useState<InvOperationDto | null>(null)
  const [qrEsignTarget, setQrEsignTarget] = useState<InvOperationDto | null>(null)

  // Year items for Edit modal (loaded lazily when edit modal opens or year changes)
  const [yearItems, setYearItems] = useState<InvItemDto[]>([])
  const [yearItemsLoading, setYearItemsLoading] = useState<boolean>(false)
  const [yearItemsLoadedFor, setYearItemsLoadedFor] = useState<number | null>(null)

  // Load operations for the active fiscal year
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function load() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchInventoryOperations(
          { year: yearNumber, limit: 500 },
          controller.signal,
        )
        if (!active || controller.signal.aborted) return
        setOperations(res.operations)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      active = false
      controller.abort()
    }
  }, [yearNumber, reloadTick])

  // Load items when Edit modal is opened for a year not yet cached
  useEffect(() => {
    if (!editTarget || yearItemsLoadedFor === yearNumber) return
    const controller = new AbortController()
    let active = true

    async function loadItems() {
      setYearItemsLoading(true)
      try {
        const res = await fetchInventoryItems({ year: yearNumber }, controller.signal)
        if (!active || controller.signal.aborted) return
        setYearItems(res.items)
        setYearItemsLoadedFor(yearNumber)
      } catch {
        // Edit modal remains usable; errors surface on save if needed
      } finally {
        if (active && !controller.signal.aborted) {
          setYearItemsLoading(false)
        }
      }
    }

    void loadItems()
    return () => {
      active = false
      controller.abort()
    }
  }, [editTarget, yearNumber, yearItemsLoadedFor])

  // Escape closes approve/reject/restore modals
  useEffect(() => {
    if (!approveTarget && !rejectTarget && !restoreTarget) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busyOpId) {
        setApproveTarget(null)
        setRejectTarget(null)
        setRestoreTarget(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [approveTarget, rejectTarget, restoreTarget, busyOpId])

  const refreshAll = useCallback(() => {
    setReloadTick((t) => t + 1)
    onRefreshBootstrap?.()
  }, [onRefreshBootstrap])

  const applyUpdatedOperation = useCallback(
    (updated: InvOperationDto) => {
      setOperations((prev) => prev.map((op) => (op.id === updated.id ? updated : op)))
      // Also reload operations & bootstrap counters to guarantee full server consistency
      setReloadTick((t) => t + 1)
      onRefreshBootstrap?.()
    },
    [onRefreshBootstrap],
  )

  const toggleExpand = useCallback((opId: string) => {
    setExpandedIds((prev) => ({ ...prev, [opId]: !prev[opId] }))
  }, [])

  const toggleSurveyExpand = useCallback(
    async (opId: string) => {
      const nextOpen = !expandedSurveyIds[opId]
      setExpandedSurveyIds((prev) => ({ ...prev, [opId]: nextOpen }))
      if (!nextOpen) return
      if (Object.prototype.hasOwnProperty.call(surveyCache, opId)) return
      setSurveyLoadingId(opId)
      setSurveyErrorMap((prev) => ({ ...prev, [opId]: '' }))
      try {
        const res = await fetchInventoryOperationSurvey(opId)
        setSurveyCache((prev) => ({ ...prev, [opId]: res.survey }))
      } catch (err) {
        setSurveyErrorMap((prev) => ({ ...prev, [opId]: getInventoryErrorMessage(err) }))
      } finally {
        setSurveyLoadingId((curr) => (curr === opId ? null : curr))
      }
    },
    [expandedSurveyIds, surveyCache],
  )

  const handleReceiptConfirmed = useCallback(
    (updatedOp: InvOperationDto, savedSurvey: InvSurveyDto) => {
      setConfirmReceiptTarget(null)
      setSurveyCache((prev) => ({ ...prev, [updatedOp.id]: savedSurvey }))
      setExpandedSurveyIds((prev) => ({ ...prev, [updatedOp.id]: false }))
      applyUpdatedOperation(updatedOp)
      setToast({
        kind: 'ok',
        text: `تم تأكيد استلام العملية ${updatedOp.operationCode} وحفظ الاستبيان الإلكتروني وتحديث الأرصدة والعدّادات بنجاح.`,
      })
    },
    [applyUpdatedOperation],
  )

  const handleDirectEsignConfirmed = useCallback(
    (updatedOp: InvOperationDto, savedSurvey: InvSurveyDto) => {
      setDirectEsignTarget(null)
      setSurveyCache((prev) => ({ ...prev, [updatedOp.id]: savedSurvey }))
      setExpandedSurveyIds((prev) => ({ ...prev, [updatedOp.id]: false }))
      applyUpdatedOperation(updatedOp)
      setToast({
        kind: 'ok',
        text: `تم اعتماد التوقيع الإلكتروني المباشر للعملية ${updatedOp.operationCode} وحفظ الاستبيان وتحديث المخزون بنجاح.`,
      })
    },
    [applyUpdatedOperation],
  )

  // Real counts for filter bar
  const filterCounts = useMemo(() => {
    let pending = 0
    let pendingEdit = 0
    let awaitingReceipt = 0
    let completed = 0
    let rejected = 0

    for (const op of operations) {
      if (op.status === 'pending_approval') {
        pending += 1
      } else if (op.status === 'pending_edit_approval') {
        pending += 1
        pendingEdit += 1
      } else if (op.status === 'awaiting_receipt') {
        awaitingReceipt += 1
      } else if (op.status === 'completed') {
        completed += 1
      } else if (op.status === 'rejected') {
        rejected += 1
      }
    }

    return {
      all: operations.length,
      pending,
      pendingEdit,
      awaiting_receipt: awaitingReceipt,
      completed,
      rejected,
    }
  }, [operations])

  const filteredOperations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return operations.filter((op) => {
      if (statusFilter === 'pending') {
        if (op.status !== 'pending_approval' && op.status !== 'pending_edit_approval') return false
      } else if (statusFilter !== 'all' && op.status !== statusFilter) {
        return false
      }

      if (typeFilter === 'supply' && op.opType !== 'supply') return false
      if (
        typeFilter === 'dispense_internal'
        && !(op.opType === 'dispense' && op.dispenseScope === 'internal')
      ) {
        return false
      }
      if (
        typeFilter === 'dispense_external'
        && !(op.opType === 'dispense' && op.dispenseScope === 'external')
      ) {
        return false
      }

      if (q) {
        const haystack = [
          op.operationCode,
          op.mosqueName ?? '',
          op.district ?? '',
          op.delivererName ?? '',
          op.receiverName ?? '',
          op.imamName ?? '',
          op.createdByName ?? '',
          op.registryNumber ?? '',
          ...op.items.map((l) => l.itemNameAr),
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }

      return true
    })
  }, [operations, statusFilter, typeFilter, searchQuery])

  // ---- Action Handlers ----
  const handleConfirmApprove = async () => {
    if (!approveTarget || busyOpId) return
    const target = approveTarget
    setBusyOpId(target.id)
    setToast(null)
    try {
      const updated = await approveInventoryOperation(target.id)
      setApproveTarget(null)
      applyUpdatedOperation(updated)
      setToast({
        kind: 'ok',
        text:
          target.opType === 'supply'
            ? `تم اعتماد عملية التوريد ${target.operationCode} وإضافة الكميات إلى أرصدة المستودع فوراً.`
            : `تم اعتماد عملية الصرف ${target.operationCode} ونقلها إلى «بانتظار الاستلام» دون خصم من الأرصدة حتى تأكيد الاستلام.`,
      })
    } catch (err) {
      setToast({ kind: 'error', text: getInventoryErrorMessage(err) })
      setApproveTarget(null)
    } finally {
      setBusyOpId(null)
    }
  }

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejectTarget || busyOpId) return
    const cleanReason = rejectReason.trim()
    if (!cleanReason) {
      setRejectFormError('يجب كتابة سبب الرفض قبل التأكيد.')
      return
    }
    const target = rejectTarget
    setBusyOpId(target.id)
    setRejectFormError('')
    setToast(null)
    try {
      const updated = await rejectInventoryOperation(target.id, cleanReason)
      setRejectTarget(null)
      setRejectReason('')
      applyUpdatedOperation(updated)
      setToast({
        kind: 'ok',
        text: `تم رفض العملية ${target.operationCode} وحفظ سبب الرفض دون أي تأثير على أرصدة المستودع.`,
      })
    } catch (err) {
      setRejectFormError(getInventoryErrorMessage(err))
    } finally {
      setBusyOpId(null)
    }
  }

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!restoreTarget || busyOpId) return
    const target = restoreTarget
    const wasCompleted = target.status === 'completed'
    setBusyOpId(target.id)
    setRestoreFormError('')
    setToast(null)
    try {
      const updated = await restoreInventoryOperation(target.id, restoreReason.trim() || null)
      setRestoreTarget(null)
      setRestoreReason('')
      applyUpdatedOperation(updated)
      const reversedStockNote =
        wasCompleted && (target.opType === 'supply' || target.dispenseScope === 'internal')
          ? ' مع عكس الأثر المخزني تلقائياً.'
          : '.'
      setToast({
        kind: 'ok',
        text: `تم استرداد العملية ${target.operationCode} إلى حالة «قيد اعتماد المدير»${reversedStockNote}`,
      })
    } catch (err) {
      setRestoreFormError(getInventoryErrorMessage(err))
    } finally {
      setBusyOpId(null)
    }
  }

  const handleOperationEdited = (updated: InvOperationDto, movedToEditApproval: boolean) => {
    setEditTarget(null)
    applyUpdatedOperation(updated)
    setToast({
      kind: 'ok',
      text: movedToEditApproval
        ? `تم حفظ تعديل العملية ${updated.operationCode} وإعادتها للمدير بحالة «موافقة تعديل».`
        : `تم حفظ تعديلات العملية ${updated.operationCode} بنجاح.`,
    })
  }

  const statusTabs: Array<{
    key: StatusFilterKey
    label: string
    count: number
    accent?: 'amber' | 'orange' | 'blue' | 'green' | 'rose'
  }> = [
    { key: 'all', label: 'الكل', count: filterCounts.all },
    {
      key: 'pending',
      label: 'قيد الاعتماد',
      count: filterCounts.pending,
      accent: filterCounts.pendingEdit > 0 ? 'orange' : 'amber',
    },
    {
      key: 'awaiting_receipt',
      label: 'بانتظار الاستلام',
      count: filterCounts.awaiting_receipt,
      accent: 'blue',
    },
    { key: 'completed', label: 'المكتملة', count: filterCounts.completed, accent: 'green' },
    { key: 'rejected', label: 'المرفوضة', count: filterCounts.rejected, accent: 'rose' },
  ]

  return (
    <div className="inv-appr-stack">
      {/* Closed Year Alert */}
      {isYearClosed && (
        <div className="inv-ops-alert" role="alert">
          <InvIcon name="alert" size={18} />
          <div>
            <strong>السنة المالية {yearLabel} مغلقة للقراءة فقط</strong>
            <p>
              تم تعطيل جميع أزرار الاعتماد والرفض والتعديل والاسترداد لحماية إغلاق السنة المالية.
            </p>
          </div>
        </div>
      )}

      {/* Action Feedback Toast */}
      {toast && (
        <div
          className={`inv-toast ${toast.kind === 'ok' ? 'inv-toast--ok' : 'inv-toast--error'}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="inv-toast-close"
            aria-label="إغلاق الإشعار"
            onClick={() => setToast(null)}
          >
            <InvIcon name="close" size={16} />
          </button>
        </div>
      )}

      {/* Header + Filter Pills + Search Card (Matches inventory_preview.html) */}
      <section className="inv-appr-header-card" aria-label="الاعتماد وتصفية العمليات">
        <div className="inv-appr-header-top">
          <div>
            <h1>الاعتماد وإدارة الطلبات</h1>
            <p>
              طلب موافقة ← اعتماد المدير ← تأكيد «تم الاستلام» — السنة المالية{' '}
              <strong className="inv-num">{yearLabel}</strong>.
            </p>
          </div>
          <div className="inv-hero-meta">
            <span className={`inv-status-pill${canApprove ? '' : ' inv-status-pill--neutral'}`}>
              <InvIcon name="approvals" size={15} />
              <span>{canApprove ? 'صلاحية الاعتماد مفعّلة' : 'الاعتماد للمدير فقط'}</span>
            </span>
            <button
              type="button"
              className="inv-btn inv-btn--outline"
              onClick={refreshAll}
              disabled={loading}
            >
              <InvIcon name="refresh" size={15} />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="inv-appr-status-bar" role="tablist" aria-label="تصفية حسب الحالة">
          {statusTabs.map((tab) => {
            const isActive = statusFilter === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`inv-appr-tab${isActive ? ' is-active' : ''}`}
                onClick={() => setStatusFilter(tab.key)}
              >
                <span>{tab.label}</span>
                <span className="inv-appr-tab-count inv-num">
                  ({formatInvNumber(tab.count)})
                </span>
              </button>
            )
          })}
        </div>

        {/* Pending Edit Notice Strip if any edit-approval requests exist */}
        {filterCounts.pendingEdit > 0 && (
          <div className="inv-appr-edit-strip" role="status">
            <span className="inv-ops-status-pill inv-ops-status-pill--pending_edit_approval">
              موافقة تعديل
            </span>
            <span>
              يوجد{' '}
              <strong className="inv-num">{formatInvNumber(filterCounts.pendingEdit)}</strong> طلب
              عُدِّل بعد قبول المدير وبانتظار إعادة الاعتماد.
            </span>
          </div>
        )}

        {/* Instant Search + Optional Type Filter */}
        <div className="inv-appr-toolbar">
          <label className="inv-search-box" aria-label="بحث فوري في العمليات">
            <InvIcon name="search" size={16} />
            <input
              type="search"
              className="inv-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث برقم العملية (OP-2026-...) أو المسجد أو المسلِّم أو المستلم..."
            />
            {searchQuery && (
              <button
                type="button"
                className="inv-search-clear"
                aria-label="مسح البحث"
                onClick={() => setSearchQuery('')}
              >
                <InvIcon name="close" size={15} />
              </button>
            )}
          </label>

          <label className="inv-appr-type-filter">
            <span className="inv-sr-only">تصفية حسب نوع العملية</span>
            <select
              aria-label="تصفية حسب نوع العملية"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as TypeFilterKey)}
            >
              <option value="all">كل الأنواع (صرف وتوريد)</option>
              <option value="dispense_internal">صرف داخلي</option>
              <option value="dispense_external">صرف خارجي — لا يُخصم</option>
              <option value="supply">توريد للمخزون</option>
            </select>
          </label>
        </div>
      </section>

      {/* Main Operations List */}
      {error ? (
        <section className="inv-state-card inv-state-card--error" role="alert">
          <h2>تعذّر تحميل قائمة العمليات</h2>
          <p>{error}</p>
          <button type="button" className="inv-retry-btn" onClick={refreshAll}>
            <InvIcon name="refresh" size={16} />
            <span>إعادة المحاولة</span>
          </button>
        </section>
      ) : loading && operations.length === 0 ? (
        <section className="inv-state-card" role="status" aria-live="polite">
          <div className="inv-skeleton-bar" style={{ inlineSize: '48%' }} />
          <div className="inv-skeleton-bar" style={{ inlineSize: '74%' }} />
          <p>جارٍ تحميل عمليات السنة المالية…</p>
        </section>
      ) : filteredOperations.length === 0 ? (
        <section className="inv-bento-card">
          <div className="inv-empty-box">
            <span className="inv-empty-icon">
              <InvIcon name="approvals" size={22} />
            </span>
            <h3>لا توجد عمليات مطابقة للتصفية الحالية</h3>
            <p>
              {operations.length === 0
                ? 'لم تُسجَّل أي عمليات صرف أو توريد لهذه السنة المالية بعد. يمكنك إنشاء طلب جديد من تبويب «الصرف والتوريد».'
                : 'جرّب تغيير شريط الحالة أو نوع العملية أو مسح نص البحث.'}
            </p>
          </div>
        </section>
      ) : (
        <div className="inv-appr-list" aria-label="قائمة العمليات">
          {filteredOperations.map((op) => {
            const typeBadge = getTypeBadgeMeta(op)
            const isPending =
              op.status === 'pending_approval' || op.status === 'pending_edit_approval'
            const isEditApproval = op.status === 'pending_edit_approval'
            const isAwaitingReceipt = op.status === 'awaiting_receipt'
            const isCompleted = op.status === 'completed'
            const isRejected = op.status === 'rejected'
            const isCreator = op.createdBy !== null && op.createdBy === user.id
            const canEditThisOp =
              (isPending || isAwaitingReceipt) && (canApprove || isCreator)
            const isExpanded = Boolean(expandedIds[op.id])
            const templateLabel = getTemplateLabel(op.formTemplateKey)
            const isBusy = busyOpId === op.id

            return (
              <article
                key={op.id}
                className={`inv-bento-card inv-appr-card${
                  isEditApproval ? ' inv-appr-card--edit-alert' : ''
                }`}
              >
                {/* Card Header: Code, Type/Scope, Exact Status, Date */}
                <div className="inv-appr-card-head">
                  <div className="inv-appr-card-badges">
                    <span className="inv-ops-code-badge inv-num">{op.operationCode}</span>
                    <span className={typeBadge.className}>{typeBadge.label}</span>
                    <span
                      className={`inv-ops-status-pill inv-ops-status-pill--${op.status}`}
                    >
                      {INV_OPERATION_STATUS_LABELS[op.status]}
                    </span>
                  </div>
                  <div className="inv-appr-card-date">
                    <InvIcon name="calendar" size={14} />
                    <span className="inv-num">
                      {op.operationDate ?? op.createdAt.slice(0, 10)}
                    </span>
                  </div>
                </div>

                {/* Key Metadata Grid */}
                <div className="inv-appr-meta-grid">
                  <div className="inv-appr-meta-item">
                    <span className="inv-appr-meta-label">
                      {op.opType === 'dispense' ? 'الجهة:' : 'المورّد:'}
                    </span>
                    <strong className="inv-appr-meta-value inv-appr-meta-value--party">
                      {op.mosqueName || '—'}
                      {op.district ? ` — ${op.district}` : ''}
                    </strong>
                  </div>

                  <div className="inv-appr-meta-item">
                    <span className="inv-appr-meta-label">المسلِّم:</span>
                    <strong className="inv-appr-meta-value">{op.delivererName || '—'}</strong>
                  </div>

                  <div className="inv-appr-meta-item">
                    <span className="inv-appr-meta-label">المستلم:</span>
                    <strong className="inv-appr-meta-value">{op.receiverName || '—'}</strong>
                  </div>

                  {(op.imamName || op.imamPhone) && (
                    <div className="inv-appr-meta-item">
                      <span className="inv-appr-meta-label">
                        {op.opType === 'dispense' ? 'الإمام:' : 'المسؤول:'}
                      </span>
                      <strong className="inv-appr-meta-value">
                        {op.imamName || '—'}
                        {op.imamPhone ? (
                          <>
                            {' '}
                            <span className="inv-num">({op.imamPhone})</span>
                          </>
                        ) : null}
                      </strong>
                    </div>
                  )}

                  {op.registryNumber && (
                    <div className="inv-appr-meta-item">
                      <span className="inv-appr-meta-label">السجل:</span>
                      <strong className="inv-appr-meta-value inv-num">{op.registryNumber}</strong>
                    </div>
                  )}

                  {templateLabel && (
                    <div className="inv-appr-meta-item">
                      <span className="inv-appr-meta-label">المحضر:</span>
                      <strong className="inv-appr-meta-value">{templateLabel}</strong>
                    </div>
                  )}
                </div>

                {/* Notes */}
                {op.notes && (
                  <div className="inv-appr-note-box">
                    ملاحظات: <strong>{op.notes}</strong>
                  </div>
                )}

                {/* Line Items List */}
                <div className="inv-appr-items-box">
                  <ul className="inv-appr-items-list">
                    {op.items.map((line) => (
                      <li key={line.id} className="inv-appr-item-row">
                        <div className="inv-appr-item-main">
                          <span className="inv-appr-item-dot" aria-hidden="true">•</span>
                          <div className="inv-appr-item-text">
                            <span className="inv-appr-item-name">{line.itemNameAr}</span>
                            <div className="inv-appr-item-tags">
                              {line.categoryNameAr && (
                                <span className="inv-meta-cat">({line.categoryNameAr})</span>
                              )}
                              {line.isCustomItem && (
                                <span className="inv-ops-scope-badge inv-ops-scope-badge--external">
                                  بند خارجي
                                </span>
                              )}
                              {line.notes && (
                                <span className="inv-meta-text">— {line.notes}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span className="inv-appr-item-qty">
                          <strong className="inv-num">{formatInvNumber(line.quantity)}</strong>{' '}
                          <span>{line.unit}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Rejection Reason Box */}
                {isRejected && op.rejectionReason && (
                  <div className="inv-appr-reject-box" role="note">
                    <InvIcon name="xCircle" size={16} />
                    <div>
                      <strong>سبب الرفض:</strong>
                      <p>{op.rejectionReason}</p>
                    </div>
                  </div>
                )}

                {/* Uploaded Attachments */}
                {op.attachments.length > 0 && (
                  <div className="inv-appr-attachments">
                    <div className="inv-ops-recent-attachments">
                      {op.attachments.map((att) => (
                        <a
                          key={att.id}
                          href={getInventoryAttachmentFileUrl(att.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inv-ops-att-link"
                          title={`${att.fileName} (${formatInvFileSize(att.fileSize)})`}
                        >
                          <InvIcon name="paperclip" size={13} />
                          <span>{ATTACHMENT_TYPE_LABELS[att.attachmentType] ?? att.attachmentType}: {att.fileName}</span>
                          <InvIcon name="externalLink" size={12} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Receipt Action Box for Awaiting Receipt (Dispense) */}
                {isAwaitingReceipt && op.opType === 'dispense' && (
                  <div className="inv-appr-receipt-ready">
                    <div className="inv-appr-receipt-ready-head">
                      <InvIcon name="clock" size={16} />
                      <strong>مقبول من المدير — بانتظار تأكيد الاستلام</strong>
                    </div>
                    <p>
                      {op.dispenseScope === 'internal'
                        ? 'لم يُخصم الرصيد من المستودع بعد حتى تأكيد الاستلام وإكمال الاستبيان.'
                        : 'صرف خارجي — لا يُخصم من أرصدة المستودع نهائياً عند تأكيد الاستلام.'}
                    </p>
                    {canConfirmReceipt && (
                      <div className="inv-appr-receipt-options">
                        <button
                          type="button"
                          className="inv-btn inv-btn--emerald inv-appr-receipt-btn"
                          disabled={isYearClosed || isBusy}
                          onClick={() => setConfirmReceiptTarget(op)}
                        >
                          <InvIcon name="checkCircle" size={17} />
                          <span>تأكيد تم الاستلام (ورقي + استبيان)</span>
                        </button>

                        <div className="inv-appr-esign-group" role="group" aria-label="التوقيع الإلكتروني للإمام (اختياري)">
                          <span className="inv-appr-esign-group-label">
                            التوقيع الإلكتروني للإمام (اختياري):
                          </span>
                          <div className="inv-appr-esign-btn-row">
                            <button
                              type="button"
                              className="inv-btn inv-btn--outline inv-appr-esign-btn"
                              disabled={isYearClosed || isBusy}
                              onClick={() => setDirectEsignTarget(op)}
                            >
                              <InvIcon name="penTool" size={16} />
                              <span>توقيع مباشر الآن</span>
                            </button>
                            <button
                              type="button"
                              className="inv-btn inv-btn--outline inv-appr-esign-btn inv-appr-esign-btn--qr"
                              disabled={isYearClosed || isBusy}
                              onClick={() => setQrEsignTarget(op)}
                            >
                              <InvIcon name="qrCode" size={16} />
                              <span>رابط وباركود QR للإمام</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Completed Dispense Receipt Summary + Saved Signature Preview + Collapsible Survey */}
                {isCompleted && op.opType === 'dispense' && (() => {
                  const signedReceiptAtt = op.attachments.find(
                    (att) => att.attachmentType === 'signed_receipt',
                  )
                  const surveyOpen = Boolean(expandedSurveyIds[op.id])
                  const surveyData = surveyCache[op.id]
                  const isSurveyLoading = surveyLoadingId === op.id
                  const surveyErr = surveyErrorMap[op.id]
                  const methodBadgeText = op.receiptMethod
                    ? (RECEIPT_METHOD_LABELS[op.receiptMethod] ?? op.receiptMethod)
                    : 'مكتملة'
                  const methodIcon =
                    op.receiptMethod === 'electronic_qr'
                      ? 'qrCode'
                      : op.receiptMethod === 'electronic_direct'
                        ? 'penTool'
                        : 'checkCircle'
                  const savedEsign = op.esign ?? null

                  return (
                    <div className="inv-appr-completed-receipt">
                      <div className="inv-appr-completed-receipt-top">
                        <div className="inv-appr-completed-badges">
                          <span
                            className={`inv-receipt-method-badge${
                              op.receiptMethod === 'electronic_qr' || op.receiptMethod === 'electronic_direct'
                                ? ' is-electronic'
                                : ''
                            }`}
                          >
                            <InvIcon name={methodIcon} size={14} />
                            <span>{methodBadgeText}</span>
                          </span>
                          {signedReceiptAtt && (
                            <a
                              href={getInventoryAttachmentFileUrl(signedReceiptAtt.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inv-ops-att-link"
                              title={`معاينة ${signedReceiptAtt.fileName}`}
                            >
                              <InvIcon name="paperclip" size={13} />
                              <span>معاينة المحضر الموقّع</span>
                              <InvIcon name="externalLink" size={12} />
                            </a>
                          )}
                        </div>
                        <button
                          type="button"
                          className="inv-appr-survey-toggle"
                          aria-expanded={surveyOpen}
                          onClick={() => void toggleSurveyExpand(op.id)}
                        >
                          <span>ملخص الاستبيان الإلكتروني</span>
                          <span className={`inv-ops-chevron${surveyOpen ? ' is-open' : ''}`}>
                            <InvIcon name="chevronDown" size={15} />
                          </span>
                        </button>
                      </div>

                      {savedEsign?.signatureData && (
                        <div className="inv-completed-esign-card" aria-label="معاينة التوقيع الإلكتروني المحفوظ">
                          <div className="inv-completed-esign-thumb">
                            <img
                              src={savedEsign.signatureData}
                              alt={`توقيع ${savedEsign.signerName ?? 'الإمام'}`}
                              className="inv-completed-esign-img"
                            />
                          </div>
                          <div className="inv-completed-esign-meta">
                            <span className="inv-completed-esign-title">
                              <InvIcon name="penTool" size={13} />
                              <span>توقيع المستلم المحفوظ (جاهز للطباعة في PDF)</span>
                            </span>
                            <div className="inv-completed-esign-details">
                              {savedEsign.signerName && (
                                <span>
                                  الموقّع: <strong>{savedEsign.signerName}</strong>
                                </span>
                              )}
                              {savedEsign.signerRole && (
                                <span>
                                  الصفة: <strong>{savedEsign.signerRole}</strong>
                                </span>
                              )}
                              {savedEsign.signedAt && (
                                <span>
                                  وقت التوقيع:{' '}
                                  <strong className="inv-num" dir="ltr">
                                    {formatInvDateTime(savedEsign.signedAt)}
                                  </strong>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {surveyOpen && (
                        <div className="inv-appr-survey-panel">
                          {isSurveyLoading && (
                            <p className="inv-ops-muted-msg">جارٍ تحميل بيانات الاستبيان…</p>
                          )}
                          {!isSurveyLoading && surveyErr && (
                            <div className="inv-form-error" role="alert">
                              {surveyErr}
                            </div>
                          )}
                          {!isSurveyLoading && !surveyErr && surveyData === null && (
                            <p className="inv-ops-muted-msg">
                              لا يوجد استبيان محفوظ لهذه العملية.
                            </p>
                          )}
                          {!isSurveyLoading && !surveyErr && surveyData && (
                            <div className="inv-appr-survey-content">
                              <div className="inv-appr-survey-meta">
                                <span>
                                  المصدر:{' '}
                                  <strong>
                                    {INV_SURVEY_SOURCE_LABELS[surveyData.submissionSource] ??
                                      surveyData.submissionSource}
                                  </strong>
                                </span>
                                {surveyData.respondentName && (
                                  <span>
                                    المستفيد: <strong>{surveyData.respondentName}</strong>
                                  </span>
                                )}
                                {surveyData.respondentPhone && (
                                  <span>
                                    الجوال:{' '}
                                    <strong className="inv-num" dir="ltr">
                                      {surveyData.respondentPhone}
                                    </strong>
                                  </span>
                                )}
                                {surveyData.newsChannel && (
                                  <span>
                                    وسيلة الأخبار: <strong>{surveyData.newsChannel}</strong>
                                  </span>
                                )}
                              </div>

                              {surveyData.initiatives.length > 0 && (
                                <div className="inv-appr-survey-initiatives">
                                  <span className="inv-appr-meta-label">المبادرات:</span>
                                  {surveyData.initiatives.map((init) => (
                                    <span key={init} className="inv-survey-summary-chip">
                                      {init}
                                    </span>
                                  ))}
                                </div>
                              )}

                              <div className="inv-appr-survey-grid">
                                {INV_SURVEY_QUESTIONS.map((q) => {
                                  const ans = surveyData.answers[q.key]
                                  return (
                                    <div key={q.key} className="inv-appr-survey-row">
                                      <span className="inv-survey-q-num inv-num">{q.index}</span>
                                      <span className="inv-appr-survey-q-text">{q.textAr}</span>
                                      <span className={`inv-appr-survey-ans inv-appr-survey-ans--${ans?.optionKey ?? 'none'}`}>
                                        {ans?.optionLabel ?? '—'}
                                      </span>
                                    </div>
                                  )
                                })}
                              </div>

                              {(surveyData.suggestions || surveyData.adminMessage) && (
                                <div className="inv-appr-survey-notes">
                                  {surveyData.suggestions && (
                                    <div>
                                      <strong>المقترحات:</strong> {surveyData.suggestions}
                                    </div>
                                  )}
                                  {surveyData.adminMessage && (
                                    <div>
                                      <strong>رسالة للإدارة:</strong> {surveyData.adminMessage}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })()}

                {/* Action Bar strictly scoped by Status & Permissions */}
                <div className="inv-appr-actions-bar">
                  <div className="inv-appr-action-buttons">
                    {isPending && canApprove && (
                      <>
                        <button
                          type="button"
                          className="inv-btn inv-btn--emerald"
                          disabled={isYearClosed || isBusy}
                          onClick={() => setApproveTarget(op)}
                        >
                          <InvIcon name="check" size={15} />
                          <span>اعتماد الطلب ✓</span>
                        </button>
                        <button
                          type="button"
                          className="inv-btn inv-btn--danger"
                          disabled={isYearClosed || isBusy}
                          onClick={() => {
                            setRejectTarget(op)
                            setRejectReason('')
                            setRejectFormError('')
                          }}
                        >
                          <InvIcon name="xCircle" size={15} />
                          <span>رفض ✕</span>
                        </button>
                      </>
                    )}

                    {canEditThisOp && (
                      <button
                        type="button"
                        className="inv-btn inv-btn--outline"
                        disabled={isYearClosed || isBusy}
                        onClick={() => setEditTarget(op)}
                      >
                        <InvIcon name="edit" size={15} />
                        <span>تعديل الطلب</span>
                      </button>
                    )}

                    {isAwaitingReceipt && canApprove && (
                      <>
                        <button
                          type="button"
                          className="inv-btn inv-btn--amber"
                          disabled={isYearClosed || isBusy}
                          onClick={() => {
                            setRestoreTarget(op)
                            setRestoreReason('')
                            setRestoreFormError('')
                          }}
                        >
                          <InvIcon name="rotateCcw" size={15} />
                          <span>استرداد إلى الاعتماد</span>
                        </button>
                        <button
                          type="button"
                          className="inv-btn inv-btn--danger"
                          disabled={isYearClosed || isBusy}
                          onClick={() => {
                            setRejectTarget(op)
                            setRejectReason('')
                            setRejectFormError('')
                          }}
                        >
                          <InvIcon name="xCircle" size={15} />
                          <span>رفض ✕</span>
                        </button>
                      </>
                    )}

                    {(isAwaitingReceipt || isCompleted) && onOpenOfficialForm && (
                      <button
                        type="button"
                        className="inv-btn inv-btn--emerald inv-appr-print-btn"
                        disabled={isBusy}
                        onClick={() => onOpenOfficialForm(op)}
                      >
                        <InvIcon name="forms" size={15} />
                        <span>فتح محضر التسليم</span>
                      </button>
                    )}

                    {(isRejected || isCompleted) && canApprove && (
                      <button
                        type="button"
                        className="inv-btn inv-btn--amber"
                        disabled={isYearClosed || isBusy}
                        onClick={() => {
                          setRestoreTarget(op)
                          setRestoreReason('')
                          setRestoreFormError('')
                        }}
                      >
                        <InvIcon name="rotateCcw" size={15} />
                        <span>استرداد إلى الاعتماد</span>
                      </button>
                    )}
                  </div>

                  {/* Expand / Collapse Decision Trail */}
                  <button
                    type="button"
                    className="inv-appr-trail-toggle"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(op.id)}
                  >
                    <span>سجل القرارات والتفاصيل</span>
                    <span className={`inv-ops-chevron${isExpanded ? ' is-open' : ''}`}>
                      <InvIcon name="chevronDown" size={15} />
                    </span>
                  </button>
                </div>

                {/* Expandable Decision Trail */}
                {isExpanded && (
                  <div className="inv-appr-trail-panel">
                    <div className="inv-appr-trail-summary">
                      <div>
                        <span>منشئ الطلب:</span>{' '}
                        <strong>{op.createdByName || '—'}</strong>{' '}
                        <span className="inv-num inv-meta-text">
                          ({formatInvDateTime(op.createdAt)})
                        </span>
                      </div>

                      {op.approvedAt && (
                        <div>
                          <span>اعتماد المدير:</span>{' '}
                          <strong>{op.approvedByName || '—'}</strong>{' '}
                          <span className="inv-num inv-meta-text">
                            ({formatInvDateTime(op.approvedAt)})
                          </span>
                        </div>
                      )}

                      {op.receivedConfirmedAt && (
                        <div>
                          <span>تأكيد الاستلام / الإتمام:</span>{' '}
                          <strong>{op.receivedConfirmedByName || '—'}</strong>{' '}
                          <span className="inv-num inv-meta-text">
                            ({formatInvDateTime(op.receivedConfirmedAt)})
                          </span>
                          {op.receiptMethod && (
                            <span className="inv-meta-text">
                              {' '}
                              — {RECEIPT_METHOD_LABELS[op.receiptMethod] ?? op.receiptMethod}
                            </span>
                          )}
                        </div>
                      )}

                      {op.rejectionReason && (
                        <div className="inv-appr-trail-reject">
                          <span>سبب الرفض المسجّل:</span> <strong>{op.rejectionReason}</strong>
                        </div>
                      )}
                    </div>

                    {op.decisionTrail.length > 0 && (
                      <ol className="inv-appr-timeline" aria-label="التسلسل الزمني للقرارات">
                        {op.decisionTrail.map((entry) => {
                          const extra = describeAuditEntryExtra(entry)
                          return (
                            <li key={entry.id} className="inv-appr-timeline-item">
                              <span className="inv-appr-timeline-dot" aria-hidden="true" />
                              <div className="inv-appr-timeline-content">
                                <div className="inv-appr-timeline-top">
                                  <strong>
                                    {INV_AUDIT_ACTION_LABELS[entry.action] ?? entry.action}
                                  </strong>
                                  <span className="inv-num inv-meta-text">
                                    {formatInvDateTime(entry.createdAt)}
                                  </span>
                                </div>
                                <div className="inv-appr-timeline-sub">
                                  <span>بواسطة: {entry.actorName || 'النظام'}</span>
                                  {extra && <span className="inv-appr-timeline-extra">{extra}</span>}
                                </div>
                              </div>
                            </li>
                          )
                        })}
                      </ol>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {/* 1. Approve Confirmation Modal */}
      {approveTarget && (
        <div
          className="inv-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyOpId) setApproveTarget(null)
          }}
        >
          <div
            className="inv-modal inv-modal--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-approve-modal-title"
          >
            <div className="inv-modal-header">
              <h2 id="inv-approve-modal-title">تأكيد اعتماد الطلب</h2>
              <button
                type="button"
                className="inv-modal-close"
                aria-label="إغلاق"
                disabled={Boolean(busyOpId)}
                onClick={() => setApproveTarget(null)}
              >
                <InvIcon name="close" size={18} />
              </button>
            </div>
            <div className="inv-modal-body">
              <div className="inv-adjust-summary">
                <strong>
                  العملية: <span className="inv-num">{approveTarget.operationCode}</span>
                </strong>
                <span>
                  النوع: {getTypeBadgeMeta(approveTarget).label} — عدد البنود:{' '}
                  <strong className="inv-num">{formatInvNumber(approveTarget.items.length)}</strong>
                </span>
                {approveTarget.mosqueName && <span>الجهة: {approveTarget.mosqueName}</span>}
              </div>

              <div
                className={`inv-appr-confirm-note ${
                  approveTarget.opType === 'supply'
                    ? 'inv-appr-confirm-note--supply'
                    : 'inv-appr-confirm-note--dispense'
                }`}
              >
                <InvIcon name="checkCircle" size={20} />
                <p>
                  {approveTarget.opType === 'supply'
                    ? 'هذه عملية توريد للمستودع: عند الاعتماد ستنتقل فوراً إلى حالة «مكتملة» وتُضاف جميع الكميات إلى أرصدة الأصناف في لوحة الجرد.'
                    : approveTarget.dispenseScope === 'external'
                      ? 'هذه عملية صرف خارجي: عند الاعتماد ستنتقل إلى «بانتظار الاستلام»، ولن يُخصم أي رصيد من المستودع نهائياً.'
                      : 'هذه عملية صرف داخلي: عند الاعتماد ستنتقل إلى «بانتظار الاستلام» بدون خصم أي رصيد الآن (يتم الخصم حصراً عند تأكيد الاستلام).'}
                </p>
              </div>

              <div className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  disabled={Boolean(busyOpId)}
                  onClick={() => setApproveTarget(null)}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  className="inv-btn inv-btn--primary"
                  disabled={Boolean(busyOpId)}
                  onClick={() => void handleConfirmApprove()}
                >
                  <InvIcon name="check" size={17} />
                  <span>{busyOpId ? 'جارٍ الاعتماد…' : 'اعتماد الطلب ✓'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. Reject Modal (Mandatory Reason) */}
      {rejectTarget && (
        <div
          className="inv-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyOpId) setRejectTarget(null)
          }}
        >
          <div
            className="inv-modal inv-modal--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-reject-modal-title"
          >
            <div className="inv-modal-header">
              <h2 id="inv-reject-modal-title">
                رفض الطلب <span className="inv-num">{rejectTarget.operationCode}</span>
              </h2>
              <button
                type="button"
                className="inv-modal-close"
                aria-label="إغلاق"
                disabled={Boolean(busyOpId)}
                onClick={() => setRejectTarget(null)}
              >
                <InvIcon name="close" size={18} />
              </button>
            </div>
            <form className="inv-modal-body" onSubmit={handleConfirmReject} noValidate>
              <p className="inv-archive-desc">
                سيتم تحويل الطلب إلى حالة <strong>«مرفوضة»</strong> دون أي تأثير على أرصدة
                المستودع. يمكنك استرداده لاحقاً إلى الاعتماد عند الحاجة.
              </p>

              <label className="inv-field">
                <span>سبب الرفض (إلزامي)</span>
                <textarea
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => {
                    setRejectReason(e.target.value)
                    if (rejectFormError) setRejectFormError('')
                  }}
                  placeholder="اكتب سبب رفض الطلب بوضوح…"
                  maxLength={2000}
                  required
                  disabled={Boolean(busyOpId)}
                />
              </label>

              {rejectFormError && (
                <div className="inv-form-error" role="alert">
                  {rejectFormError}
                </div>
              )}

              <div className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  disabled={Boolean(busyOpId)}
                  onClick={() => setRejectTarget(null)}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="inv-btn inv-btn--danger"
                  disabled={Boolean(busyOpId)}
                >
                  <InvIcon name="xCircle" size={17} />
                  <span>{busyOpId ? 'جارٍ الرفض…' : 'تأكيد الرفض ✕'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. Restore to Approval Modal */}
      {restoreTarget && (
        <div
          className="inv-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyOpId) setRestoreTarget(null)
          }}
        >
          <div
            className="inv-modal inv-modal--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-restore-modal-title"
          >
            <div className="inv-modal-header">
              <h2 id="inv-restore-modal-title">
                استرداد إلى الاعتماد <span className="inv-num">{restoreTarget.operationCode}</span>
              </h2>
              <button
                type="button"
                className="inv-modal-close"
                aria-label="إغلاق"
                disabled={Boolean(busyOpId)}
                onClick={() => setRestoreTarget(null)}
              >
                <InvIcon name="close" size={18} />
              </button>
            </div>
            <form className="inv-modal-body" onSubmit={handleConfirmRestore} noValidate>
              {restoreTarget.status === 'completed' ? (
                <div className="inv-appr-edit-warning" role="alert">
                  <InvIcon name="alert" size={20} />
                  <div>
                    <strong>تنبيه عكس الأثر المخزني التلقائي</strong>
                    <p>
                      {restoreTarget.opType === 'supply'
                        ? 'هذه عملية توريد مكتملة؛ عند الاسترداد إلى الاعتماد سيتم عكس الأثر المخزني تلقائياً بخصم الكميات المضافة سابقاً من «المورّد».'
                        : restoreTarget.dispenseScope === 'internal'
                          ? 'هذه عملية صرف داخلي مكتملة؛ عند الاسترداد إلى الاعتماد سيتم عكس الأثر المخزني تلقائياً بإرجاع الكميات المخصومة إلى رصيد المستودع.'
                          : 'هذه عملية صرف خارجي مكتملة (لا أثر على الأرصدة). ستُعاد إلى حالة «قيد اعتماد المدير».'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="inv-archive-desc">
                  ستُعاد العملية إلى حالة <strong>«قيد اعتماد المدير»</strong> مع تفريغ قرار
                  الاعتماد أو الرفض السابق وإلغاء أي روابط توقيع غير مستخدمة.
                </p>
              )}

              <label className="inv-field">
                <span>سبب الاسترداد (اختياري)</span>
                <textarea
                  rows={2}
                  value={restoreReason}
                  onChange={(e) => setRestoreReason(e.target.value)}
                  placeholder="مثال: تصحيح كمية أو مراجعة بيانات المستلم…"
                  maxLength={2000}
                  disabled={Boolean(busyOpId)}
                />
              </label>

              {restoreFormError && (
                <div className="inv-form-error" role="alert">
                  {restoreFormError}
                </div>
              )}

              <div className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  disabled={Boolean(busyOpId)}
                  onClick={() => setRestoreTarget(null)}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="inv-btn inv-btn--amber"
                  disabled={Boolean(busyOpId)}
                >
                  <InvIcon name="rotateCcw" size={16} />
                  <span>{busyOpId ? 'جارٍ الاسترداد…' : 'تأكيد الاسترداد إلى الاعتماد'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. Edit Operation Modal */}
      {editTarget && (
        <OperationEditModal
          operation={editTarget}
          categories={categories}
          items={yearItems}
          itemsLoading={yearItemsLoading}
          onClose={() => setEditTarget(null)}
          onSaved={handleOperationEdited}
        />
      )}

      {/* 5. Confirm Manual Receipt + 9-Question Survey Modal (Batch 6) */}
      {confirmReceiptTarget && (
        <ConfirmReceiptModal
          operation={confirmReceiptTarget}
          onClose={() => setConfirmReceiptTarget(null)}
          onConfirmed={handleReceiptConfirmed}
        />
      )}

      {/* 6. Direct Electronic Signature + 9-Question Survey Modal (Batch 7) */}
      {directEsignTarget && (
        <DirectEsignModal
          operation={directEsignTarget}
          onClose={() => setDirectEsignTarget(null)}
          onSigned={handleDirectEsignConfirmed}
        />
      )}

      {/* 7. Temporary Link & Local QR Modal for Imam (Batch 7) */}
      {qrEsignTarget && (
        <EsignQrModal
          operation={qrEsignTarget}
          onClose={() => {
            setQrEsignTarget(null)
            refreshAll()
          }}
        />
      )}
    </div>
  )
}
