import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchInventoryAuditLogs,
  fetchInventoryHistory,
  fetchInventoryYears,
  getInventoryAttachmentFileUrl,
  getInventoryErrorMessage,
} from '../api/inventoryApi'
import {
  formatInvDateTime,
  formatInvFileSize,
  formatInvNumber,
  INV_AUDIT_ACTION_LABELS,
  INV_OPERATION_STATUS_LABELS,
  INV_RECEIPT_METHOD_LABELS,
  type InvAuditLogEntryDto,
  type InvBootstrapResponse,
  type InvHistoryOperationDto,
  type InvHistoryResponse,
  type InvOperationDto,
  type InvYearSummaryDto,
} from '../domain/contracts'
import type { InvHistoryFilters } from '../domain/yearArchive'
import { InvIcon } from './InvIcons'

type HistorySubTab = 'operations' | 'audit' | 'years'

const INITIAL_FILTERS: InvHistoryFilters = {
  search: '',
  opType: 'all',
  dispenseScope: 'all',
  status: 'all',
  receiptMethod: 'all',
  dateFrom: '',
  dateTo: '',
  category: 'all',
}

const ENTITY_TYPE_LABELS: Record<string, string> = {
  inv_item: 'صنف جرد',
  inv_operation: 'عملية صرف / توريد',
  inv_year: 'سنة مالية',
  inv_attachment: 'مرفق',
  inv_survey: 'استبيان رضا',
}

const ROLE_LABELS: Record<string, string> = {
  manager: 'المدير',
  full_access: 'صلاحيات كاملة',
  keeper: 'أمين المستودع',
  beneficiary_public: 'إمام / مستفيد (QR)',
}

const SUBMISSION_SOURCE_LABELS: Record<string, string> = {
  staff_entry: 'إدخال الموظف (ورقي)',
  imam_direct: 'توقيع إلكتروني مباشر',
  imam_qr: 'توقيع إلكتروني عبر QR',
}

function getAuditBadgeTone(action: string): 'emerald' | 'amber' | 'rose' | 'sky' | 'neutral' {
  if (
    action === 'operation_approved'
    || action === 'operation_receipt_confirmed'
    || action === 'receipt_confirmed_manual'
    || action === 'receipt_confirmed_esign_direct'
    || action === 'receipt_confirmed_esign_qr'
    || action === 'item_created'
  ) {
    return 'emerald'
  }
  if (action === 'operation_rejected' || action === 'item_archived' || action === 'esign_token_revoked') {
    return 'rose'
  }
  if (
    action === 'year_closed_and_rolled_over'
    || action === 'item_adjusted'
    || action === 'operation_restored'
  ) {
    return 'amber'
  }
  if (action === 'esign_token_created' || action === 'operation_created' || action === 'operation_edited') {
    return 'sky'
  }
  return 'neutral'
}

function formatAuditDetails(entry: InvAuditLogEntryDto): string {
  const d = entry.details ?? {}
  const parts: string[] = []
  if (typeof d.operationCode === 'string' && d.operationCode) {
    parts.push(`العملية: ${d.operationCode}`)
  }
  if (typeof d.mosqueName === 'string' && d.mosqueName) {
    parts.push(`الجهة: ${d.mosqueName}`)
  }
  if (typeof d.nameAr === 'string' && d.nameAr) {
    parts.push(`الصنف: ${d.nameAr}`)
  }
  if (typeof d.itemNameAr === 'string' && d.itemNameAr) {
    parts.push(`الصنف: ${d.itemNameAr}`)
  }
  if (typeof d.deltaQty === 'number') {
    parts.push(`التسوية: ${d.deltaQty > 0 ? `+${d.deltaQty}` : String(d.deltaQty)}`)
  }
  if (typeof d.yearNumber === 'number' && typeof d.nextYear === 'number') {
    parts.push(`ترحيل ${d.yearNumber} ← ${d.nextYear}`)
  }
  if (typeof d.rolledOverItemsCount === 'number') {
    parts.push(`الأصناف المرحّلة: ${formatInvNumber(d.rolledOverItemsCount)}`)
  }
  if (typeof d.totalClosingBalance === 'number') {
    parts.push(`إجمالي الأرصدة: ${formatInvNumber(d.totalClosingBalance)}`)
  }
  if (typeof d.signerName === 'string' && d.signerName) {
    parts.push(`الموقّع: ${d.signerName}`)
  }
  if (typeof d.rejectionReason === 'string' && d.rejectionReason) {
    parts.push(`السبب: ${d.rejectionReason}`)
  }
  if (typeof d.reason === 'string' && d.reason) {
    parts.push(`السبب: ${d.reason}`)
  }
  if (typeof d.fileName === 'string' && d.fileName) {
    parts.push(`الملف: ${d.fileName}`)
  }
  return parts.length > 0 ? parts.join(' • ') : `المرجع: ${entry.entityId.slice(0, 8)}`
}

export interface HistoryViewProps {
  bootstrap: InvBootstrapResponse
  onSelectYear?: (yearNumber: number) => void
  onOpenOfficialForm?: (operation: InvOperationDto) => void
  onOpenCloseYearModal?: (yearNumber: number) => void
}

export function HistoryView({
  bootstrap,
  onSelectYear,
  onOpenOfficialForm,
  onOpenCloseYearModal,
}: HistoryViewProps) {
  const activeYearNumber = bootstrap.activeYear?.year_number ?? 2026
  const canManageYears = bootstrap.user.permissions.canManageYears

  const [subTab, setSubTab] = useState<HistorySubTab>('operations')

  // Operations history state
  const [filters, setFilters] = useState<InvHistoryFilters>(INITIAL_FILTERS)
  const [historyData, setHistoryData] = useState<InvHistoryResponse | null>(null)
  const [historyLoading, setHistoryLoading] = useState<boolean>(true)
  const [historyError, setHistoryError] = useState<string>('')
  const [expandedOpId, setExpandedOpId] = useState<string | null>(null)
  const [historyTick, setHistoryTick] = useState<number>(0)

  // Audit logs state
  const [auditAction, setAuditAction] = useState<string>('all')
  const [auditSearch, setAuditSearch] = useState<string>('')
  const [auditLogs, setAuditLogs] = useState<InvAuditLogEntryDto[]>([])
  const [auditLoading, setAuditLoading] = useState<boolean>(false)
  const [auditError, setAuditError] = useState<string>('')
  const [auditTick, setAuditTick] = useState<number>(0)

  // Fiscal years archive state
  const [yearsList, setYearsList] = useState<InvYearSummaryDto[]>([])
  const [yearsLoading, setYearsLoading] = useState<boolean>(false)
  const [yearsError, setYearsError] = useState<string>('')
  const [yearsTick, setYearsTick] = useState<number>(0)

  const hasActiveFilters = useMemo(() => {
    return Boolean(
      filters.search?.trim()
      || (filters.opType && filters.opType !== 'all')
      || (filters.dispenseScope && filters.dispenseScope !== 'all')
      || (filters.status && filters.status !== 'all')
      || (filters.receiptMethod && filters.receiptMethod !== 'all')
      || filters.dateFrom?.trim()
      || filters.dateTo?.trim()
      || (filters.category && filters.category !== 'all'),
    )
  }, [filters])

  // Load Operations History
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(async () => {
      setHistoryLoading(true)
      setHistoryError('')
      try {
        const res = await fetchInventoryHistory(
          {
            year: activeYearNumber,
            ...filters,
          },
          controller.signal,
        )
        if (!active || controller.signal.aborted) return
        setHistoryData(res)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setHistoryError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setHistoryLoading(false)
        }
      }
    }, filters.search ? 180 : 0)

    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activeYearNumber, filters, historyTick])

  // Load Audit Logs when Audit sub-tab is active
  useEffect(() => {
    if (subTab !== 'audit') return
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(async () => {
      setAuditLoading(true)
      setAuditError('')
      try {
        const res = await fetchInventoryAuditLogs(
          {
            year: activeYearNumber,
            action: auditAction,
            search: auditSearch,
            limit: 150,
          },
          controller.signal,
        )
        if (!active || controller.signal.aborted) return
        setAuditLogs(res.logs)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setAuditError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setAuditLoading(false)
        }
      }
    }, auditSearch ? 180 : 0)

    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [subTab, activeYearNumber, auditAction, auditSearch, auditTick])

  // Load Fiscal Years Archive when Years sub-tab is active
  useEffect(() => {
    if (subTab !== 'years') return
    const controller = new AbortController()
    let active = true

    async function loadYears() {
      setYearsLoading(true)
      setYearsError('')
      try {
        const res = await fetchInventoryYears(controller.signal)
        if (!active || controller.signal.aborted) return
        setYearsList(res.years)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setYearsError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setYearsLoading(false)
        }
      }
    }

    void loadYears()
    return () => {
      active = false
      controller.abort()
    }
  }, [subTab, yearsTick, bootstrap.years])

  const resetFilters = useCallback(() => {
    setFilters(INITIAL_FILTERS)
  }, [])

  const summary = historyData?.summary ?? {
    totalOperations: 0,
    completedCount: 0,
    internalDispenseCount: 0,
    externalDispenseCount: 0,
    supplyCount: 0,
    surveysCount: 0,
    totalDispensedQty: 0,
    totalSuppliedQty: 0,
  }

  return (
    <div className="inv-history-page">
      {/* Hero Banner */}
      <section className="inv-bento-hero" aria-label="السجل والأرشيف وسجل التدقيق">
        <div className="inv-bento-hero-text">
          <h1>السجل والأرشيف</h1>
          <p>
            سجل عمليات الصرف والتوريد، وسجل التدقيق والنشاطات، وأرشيف السنوات المالية لسنة{' '}
            <strong className="inv-num">{activeYearNumber}</strong>.
          </p>
        </div>
        <div className="inv-hero-meta">
          <span className="inv-status-pill inv-status-pill--neutral">
            الكميات المصروفة:{' '}
            <strong className="inv-num">{formatInvNumber(summary.totalDispensedQty)}</strong>
          </span>
          <span className="inv-status-pill inv-status-pill--neutral">
            الكميات المورّدة:{' '}
            <strong className="inv-num">{formatInvNumber(summary.totalSuppliedQty)}</strong>
          </span>
        </div>
      </section>

      {/* Top KPI Cards Strip */}
      <section className="inv-history-kpis" aria-label="إحصائيات السجل الفورية">
        <article className="inv-history-kpi-card">
          <span className="inv-history-kpi-label">إجمالي العمليات</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.totalOperations)}
          </strong>
        </article>
        <article className="inv-history-kpi-card inv-history-kpi-card--emerald">
          <span className="inv-history-kpi-label">المكتملة</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.completedCount)}
          </strong>
        </article>
        <article className="inv-history-kpi-card inv-history-kpi-card--sky">
          <span className="inv-history-kpi-label">الصرف الداخلي</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.internalDispenseCount)}
          </strong>
        </article>
        <article className="inv-history-kpi-card inv-history-kpi-card--amber">
          <span className="inv-history-kpi-label">الصرف الخارجي</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.externalDispenseCount)}
          </strong>
        </article>
        <article className="inv-history-kpi-card">
          <span className="inv-history-kpi-label">التوريد</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.supplyCount)}
          </strong>
        </article>
        <article className="inv-history-kpi-card inv-history-kpi-card--emerald">
          <span className="inv-history-kpi-label">الاستبيانات الموثّقة</span>
          <strong className="inv-history-kpi-value inv-num">
            {formatInvNumber(summary.surveysCount)}
          </strong>
        </article>
      </section>

      {/* 3-View Switcher inside History Tab */}
      <nav className="inv-history-subtabs" aria-label="أقسام السجل">
        <button
          type="button"
          className={`inv-history-subtab${subTab === 'operations' ? ' is-active' : ''}`}
          onClick={() => setSubTab('operations')}
          aria-pressed={subTab === 'operations'}
        >
          <InvIcon name="log" size={16} />
          <span>سجل العمليات</span>
          <span className="inv-history-subtab-badge inv-num">
            {formatInvNumber(historyData?.filteredCount ?? summary.totalOperations)}
          </span>
        </button>

        <button
          type="button"
          className={`inv-history-subtab${subTab === 'audit' ? ' is-active' : ''}`}
          onClick={() => setSubTab('audit')}
          aria-pressed={subTab === 'audit'}
        >
          <InvIcon name="shield" size={16} />
          <span>سجل التدقيق والنشاطات</span>
        </button>

        <button
          type="button"
          className={`inv-history-subtab${subTab === 'years' ? ' is-active' : ''}`}
          onClick={() => setSubTab('years')}
          aria-pressed={subTab === 'years'}
        >
          <InvIcon name="calendar" size={16} />
          <span>أرشيف السنوات المالية</span>
          <span className="inv-history-subtab-badge inv-num">
            {formatInvNumber(bootstrap.years.length)}
          </span>
        </button>
      </nav>

      {/* ==================== SUB-TAB 1: OPERATIONS HISTORY ==================== */}
      {subTab === 'operations' && (
        <div className="inv-history-section">
          {/* Advanced Filters Bento Card */}
          <section className="inv-bento-card inv-history-filters-card" aria-label="فلترة سجل العمليات">
            <div className="inv-history-filters-grid">
              <label className="inv-history-field inv-history-field--search">
                <span>بحث فوري</span>
                <div className="inv-history-search-box">
                  <InvIcon name="search" size={16} />
                  <input
                    type="search"
                    value={filters.search ?? ''}
                    onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                    placeholder="رقم العملية، المسجد/الجهة، الإمام، المستلم، اسم الصنف…"
                  />
                </div>
              </label>

              <label className="inv-history-field">
                <span>نوع العملية</span>
                <select
                  value={filters.opType ?? 'all'}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      opType: e.target.value as InvHistoryFilters['opType'],
                      dispenseScope: e.target.value === 'supply' ? 'all' : prev.dispenseScope,
                    }))
                  }
                >
                  <option value="all">الكل</option>
                  <option value="dispense">صرف</option>
                  <option value="supply">توريد</option>
                </select>
              </label>

              <label className="inv-history-field">
                <span>نطاق الصرف</span>
                <select
                  value={filters.dispenseScope ?? 'all'}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      dispenseScope: e.target.value as InvHistoryFilters['dispenseScope'],
                    }))
                  }
                  disabled={filters.opType === 'supply'}
                >
                  <option value="all">الكل</option>
                  <option value="internal">صرف داخلي (من المستودع)</option>
                  <option value="external">صرف خارجي (خارج المستودع)</option>
                </select>
              </label>

              <label className="inv-history-field">
                <span>الحالة</span>
                <select
                  value={filters.status ?? 'all'}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      status: e.target.value as InvHistoryFilters['status'],
                    }))
                  }
                >
                  <option value="all">جميع الحالات</option>
                  <option value="completed">مكتملة</option>
                  <option value="awaiting_receipt">بانتظار الاستلام</option>
                  <option value="pending_approval">قيد اعتماد المدير</option>
                  <option value="pending_edit_approval">موافقة تعديل</option>
                  <option value="rejected">مرفوضة</option>
                </select>
              </label>

              <label className="inv-history-field">
                <span>طريقة الاستلام</span>
                <select
                  value={filters.receiptMethod ?? 'all'}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      receiptMethod: e.target.value as InvHistoryFilters['receiptMethod'],
                    }))
                  }
                >
                  <option value="all">الكل</option>
                  <option value="manual_attachment">مرفق ورقي موقّع</option>
                  <option value="electronic_direct">توقيع إلكتروني مباشر</option>
                  <option value="electronic_qr">توقيع إلكتروني عبر QR</option>
                </select>
              </label>

              <label className="inv-history-field">
                <span>التصنيف</span>
                <select
                  value={filters.category ?? 'all'}
                  onChange={(e) => setFilters((prev) => ({ ...prev, category: e.target.value }))}
                >
                  <option value="all">جميع الأقسام</option>
                  {bootstrap.categories.map((cat) => (
                    <option key={cat.id} value={cat.code}>
                      {cat.name_ar}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inv-history-field">
                <span>من تاريخ</span>
                <input
                  type="date"
                  className="inv-num"
                  value={filters.dateFrom ?? ''}
                  onChange={(e) => setFilters((prev) => ({ ...prev, dateFrom: e.target.value }))}
                />
              </label>

              <label className="inv-history-field">
                <span>إلى تاريخ</span>
                <input
                  type="date"
                  className="inv-num"
                  value={filters.dateTo ?? ''}
                  onChange={(e) => setFilters((prev) => ({ ...prev, dateTo: e.target.value }))}
                />
              </label>
            </div>

            <div className="inv-history-filters-footer">
              <span className="inv-history-result-count">
                عرض <strong className="inv-num">{formatInvNumber(historyData?.filteredCount ?? 0)}</strong>{' '}
                من أصل <strong className="inv-num">{formatInvNumber(historyData?.totalCount ?? 0)}</strong>{' '}
                عملية في سنة <strong className="inv-num">{activeYearNumber}</strong>
              </span>
              <div className="inv-history-filter-actions">
                {hasActiveFilters && (
                  <button
                    type="button"
                    className="inv-btn inv-btn--secondary inv-btn--sm"
                    onClick={resetFilters}
                  >
                    <InvIcon name="rotateCcw" size={14} />
                    <span>مسح الفلاتر</span>
                  </button>
                )}
                <button
                  type="button"
                  className="inv-btn inv-btn--secondary inv-btn--sm"
                  onClick={() => setHistoryTick((t) => t + 1)}
                >
                  <InvIcon name="refresh" size={14} />
                  <span>تحديث</span>
                </button>
              </div>
            </div>
          </section>

          {/* Operations List */}
          {historyError ? (
            <section className="inv-state-card inv-state-card--error" role="alert">
              <h3>تعذّر تحميل سجل العمليات</h3>
              <p>{historyError}</p>
              <button
                type="button"
                className="inv-retry-btn"
                onClick={() => setHistoryTick((t) => t + 1)}
              >
                <InvIcon name="refresh" size={16} />
                <span>إعادة المحاولة</span>
              </button>
            </section>
          ) : historyLoading && !historyData ? (
            <section className="inv-state-card" role="status">
              <div className="inv-skeleton-bar" style={{ inlineSize: '45%' }} />
              <div className="inv-skeleton-bar" style={{ inlineSize: '78%' }} />
              <p>جارٍ تحميل سجل العمليات…</p>
            </section>
          ) : (historyData?.operations.length ?? 0) === 0 ? (
            <section className="inv-bento-card">
              <div className="inv-empty-box">
                <span className="inv-empty-icon">
                  <InvIcon name="log" size={24} />
                </span>
                <h3>لا توجد عمليات مطابقة للبحث</h3>
                <p>
                  {hasActiveFilters
                    ? 'جرّب تعديل خيارات الفلترة أو مسح الفلاتر لعرض جميع عمليات هذه السنة.'
                    : `لم تُسجَّل أي عمليات في السنة المالية ${activeYearNumber} حتى الآن.`}
                </p>
              </div>
            </section>
          ) : (
            <div className="inv-history-ops-list">
              {historyData!.operations.map((op) => (
                <HistoryOperationCard
                  key={op.id}
                  operation={op}
                  expanded={expandedOpId === op.id}
                  onToggle={() => setExpandedOpId((curr) => (curr === op.id ? null : op.id))}
                  onOpenOfficialForm={onOpenOfficialForm}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 2: AUDIT LOGS ==================== */}
      {subTab === 'audit' && (
        <div className="inv-history-section">
          <section className="inv-bento-card inv-history-audit-toolbar" aria-label="فلترة سجل التدقيق">
            <label className="inv-history-field inv-history-field--search">
              <span>بحث في التدقيق</span>
              <div className="inv-history-search-box">
                <InvIcon name="search" size={16} />
                <input
                  type="search"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="اسم الموظف، رقم العملية، اسم الصنف، سبب التسوية…"
                />
              </div>
            </label>

            <label className="inv-history-field">
              <span>نوع الحدث</span>
              <select value={auditAction} onChange={(e) => setAuditAction(e.target.value)}>
                <option value="all">جميع الأحداث</option>
                {Object.entries(INV_AUDIT_ACTION_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <div className="inv-history-audit-refresh">
              <button
                type="button"
                className="inv-btn inv-btn--secondary inv-btn--sm"
                onClick={() => setAuditTick((t) => t + 1)}
              >
                <InvIcon name="refresh" size={14} />
                <span>تحديث</span>
              </button>
            </div>
          </section>

          {auditError ? (
            <section className="inv-state-card inv-state-card--error" role="alert">
              <h3>تعذّر تحميل سجل التدقيق</h3>
              <p>{auditError}</p>
              <button
                type="button"
                className="inv-retry-btn"
                onClick={() => setAuditTick((t) => t + 1)}
              >
                <InvIcon name="refresh" size={16} />
                <span>إعادة المحاولة</span>
              </button>
            </section>
          ) : auditLoading && auditLogs.length === 0 ? (
            <section className="inv-state-card" role="status">
              <div className="inv-skeleton-bar" style={{ inlineSize: '50%' }} />
              <div className="inv-skeleton-bar" style={{ inlineSize: '82%' }} />
              <p>جارٍ تحميل سجل التدقيق والنشاطات…</p>
            </section>
          ) : auditLogs.length === 0 ? (
            <section className="inv-bento-card">
              <div className="inv-empty-box">
                <span className="inv-empty-icon">
                  <InvIcon name="shield" size={24} />
                </span>
                <h3>لا توجد نشاطات مسجّلة</h3>
                <p>لم تُسجَّل أحداث تدقيق مطابقة للفلتر في السنة المالية {activeYearNumber}.</p>
              </div>
            </section>
          ) : (
            <section className="inv-bento-card inv-audit-list-card" aria-label="الجدول الزمني للتدقيق">
              <ol className="inv-audit-timeline">
                {auditLogs.map((entry) => {
                  const tone = getAuditBadgeTone(entry.action)
                  const actionLabel = INV_AUDIT_ACTION_LABELS[entry.action] ?? entry.action
                  const entityLabel = ENTITY_TYPE_LABELS[entry.entityType] ?? entry.entityType
                  const roleLabel = entry.actorRole ? (ROLE_LABELS[entry.actorRole] ?? entry.actorRole) : ''
                  return (
                    <li key={entry.id} className="inv-audit-row">
                      <span className={`inv-audit-dot inv-audit-dot--${tone}`} aria-hidden="true" />
                      <div className="inv-audit-content">
                        <div className="inv-audit-row-top">
                          <div className="inv-audit-badges">
                            <span className={`inv-audit-action-badge inv-audit-action-badge--${tone}`}>
                              {actionLabel}
                            </span>
                            <span className="inv-audit-entity-pill">{entityLabel}</span>
                          </div>
                          <time className="inv-audit-time inv-num">
                            {formatInvDateTime(entry.createdAt)}
                          </time>
                        </div>
                        <p className="inv-audit-details">{formatAuditDetails(entry)}</p>
                        <div className="inv-audit-actor">
                          <InvIcon name="user" size={13} />
                          <strong>{entry.actorName || 'النظام'}</strong>
                          {roleLabel && <span className="inv-audit-actor-role">({roleLabel})</span>}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 3: FISCAL YEARS ARCHIVE ==================== */}
      {subTab === 'years' && (
        <div className="inv-history-section">
          {yearsError ? (
            <section className="inv-state-card inv-state-card--error" role="alert">
              <h3>تعذّر تحميل أرشيف السنوات المالية</h3>
              <p>{yearsError}</p>
              <button
                type="button"
                className="inv-retry-btn"
                onClick={() => setYearsTick((t) => t + 1)}
              >
                <InvIcon name="refresh" size={16} />
                <span>إعادة المحاولة</span>
              </button>
            </section>
          ) : yearsLoading && yearsList.length === 0 ? (
            <section className="inv-state-card" role="status">
              <div className="inv-skeleton-bar" style={{ inlineSize: '40%' }} />
              <div className="inv-skeleton-bar" style={{ inlineSize: '70%' }} />
              <p>جارٍ تحميل السنوات المالية…</p>
            </section>
          ) : (
            <div className="inv-years-grid">
              {yearsList.map((yr) => {
                const isCurrent = yr.year === activeYearNumber
                return (
                  <article
                    key={yr.id}
                    className={`inv-year-card${yr.isClosed ? ' is-closed' : ' is-open'}${isCurrent ? ' is-current' : ''}`}
                  >
                    <header className="inv-year-card-head">
                      <div className="inv-year-card-title">
                        <span className="inv-year-number inv-num">{yr.year}</span>
                        <span
                          className={`inv-year-status-badge ${yr.isClosed ? 'is-closed' : 'is-open'}`}
                        >
                          <InvIcon name={yr.isClosed ? 'lock' : 'checkCircle'} size={13} />
                          <span>{yr.isClosed ? 'مغلقة — أرشيف' : 'مفتوحة'}</span>
                        </span>
                      </div>
                      {isCurrent && (
                        <span className="inv-year-viewing-pill">السنة المعروضة حالياً</span>
                      )}
                    </header>

                    {yr.isClosed && (
                      <p className="inv-year-closed-meta">
                        أُغلقت بتاريخ{' '}
                        <strong className="inv-num">{formatInvDateTime(yr.closedAt)}</strong>
                        {yr.closedByName ? ` بواسطة ${yr.closedByName}` : ''}
                      </p>
                    )}

                    <dl className="inv-year-stats">
                      <div>
                        <dt>الأصناف النشطة</dt>
                        <dd className="inv-num">{formatInvNumber(yr.activeItemsCount)}</dd>
                      </div>
                      <div>
                        <dt>العمليات المكتملة</dt>
                        <dd className="inv-num">{formatInvNumber(yr.completedOpsCount)}</dd>
                      </div>
                      <div>
                        <dt>العمليات المفتوحة</dt>
                        <dd className={`inv-num${yr.openOpsCount > 0 ? ' is-warn' : ''}`}>
                          {formatInvNumber(yr.openOpsCount)}
                        </dd>
                      </div>
                      <div>
                        <dt>الاستبيانات</dt>
                        <dd className="inv-num">{formatInvNumber(yr.surveysCount)}</dd>
                      </div>
                    </dl>

                    <footer className="inv-year-card-actions">
                      {!isCurrent && onSelectYear && (
                        <button
                          type="button"
                          className="inv-btn inv-btn--secondary inv-btn--sm"
                          onClick={() => onSelectYear(yr.year)}
                        >
                          <InvIcon name="calendar" size={15} />
                          <span>استعراض هذه السنة</span>
                        </button>
                      )}
                      {!yr.isClosed && canManageYears && onOpenCloseYearModal && (
                        <button
                          type="button"
                          className="inv-btn inv-btn--amber inv-btn--sm"
                          onClick={() => onOpenCloseYearModal(yr.year)}
                        >
                          <InvIcon name="lock" size={15} />
                          <span>
                            إغلاق <span className="inv-num">{yr.year}</span> والترحيل لـ{' '}
                            <span className="inv-num">{yr.year + 1}</span> →
                          </span>
                        </button>
                      )}
                    </footer>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function HistoryOperationCard({
  operation: op,
  expanded,
  onToggle,
  onOpenOfficialForm,
}: {
  operation: InvHistoryOperationDto
  expanded: boolean
  onToggle: () => void
  onOpenOfficialForm?: (operation: InvOperationDto) => void
}) {
  const totalQty = useMemo(
    () => op.items.reduce((sum, item) => sum + item.quantity, 0),
    [op.items],
  )

  const typeLabel =
    op.opType === 'supply'
      ? 'توريد للمستودع'
      : op.dispenseScope === 'external'
        ? 'صرف خارجي'
        : 'صرف داخلي'

  const typeClass =
    op.opType === 'supply'
      ? 'is-supply'
      : op.dispenseScope === 'external'
        ? 'is-external'
        : 'is-internal'

  const receiptLabel = op.receiptMethod
    ? (INV_RECEIPT_METHOD_LABELS[op.receiptMethod] ?? op.receiptMethod)
    : null

  return (
    <article className={`inv-history-op-card${expanded ? ' is-expanded' : ''}`}>
      <div className="inv-history-op-head" onClick={onToggle} role="button" tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggle()
          }
        }}
        aria-expanded={expanded}
      >
        <div className="inv-history-op-main">
          <div className="inv-history-op-badges">
            <span className="inv-history-op-code inv-num">{op.operationCode}</span>
            <span className={`inv-history-type-badge ${typeClass}`}>{typeLabel}</span>
            <span className={`inv-status-pill inv-status-pill--${op.status}`}>
              {INV_OPERATION_STATUS_LABELS[op.status]}
            </span>
            {receiptLabel && (
              <span className="inv-history-meta-pill">
                <InvIcon name={op.receiptMethod === 'electronic_qr' ? 'qrCode' : op.receiptMethod === 'electronic_direct' ? 'penTool' : 'paperclip'} size={12} />
                <span>{receiptLabel}</span>
              </span>
            )}
            {op.survey && (
              <span className="inv-history-meta-pill inv-history-meta-pill--survey">
                <InvIcon name="checkCircle" size={12} />
                <span>استبيان موثّق</span>
              </span>
            )}
          </div>

          <div className="inv-history-op-info">
            <strong>{op.mosqueName || (op.opType === 'supply' ? 'توريد للمستودع' : 'بدون اسم جهة')}</strong>
            {op.district && <span className="inv-history-op-district">حي {op.district}</span>}
            {op.imamName && <span className="inv-history-op-sep">• الإمام/المسؤول: {op.imamName}</span>}
            {op.receiverName && <span className="inv-history-op-sep">• المستلم: {op.receiverName}</span>}
          </div>
        </div>

        <div className="inv-history-op-side">
          <div className="inv-history-op-metrics">
            <span className="inv-history-op-date inv-num">
              {op.operationDate || op.createdAt.slice(0, 10)}
            </span>
            <span className="inv-history-op-qty">
              <strong className="inv-num">{formatInvNumber(op.items.length)}</strong> بنود • الكمية{' '}
              <strong className="inv-num">{formatInvNumber(totalQty)}</strong>
            </span>
          </div>
          <span className={`inv-history-chevron${expanded ? ' is-open' : ''}`}>
            <InvIcon name="chevronDown" size={18} />
          </span>
        </div>
      </div>

      {expanded && (
        <div className="inv-history-op-details">
          {/* Quick Actions Bar */}
          <div className="inv-history-op-actions-bar">
            <div className="inv-history-op-actors">
              {op.createdByName && <span>أُنشئ بواسطة: <strong>{op.createdByName}</strong></span>}
              {op.approvedByName && (
                <span>• اعتمد بواسطة: <strong>{op.approvedByName}</strong></span>
              )}
              {op.delivererName && <span>• المسلِّم: <strong>{op.delivererName}</strong></span>}
            </div>
            {onOpenOfficialForm && (
              <button
                type="button"
                className="inv-btn inv-btn--primary inv-btn--sm"
                onClick={() => onOpenOfficialForm(op)}
              >
                <InvIcon name="forms" size={15} />
                <span>فتح محضر التسليم (PDF)</span>
              </button>
            )}
          </div>

          {op.rejectionReason && (
            <div className="inv-ycm-alert inv-ycm-alert--danger">
              <InvIcon name="xCircle" size={16} />
              <div>
                <strong>سبب الرفض:</strong> {op.rejectionReason}
              </div>
            </div>
          )}

          {op.notes && (
            <p className="inv-history-op-notes">
              <strong>ملاحظات:</strong> {op.notes}
            </p>
          )}

          {/* Items Table */}
          <div className="inv-history-subblock">
            <h4>البنود ({formatInvNumber(op.items.length)})</h4>
            <div className="inv-ycm-table-scroll">
              <table className="inv-ycm-table">
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>القسم</th>
                    <th>الكمية</th>
                    <th>الوحدة</th>
                    <th>ملاحظات</th>
                  </tr>
                </thead>
                <tbody>
                  {op.items.map((line) => (
                    <tr key={line.id}>
                      <td>
                        <strong>{line.itemNameAr}</strong>
                        {line.isCustomItem && <span className="inv-history-custom-tag">خارجي</span>}
                      </td>
                      <td>{line.categoryNameAr || '—'}</td>
                      <td><strong className="inv-num">{formatInvNumber(line.quantity)}</strong></td>
                      <td>{line.unit}</td>
                      <td>{line.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Grid for Attachments + E-Sign + Survey */}
          <div className="inv-history-detail-grid">
            {/* Attachments */}
            <div className="inv-history-subblock">
              <h4>المرفقات ({formatInvNumber(op.attachments.length)})</h4>
              {op.attachments.length === 0 ? (
                <p className="inv-history-muted">لا توجد مرفقات مرفوعة.</p>
              ) : (
                <ul className="inv-history-att-list">
                  {op.attachments.map((att) => (
                    <li key={att.id}>
                      <a
                        href={getInventoryAttachmentFileUrl(att.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inv-history-att-link"
                      >
                        <InvIcon name="paperclip" size={14} />
                        <span>{att.fileName}</span>
                        <span className="inv-history-att-size inv-num">
                          {formatInvFileSize(att.fileSize)}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* E-Signature Summary */}
            <div className="inv-history-subblock">
              <h4>التوقيع الإلكتروني</h4>
              {op.esign ? (
                <div className="inv-history-esign-box">
                  <div className="inv-history-esign-meta">
                    <span>الموقّع: <strong>{op.esign.signerName || '—'}</strong></span>
                    {op.esign.signerRole && <span>الصفة: {op.esign.signerRole}</span>}
                    {op.esign.signedAt && (
                      <span className="inv-num">وقت التوقيع: {formatInvDateTime(op.esign.signedAt)}</span>
                    )}
                  </div>
                  {op.esign.signatureData && (
                    <img
                      src={op.esign.signatureData}
                      alt={`توقيع ${op.esign.signerName || 'المستلم'}`}
                      className="inv-history-esign-img"
                    />
                  )}
                </div>
              ) : (
                <p className="inv-history-muted">لم يُسجَّل توقيع إلكتروني لهذه العملية.</p>
              )}
            </div>

            {/* Survey Summary */}
            <div className="inv-history-subblock">
              <h4>استبيان رضا المستفيد</h4>
              {op.survey ? (
                <div className="inv-history-survey-box">
                  <p>
                    <strong>المصدر:</strong>{' '}
                    {SUBMISSION_SOURCE_LABELS[op.survey.submissionSource] ?? op.survey.submissionSource}
                  </p>
                  {op.survey.respondentName && (
                    <p>
                      <strong>المستفيد:</strong> {op.survey.respondentName}
                    </p>
                  )}
                  <p>
                    <strong>عدد البنود المقيّمة:</strong>{' '}
                    <span className="inv-num">{formatInvNumber(op.survey.answersCount)}</span>
                  </p>
                  {op.survey.suggestions && (
                    <p>
                      <strong>المقترحات:</strong> {op.survey.suggestions}
                    </p>
                  )}
                </div>
              ) : (
                <p className="inv-history-muted">لا يوجد استبيان مسجّل لهذه العملية.</p>
              )}
            </div>
          </div>

          {/* Decision Trail */}
          {op.decisionTrail.length > 0 && (
            <div className="inv-history-subblock">
              <h4>سجل القرارات ({formatInvNumber(op.decisionTrail.length)})</h4>
              <ol className="inv-history-trail">
                {op.decisionTrail.map((step) => (
                  <li key={step.id}>
                    <span className="inv-num">{formatInvDateTime(step.createdAt)}</span>
                    <strong>{INV_AUDIT_ACTION_LABELS[step.action] ?? step.action}</strong>
                    <span>— {step.actorName || 'النظام'}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </article>
  )
}
