import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  adjustInventoryItem,
  archiveInventoryItem,
  createInventoryItem,
  fetchInventoryItems,
  getInventoryErrorMessage,
  updateInventoryItem,
} from '../api/inventoryApi'
import {
  formatInvNumber,
  type InvBootstrapResponse,
  type InvItemDto,
} from '../domain/contracts'
import { InvIcon } from './InvIcons'

const SUB_GROUP_LABELS: Record<string, string> = {
  electrical: 'كهرباء',
  plumbing: 'سباكة',
}

interface ItemFormState {
  categoryCode: string
  itemCode: string
  nameAr: string
  subGroup: string
  unit: string
  openingBalance: string
  suppliedQty: string
  dispensedQty: string
  adjustmentQty: string
  notes: string
}

function emptyFormState(defaultCategory: string): ItemFormState {
  const cat = defaultCategory === 'all' ? 'quran' : defaultCategory
  return {
    categoryCode: cat,
    itemCode: '',
    nameAr: '',
    subGroup: cat === 'maintenance' ? 'plumbing' : '',
    unit: 'عدد',
    openingBalance: '0',
    suppliedQty: '0',
    dispensedQty: '0',
    adjustmentQty: '0',
    notes: cat === 'assets' ? 'مقر الجمعية' : '',
  }
}

function itemToFormState(item: InvItemDto): ItemFormState {
  return {
    categoryCode: item.categoryCode,
    itemCode: item.itemCode ?? '',
    nameAr: item.nameAr,
    subGroup: item.subGroup ?? '',
    unit: item.unit,
    openingBalance: String(item.openingBalance),
    suppliedQty: String(item.suppliedQty),
    dispensedQty: String(item.dispensedQty),
    adjustmentQty: String(item.adjustmentQty),
    notes: item.notes ?? '',
  }
}

function formatSignedDelta(value: number): string {
  if (value > 0) return `+${formatInvNumber(value)}`
  return formatInvNumber(value)
}

export function InventoryBoardView({ bootstrap }: { bootstrap: InvBootstrapResponse }) {
  const { user, activeYear, categories } = bootstrap
  const yearNumber = activeYear?.year_number ?? 2026
  const yearLabel = formatInvNumber(yearNumber)
  const canEdit = Boolean(user.permissions.canEditInventory && activeYear && !activeYear.is_closed)

  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [selectedSubGroup, setSelectedSubGroup] = useState<string>('all')
  const [searchInput, setSearchInput] = useState<string>('')
  const [debouncedSearch, setDebouncedSearch] = useState<string>('')

  const [items, setItems] = useState<InvItemDto[]>([])
  const [totalCount, setTotalCount] = useState<number>(bootstrap.counts.itemsCount)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null)
  const [reloadTick, setReloadTick] = useState<number>(0)

  // Inline edit mode
  const [inlineMode, setInlineMode] = useState<boolean>(false)
  const [inlineDrafts, setInlineDrafts] = useState<
    Record<string, { openingBalance: string; suppliedQty: string; dispensedQty: string; notes: string }>
  >({})
  const [savingInlineId, setSavingInlineId] = useState<string | null>(null)

  // Create / Edit modal
  const [itemModal, setItemModal] = useState<{ mode: 'create' | 'edit'; item?: InvItemDto } | null>(null)
  const [formState, setFormState] = useState<ItemFormState>(() => emptyFormState('quran'))
  const [formError, setFormError] = useState<string>('')
  const [formSubmitting, setFormSubmitting] = useState<boolean>(false)

  // Adjust (deficit / surplus) modal
  const [adjustTarget, setAdjustTarget] = useState<InvItemDto | null>(null)
  const [adjustType, setAdjustType] = useState<'surplus' | 'deficit'>('surplus')
  const [adjustAmount, setAdjustAmount] = useState<string>('')
  const [adjustReason, setAdjustReason] = useState<string>('')
  const [adjustError, setAdjustError] = useState<string>('')
  const [adjustSubmitting, setAdjustSubmitting] = useState<boolean>(false)

  // Soft-archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState<InvItemDto | null>(null)
  const [archiveError, setArchiveError] = useState<string>('')
  const [archiveSubmitting, setArchiveSubmitting] = useState<boolean>(false)

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 180)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // All inline edit controls are already gated by `canEdit && inlineMode`.

  // Fetch items list
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadItems() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchInventoryItems(
          {
            year: yearNumber,
            category: selectedCategory,
            subGroup: selectedCategory === 'maintenance' ? selectedSubGroup : undefined,
            search: debouncedSearch,
          },
          controller.signal,
        )
        if (!active || controller.signal.aborted) return
        setItems(res.items)
        setTotalCount(res.totalCount)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void loadItems()
    return () => {
      active = false
      controller.abort()
    }
  }, [yearNumber, selectedCategory, selectedSubGroup, debouncedSearch, reloadTick])

  const showAssetsView = selectedCategory === 'assets'

  const categoryTabs = useMemo(
    () => [{ code: 'all', name_ar: 'الكل' }, ...categories.map((c) => ({ code: c.code, name_ar: c.name_ar }))],
    [categories],
  )

  const handleSelectCategory = useCallback((code: string) => {
    setSelectedCategory(code)
    if (code !== 'maintenance') {
      setSelectedSubGroup('all')
    }
  }, [])

  const openCreateModal = useCallback(() => {
    setFormState(emptyFormState(selectedCategory))
    setFormError('')
    setItemModal({ mode: 'create' })
  }, [selectedCategory])

  const openEditModal = useCallback((item: InvItemDto) => {
    setFormState(itemToFormState(item))
    setFormError('')
    setItemModal({ mode: 'edit', item })
  }, [])

  const openAdjustModal = useCallback((item: InvItemDto) => {
    setAdjustTarget(item)
    setAdjustType('surplus')
    setAdjustAmount('')
    setAdjustReason('')
    setAdjustError('')
  }, [])

  const openArchiveModal = useCallback((item: InvItemDto) => {
    setArchiveTarget(item)
    setArchiveError('')
  }, [])

  const getInlineDraft = useCallback(
    (item: InvItemDto) =>
      inlineDrafts[item.id] ?? {
        openingBalance: String(item.openingBalance),
        suppliedQty: String(item.suppliedQty),
        dispensedQty: String(item.dispensedQty),
        notes: item.notes ?? '',
      },
    [inlineDrafts],
  )

  const updateInlineField = useCallback(
    (
      item: InvItemDto,
      field: 'openingBalance' | 'suppliedQty' | 'dispensedQty' | 'notes',
      value: string,
    ) => {
      setInlineDrafts((prev) => ({
        ...prev,
        [item.id]: {
          ...(prev[item.id] ?? {
            openingBalance: String(item.openingBalance),
            suppliedQty: String(item.suppliedQty),
            dispensedQty: String(item.dispensedQty),
            notes: item.notes ?? '',
          }),
          [field]: value,
        },
      }))
    },
    [],
  )

  const handleSaveInline = useCallback(
    async (item: InvItemDto) => {
      const draft = getInlineDraft(item)
      const openingBalance = Number(draft.openingBalance)
      const suppliedQty = Number(draft.suppliedQty)
      const dispensedQty = Number(draft.dispensedQty)

      if (
        !Number.isFinite(openingBalance) || openingBalance < 0
        || !Number.isFinite(suppliedQty) || suppliedQty < 0
        || !Number.isFinite(dispensedQty) || dispensedQty < 0
      ) {
        setFeedback({ kind: 'error', message: 'يجب إدخال أرقام صحيحة غير سالبة قبل الحفظ.' })
        return
      }

      setSavingInlineId(item.id)
      setFeedback(null)
      try {
        const updated = await updateInventoryItem(item.id, {
          openingBalance,
          suppliedQty,
          dispensedQty,
          notes: draft.notes.trim() || null,
        })
        setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)))
        setInlineDrafts((prev) => {
          const next = { ...prev }
          delete next[item.id]
          return next
        })
        setFeedback({ kind: 'ok', message: `تم تحديث «${updated.nameAr}» بنجاح.` })
      } catch (err) {
        setFeedback({ kind: 'error', message: getInventoryErrorMessage(err) })
      } finally {
        setSavingInlineId(null)
      }
    },
    [getInlineDraft],
  )

  const handleSubmitItemForm = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      setFormError('')

      const nameAr = formState.nameAr.trim()
      const unit = formState.unit.trim()
      if (!nameAr) {
        setFormError('يرجى إدخال اسم الصنف.')
        return
      }
      if (!unit) {
        setFormError('يرجى إدخال وحدة القياس.')
        return
      }

      const openingBalance = Number(formState.openingBalance || '0')
      const suppliedQty = Number(formState.suppliedQty || '0')
      const dispensedQty = Number(formState.dispensedQty || '0')
      const adjustmentQty = Number(formState.adjustmentQty || '0')

      if (
        !Number.isFinite(openingBalance) || openingBalance < 0
        || !Number.isFinite(suppliedQty) || suppliedQty < 0
        || !Number.isFinite(dispensedQty) || dispensedQty < 0
        || !Number.isFinite(adjustmentQty)
      ) {
        setFormError('تحقق من صحة الأرصدة المدخلة (لا تقبل قيماً سالبة باستثناء العجز/الزيادة).')
        return
      }

      setFormSubmitting(true)
      try {
        const payload = {
          categoryCode: formState.categoryCode,
          itemCode: formState.itemCode.trim() || null,
          nameAr,
          subGroup:
            formState.categoryCode === 'maintenance' && formState.subGroup
              ? formState.subGroup
              : null,
          unit,
          openingBalance,
          suppliedQty,
          dispensedQty,
          adjustmentQty,
          notes: formState.notes.trim() || null,
        }

        if (itemModal?.mode === 'edit' && itemModal.item) {
          await updateInventoryItem(itemModal.item.id, payload)
          setFeedback({ kind: 'ok', message: `تم تعديل البند «${nameAr}» بنجاح.` })
        } else {
          await createInventoryItem({ ...payload, yearNumber })
          setFeedback({ kind: 'ok', message: `تمت إضافة البند «${nameAr}» بنجاح.` })
        }

        setItemModal(null)
        setReloadTick((t) => t + 1)
      } catch (err) {
        setFormError(getInventoryErrorMessage(err))
      } finally {
        setFormSubmitting(false)
      }
    },
    [formState, itemModal, yearNumber],
  )

  const handleSubmitAdjust = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!adjustTarget) return
      setAdjustError('')

      const rawAmount = Number(adjustAmount)
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
        setAdjustError('أدخل كمية موجبة أكبر من صفر.')
        return
      }
      const reason = adjustReason.trim()
      if (!reason) {
        setAdjustError('سبب تسجيل العجز/الزيادة إلزامي.')
        return
      }

      const deltaQty = adjustType === 'deficit' ? -Math.abs(rawAmount) : Math.abs(rawAmount)

      setAdjustSubmitting(true)
      try {
        const res = await adjustInventoryItem(adjustTarget.id, { deltaQty, reason })
        setItems((prev) => prev.map((row) => (row.id === res.item.id ? res.item : row)))
        setFeedback({
          kind: 'ok',
          message: `تم تسجيل ${adjustType === 'deficit' ? 'عجز' : 'زيادة'} (${formatSignedDelta(deltaQty)}) للبند «${res.item.nameAr}».`,
        })
        setAdjustTarget(null)
      } catch (err) {
        setAdjustError(getInventoryErrorMessage(err))
      } finally {
        setAdjustSubmitting(false)
      }
    },
    [adjustTarget, adjustAmount, adjustReason, adjustType],
  )

  const handleConfirmArchive = useCallback(async () => {
    if (!archiveTarget) return
    setArchiveError('')
    setArchiveSubmitting(true)
    try {
      await archiveInventoryItem(archiveTarget.id)
      setFeedback({ kind: 'ok', message: `تم حذف البند «${archiveTarget.nameAr}» منطقياً (أرشفة).` })
      setArchiveTarget(null)
      setReloadTick((t) => t + 1)
    } catch (err) {
      setArchiveError(getInventoryErrorMessage(err))
    } finally {
      setArchiveSubmitting(false)
    }
  }, [archiveTarget])

  return (
    <>
      {/* Hero Header */}
      <section className="inv-bento-hero" aria-label="ملخص لوحة الجرد">
        <div className="inv-bento-hero-text">
          <h1>لوحة الجرد السنوي</h1>
          <p>
            متابعة أصناف وأرصدة المستودع للسنة المالية <strong className="inv-num">{yearLabel}</strong>.
          </p>
        </div>
        <div className="inv-hero-meta">
          <span className="inv-status-pill">
            <InvIcon name="shield" size={16} />
            <span>
              {canEdit ? 'وضع الإدارة الكاملة (تعديل واعتماد)' : 'عرض وبحث فقط'}
            </span>
          </span>
          {activeYear?.is_closed && (
            <span className="inv-status-pill inv-status-pill--amber">سنة مغلقة للقراءة فقط</span>
          )}
        </div>
      </section>

      {/* Single KPI Card ONLY: إجمالي الأصناف */}
      <section className="inv-kpi-single-wrap" aria-label="إحصائية لوحة الجرد">
        <article className="inv-kpi-card inv-kpi-card--highlight inv-kpi-card--single">
          <div className="inv-kpi-single-row">
            <div>
              <span className="inv-kpi-label">إجمالي الأصناف</span>
              <div className="inv-kpi-value-row">
                <strong className="inv-kpi-value inv-num">{formatInvNumber(totalCount)}</strong>
                <span className="inv-kpi-unit">صنف مسجّل</span>
              </div>
              <span className="inv-kpi-sub">
                السنة المالية <span className="inv-num">{yearLabel}</span>
                {selectedCategory !== 'all' || debouncedSearch ? (
                  <>
                    {' '}
                    · المعروض حالياً: <strong className="inv-num">{formatInvNumber(items.length)}</strong>
                  </>
                ) : null}
              </span>
            </div>
            <span className="inv-kpi-single-icon" aria-hidden="true">
              <InvIcon name="category" size={26} />
            </span>
          </div>
        </article>
      </section>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`inv-toast ${feedback.kind === 'ok' ? 'inv-toast--ok' : 'inv-toast--error'}`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            className="inv-toast-close"
            onClick={() => setFeedback(null)}
            aria-label="إغلاق الإشعار"
          >
            <InvIcon name="close" size={16} />
          </button>
        </div>
      )}

      {/* Main Board Card: Search, Filters, Controls & Data */}
      <section className="inv-bento-card" aria-label="جدول أصناف الجرد">
        {/* Toolbar: Search + Admin Action Buttons */}
        <div className="inv-board-toolbar">
          <label className="inv-search-box" htmlFor="inv-board-search">
            <InvIcon name="search" size={18} />
            <input
              id="inv-board-search"
              type="search"
              className="inv-search-input"
              placeholder="ابحث باسم الصنف أو الكود (مثال: INV-QRN-01)…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="inv-search-clear"
                onClick={() => setSearchInput('')}
                aria-label="مسح البحث"
              >
                <InvIcon name="close" size={15} />
              </button>
            )}
          </label>

          {canEdit && (
            <div className="inv-board-actions">
              <button
                type="button"
                className={`inv-btn inv-btn--outline${inlineMode ? ' is-active' : ''}`}
                aria-pressed={inlineMode}
                onClick={() => {
                  setInlineMode((prev) => !prev)
                  setInlineDrafts({})
                }}
              >
                <InvIcon name="edit" size={17} />
                <span>التعديل المباشر</span>
              </button>
              <button
                type="button"
                className="inv-btn inv-btn--primary"
                onClick={openCreateModal}
              >
                <InvIcon name="plus" size={17} />
                <span>إضافة بند جديد</span>
              </button>
            </div>
          )}
        </div>

        {/* Category Filter Chips */}
        <div className="inv-filter-bar" role="tablist" aria-label="تصفية حسب القسم">
          {categoryTabs.map((cat) => {
            const active = selectedCategory === cat.code
            return (
              <button
                key={cat.code}
                type="button"
                role="tab"
                aria-selected={active}
                className={`inv-chip${active ? ' is-active' : ''}`}
                onClick={() => handleSelectCategory(cat.code)}
              >
                {cat.name_ar}
              </button>
            )
          })}
        </div>

        {/* Sub-group filter inside maintenance */}
        {selectedCategory === 'maintenance' && (
          <div className="inv-subfilter-bar" aria-label="تصنيف أدوات الصيانة">
            <span className="inv-subfilter-label">التصنيف الفرعي:</span>
            {[
              { key: 'all', label: 'الكل' },
              { key: 'electrical', label: 'كهرباء' },
              { key: 'plumbing', label: 'سباكة' },
            ].map((sg) => {
              const active = selectedSubGroup === sg.key
              return (
                <button
                  key={sg.key}
                  type="button"
                  aria-pressed={active}
                  className={`inv-subchip${active ? ' is-active' : ''}`}
                  onClick={() => setSelectedSubGroup(sg.key)}
                >
                  {sg.label}
                </button>
              )
            })}
          </div>
        )}

        {/* Data States */}
        {error ? (
          <div className="inv-state-card inv-state-card--error" role="alert">
            <h3>تعذّر تحميل أصناف الجرد</h3>
            <p>{error}</p>
            <button
              type="button"
              className="inv-retry-btn"
              onClick={() => setReloadTick((t) => t + 1)}
            >
              <InvIcon name="refresh" size={17} />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="inv-state-card" role="status" aria-live="polite">
            <div className="inv-skeleton-bar" style={{ inlineSize: '60%' }} />
            <div className="inv-skeleton-bar" style={{ inlineSize: '85%' }} />
            <div className="inv-skeleton-bar" style={{ inlineSize: '50%' }} />
            <p>جارٍ تحميل أصناف لوحة الجرد…</p>
          </div>
        ) : items.length === 0 ? (
          <div className="inv-empty-box">
            <span className="inv-empty-icon">
              <InvIcon name="search" size={24} />
            </span>
            <h3>لا توجد أصناف مطابقة</h3>
            <p>جرّب تعديل نص البحث أو اختيار قسم آخر لعرض الأصناف المسجّلة.</p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="inv-table-wrap">
              <table className="inv-table">
                <thead>
                  <tr>
                    <th scope="col">الصنف</th>
                    {showAssetsView ? (
                      <>
                        <th scope="col">العدد</th>
                        <th scope="col">المكان</th>
                      </>
                    ) : (
                      <>
                        <th scope="col">أول الفترة</th>
                        <th scope="col">المورّد</th>
                        <th scope="col">الإجمالي</th>
                        <th scope="col">المنصرف</th>
                        <th scope="col">العجز/الزيادة</th>
                        <th scope="col">المتبقي</th>
                      </>
                    )}
                    {canEdit && <th scope="col">الإجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const draft = getInlineDraft(item)
                    const isAsset = item.categoryCode === 'assets'
                    const isSavingRow = savingInlineId === item.id
                    return (
                      <tr key={item.id} className={item.isLowStock ? 'is-low-stock' : ''}>
                        <td>
                          <div className="inv-item-cell">
                            <span className="inv-item-name">{item.nameAr}</span>
                            <div className="inv-item-meta">
                              {item.itemCode && (
                                <span className="inv-code-tag inv-num">{item.itemCode}</span>
                              )}
                              <span className="inv-meta-text">{item.unit}</span>
                              {selectedCategory === 'all' && (
                                <span className="inv-meta-cat">{item.categoryNameAr}</span>
                              )}
                              {item.subGroup && SUB_GROUP_LABELS[item.subGroup] && (
                                <span className={`inv-subtag inv-subtag--${item.subGroup}`}>
                                  {SUB_GROUP_LABELS[item.subGroup]}
                                </span>
                              )}
                              {isAsset && !showAssetsView && item.notes && (
                                <span className="inv-location-tag">
                                  <InvIcon name="location" size={12} />
                                  <span>{item.notes}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {showAssetsView ? (
                          <>
                            <td>
                              {canEdit && inlineMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  className="inv-inline-input inv-num"
                                  aria-label={`العدد للصنف ${item.nameAr}`}
                                  value={draft.openingBalance}
                                  onChange={(e) =>
                                    updateInlineField(item, 'openingBalance', e.target.value)
                                  }
                                />
                              ) : (
                                <span className="inv-num inv-qty-strong">
                                  {formatInvNumber(item.remainingQty)}
                                </span>
                              )}
                            </td>
                            <td>
                              {canEdit && inlineMode ? (
                                <input
                                  type="text"
                                  className="inv-inline-input inv-inline-input--text"
                                  aria-label={`المكان للصنف ${item.nameAr}`}
                                  value={draft.notes}
                                  onChange={(e) =>
                                    updateInlineField(item, 'notes', e.target.value)
                                  }
                                />
                              ) : (
                                <span className="inv-location-cell">
                                  <InvIcon name="location" size={14} />
                                  <span>{item.notes || 'مقر الجمعية'}</span>
                                </span>
                              )}
                            </td>
                          </>
                        ) : (
                          <>
                            <td>
                              {canEdit && inlineMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  className="inv-inline-input inv-num"
                                  aria-label={`أول الفترة للصنف ${item.nameAr}`}
                                  value={draft.openingBalance}
                                  onChange={(e) =>
                                    updateInlineField(item, 'openingBalance', e.target.value)
                                  }
                                />
                              ) : (
                                <span className="inv-num">{formatInvNumber(item.openingBalance)}</span>
                              )}
                            </td>
                            <td>
                              {canEdit && inlineMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  className="inv-inline-input inv-num"
                                  aria-label={`المورّد للصنف ${item.nameAr}`}
                                  value={draft.suppliedQty}
                                  onChange={(e) =>
                                    updateInlineField(item, 'suppliedQty', e.target.value)
                                  }
                                />
                              ) : (
                                <span className="inv-num">{formatInvNumber(item.suppliedQty)}</span>
                              )}
                            </td>
                            <td>
                              <span className="inv-num inv-qty-total">
                                {formatInvNumber(item.totalQty)}
                              </span>
                            </td>
                            <td>
                              {canEdit && inlineMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  className="inv-inline-input inv-num"
                                  aria-label={`المنصرف للصنف ${item.nameAr}`}
                                  value={draft.dispensedQty}
                                  onChange={(e) =>
                                    updateInlineField(item, 'dispensedQty', e.target.value)
                                  }
                                />
                              ) : (
                                <span className="inv-num">{formatInvNumber(item.dispensedQty)}</span>
                              )}
                            </td>
                            <td>
                              <span
                                className={`inv-num inv-adj ${
                                  item.adjustmentQty > 0
                                    ? 'is-plus'
                                    : item.adjustmentQty < 0
                                      ? 'is-minus'
                                      : ''
                                }`}
                              >
                                {formatSignedDelta(item.adjustmentQty)}
                              </span>
                            </td>
                            <td>
                              <div className="inv-remaining-cell">
                                <span className="inv-num inv-qty-remaining">
                                  {formatInvNumber(item.remainingQty)}
                                </span>
                                {item.isLowStock && (
                                  <span className="inv-low-badge" title="الرصيد أقل من 10">
                                    <InvIcon name="alert" size={12} />
                                    <span>منخفض</span>
                                  </span>
                                )}
                              </div>
                            </td>
                          </>
                        )}

                        {canEdit && (
                          <td>
                            <div className="inv-row-actions">
                              {inlineMode && (
                                <button
                                  type="button"
                                  className="inv-act-btn inv-act-btn--save"
                                  onClick={() => void handleSaveInline(item)}
                                  disabled={isSavingRow}
                                  title="حفظ التعديل المباشر"
                                >
                                  <InvIcon name="check" size={15} />
                                  <span>{isSavingRow ? 'جارٍ…' : 'حفظ'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="inv-act-btn"
                                onClick={() => openEditModal(item)}
                                title="تعديل البند"
                              >
                                <InvIcon name="edit" size={15} />
                                <span>تعديل</span>
                              </button>
                              <button
                                type="button"
                                className="inv-act-btn inv-act-btn--adjust"
                                onClick={() => openAdjustModal(item)}
                                title="تسجيل عجز/ زيادة"
                              >
                                <InvIcon name="scale" size={15} />
                                <span>تسجيل عجز/ زيادة</span>
                              </button>
                              <button
                                type="button"
                                className="inv-act-btn inv-act-btn--danger"
                                onClick={() => openArchiveModal(item)}
                                title="حذف البند"
                              >
                                <InvIcon name="trash" size={15} />
                                <span>حذف</span>
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="inv-cards-list">
              {items.map((item) => {
                const draft = getInlineDraft(item)
                const isAsset = item.categoryCode === 'assets'
                const isSavingRow = savingInlineId === item.id
                return (
                  <article
                    key={item.id}
                    className={`inv-item-card${item.isLowStock ? ' is-low-stock' : ''}`}
                  >
                    <header className="inv-item-card-head">
                      <div>
                        <h3 className="inv-item-card-title">{item.nameAr}</h3>
                        <div className="inv-item-meta">
                          {item.itemCode && (
                            <span className="inv-code-tag inv-num">{item.itemCode}</span>
                          )}
                          <span className="inv-meta-text">{item.unit}</span>
                          {selectedCategory === 'all' && (
                            <span className="inv-meta-cat">{item.categoryNameAr}</span>
                          )}
                          {item.subGroup && SUB_GROUP_LABELS[item.subGroup] && (
                            <span className={`inv-subtag inv-subtag--${item.subGroup}`}>
                              {SUB_GROUP_LABELS[item.subGroup]}
                            </span>
                          )}
                        </div>
                      </div>
                      {item.isLowStock && (
                        <span className="inv-low-badge">
                          <InvIcon name="alert" size={12} />
                          <span>منخفض</span>
                        </span>
                      )}
                    </header>

                    {isAsset ? (
                      <div className="inv-card-metrics inv-card-metrics--asset">
                        <div className="inv-metric">
                          <span>العدد</span>
                          {canEdit && inlineMode ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="inv-inline-input inv-num"
                              aria-label={`العدد للصنف ${item.nameAr}`}
                              value={draft.openingBalance}
                              onChange={(e) =>
                                updateInlineField(item, 'openingBalance', e.target.value)
                              }
                            />
                          ) : (
                            <strong className="inv-num">{formatInvNumber(item.remainingQty)}</strong>
                          )}
                        </div>
                        <div className="inv-metric">
                          <span>المكان</span>
                          {canEdit && inlineMode ? (
                            <input
                              type="text"
                              className="inv-inline-input inv-inline-input--text"
                              aria-label={`المكان للصنف ${item.nameAr}`}
                              value={draft.notes}
                              onChange={(e) => updateInlineField(item, 'notes', e.target.value)}
                            />
                          ) : (
                            <strong>{item.notes || 'مقر الجمعية'}</strong>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="inv-card-metrics">
                        <div className="inv-metric">
                          <span>أول الفترة</span>
                          {canEdit && inlineMode ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="inv-inline-input inv-num"
                              aria-label={`أول الفترة للصنف ${item.nameAr}`}
                              value={draft.openingBalance}
                              onChange={(e) =>
                                updateInlineField(item, 'openingBalance', e.target.value)
                              }
                            />
                          ) : (
                            <strong className="inv-num">{formatInvNumber(item.openingBalance)}</strong>
                          )}
                        </div>
                        <div className="inv-metric">
                          <span>المورّد</span>
                          {canEdit && inlineMode ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="inv-inline-input inv-num"
                              aria-label={`المورّد للصنف ${item.nameAr}`}
                              value={draft.suppliedQty}
                              onChange={(e) =>
                                updateInlineField(item, 'suppliedQty', e.target.value)
                              }
                            />
                          ) : (
                            <strong className="inv-num">{formatInvNumber(item.suppliedQty)}</strong>
                          )}
                        </div>
                        <div className="inv-metric">
                          <span>الإجمالي</span>
                          <strong className="inv-num">{formatInvNumber(item.totalQty)}</strong>
                        </div>
                        <div className="inv-metric">
                          <span>المنصرف</span>
                          {canEdit && inlineMode ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="inv-inline-input inv-num"
                              aria-label={`المنصرف للصنف ${item.nameAr}`}
                              value={draft.dispensedQty}
                              onChange={(e) =>
                                updateInlineField(item, 'dispensedQty', e.target.value)
                              }
                            />
                          ) : (
                            <strong className="inv-num">{formatInvNumber(item.dispensedQty)}</strong>
                          )}
                        </div>
                        <div className="inv-metric">
                          <span>العجز/الزيادة</span>
                          <strong
                            className={`inv-num inv-adj ${
                              item.adjustmentQty > 0
                                ? 'is-plus'
                                : item.adjustmentQty < 0
                                  ? 'is-minus'
                                  : ''
                            }`}
                          >
                            {formatSignedDelta(item.adjustmentQty)}
                          </strong>
                        </div>
                        <div className="inv-metric inv-metric--highlight">
                          <span>المتبقي</span>
                          <strong className="inv-num">{formatInvNumber(item.remainingQty)}</strong>
                        </div>
                      </div>
                    )}

                    {canEdit && (
                      <div className="inv-card-actions">
                        {inlineMode && (
                          <button
                            type="button"
                            className="inv-act-btn inv-act-btn--save"
                            onClick={() => void handleSaveInline(item)}
                            disabled={isSavingRow}
                          >
                            <InvIcon name="check" size={15} />
                            <span>{isSavingRow ? 'جارٍ…' : 'حفظ'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="inv-act-btn"
                          onClick={() => openEditModal(item)}
                        >
                          <InvIcon name="edit" size={15} />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          className="inv-act-btn inv-act-btn--adjust"
                          onClick={() => openAdjustModal(item)}
                        >
                          <InvIcon name="scale" size={15} />
                          <span>تسجيل عجز/ زيادة</span>
                        </button>
                        <button
                          type="button"
                          className="inv-act-btn inv-act-btn--danger"
                          onClick={() => openArchiveModal(item)}
                        >
                          <InvIcon name="trash" size={15} />
                          <span>حذف</span>
                        </button>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          </>
        )}
      </section>

      {/* Modal: Create / Edit Item */}
      {itemModal && (
        <div
          className="inv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inv-item-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !formSubmitting) setItemModal(null)
          }}
        >
          <div className="inv-modal">
            <header className="inv-modal-header">
              <h2 id="inv-item-modal-title">
                {itemModal.mode === 'edit' ? 'تعديل بند جرد' : 'إضافة بند جديد'}
              </h2>
              <button
                type="button"
                className="inv-modal-close"
                onClick={() => setItemModal(null)}
                aria-label="إغلاق النافذة"
                disabled={formSubmitting}
              >
                <InvIcon name="close" size={18} />
              </button>
            </header>

            <form className="inv-modal-body" onSubmit={(e) => void handleSubmitItemForm(e)}>
              {formError && (
                <div className="inv-form-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="inv-form-grid">
                <label className="inv-field inv-field--full">
                  <span>اسم الصنف *</span>
                  <input
                    type="text"
                    required
                    value={formState.nameAr}
                    onChange={(e) => setFormState((s) => ({ ...s, nameAr: e.target.value }))}
                    placeholder="مثال: كرتون مصاحف"
                  />
                </label>

                <label className="inv-field">
                  <span>القسم *</span>
                  <select
                    value={formState.categoryCode}
                    onChange={(e) => {
                      const nextCat = e.target.value
                      setFormState((s) => ({
                        ...s,
                        categoryCode: nextCat,
                        subGroup: nextCat === 'maintenance' ? s.subGroup || 'plumbing' : '',
                        notes: nextCat === 'assets' && !s.notes ? 'مقر الجمعية' : s.notes,
                      }))
                    }}
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.code}>
                        {cat.name_ar}
                      </option>
                    ))}
                  </select>
                </label>

                {formState.categoryCode === 'maintenance' && (
                  <label className="inv-field">
                    <span>التصنيف الفرعي</span>
                    <select
                      value={formState.subGroup}
                      onChange={(e) => setFormState((s) => ({ ...s, subGroup: e.target.value }))}
                    >
                      <option value="plumbing">سباكة</option>
                      <option value="electrical">كهرباء</option>
                    </select>
                  </label>
                )}

                <label className="inv-field">
                  <span>كود الصنف (اختياري)</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={formState.itemCode}
                    onChange={(e) => setFormState((s) => ({ ...s, itemCode: e.target.value }))}
                    placeholder="INV-QRN-06"
                  />
                </label>

                <label className="inv-field">
                  <span>الوحدة *</span>
                  <input
                    type="text"
                    required
                    value={formState.unit}
                    onChange={(e) => setFormState((s) => ({ ...s, unit: e.target.value }))}
                    placeholder="عدد / كرتون / جالون"
                  />
                </label>

                <label className="inv-field">
                  <span>{formState.categoryCode === 'assets' ? 'العدد' : 'أول الفترة'}</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    dir="ltr"
                    value={formState.openingBalance}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, openingBalance: e.target.value }))
                    }
                  />
                </label>

                {formState.categoryCode !== 'assets' && (
                  <>
                    <label className="inv-field">
                      <span>المورّد</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        dir="ltr"
                        value={formState.suppliedQty}
                        onChange={(e) =>
                          setFormState((s) => ({ ...s, suppliedQty: e.target.value }))
                        }
                      />
                    </label>
                    <label className="inv-field">
                      <span>المنصرف</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        dir="ltr"
                        value={formState.dispensedQty}
                        onChange={(e) =>
                          setFormState((s) => ({ ...s, dispensedQty: e.target.value }))
                        }
                      />
                    </label>
                    <label className="inv-field">
                      <span>العجز/الزيادة</span>
                      <input
                        type="number"
                        step="any"
                        dir="ltr"
                        value={formState.adjustmentQty}
                        onChange={(e) =>
                          setFormState((s) => ({ ...s, adjustmentQty: e.target.value }))
                        }
                      />
                    </label>
                  </>
                )}

                <label className="inv-field inv-field--full">
                  <span>
                    {formState.categoryCode === 'assets' ? 'المكان / ملاحظات' : 'ملاحظات (اختياري)'}
                  </span>
                  <input
                    type="text"
                    value={formState.notes}
                    onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
                    placeholder={
                      formState.categoryCode === 'assets' ? 'مقر الجمعية' : 'أي ملاحظات إضافية…'
                    }
                  />
                </label>
              </div>

              <footer className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  onClick={() => setItemModal(null)}
                  disabled={formSubmitting}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="inv-btn inv-btn--primary"
                  disabled={formSubmitting}
                >
                  {formSubmitting
                    ? 'جارٍ الحفظ…'
                    : itemModal.mode === 'edit'
                      ? 'حفظ التعديلات'
                      : 'إضافة البند'}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Adjust Deficit / Surplus (تسجيل عجز/ زيادة) */}
      {adjustTarget && (
        <div
          className="inv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inv-adjust-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !adjustSubmitting) setAdjustTarget(null)
          }}
        >
          <div className="inv-modal inv-modal--narrow">
            <header className="inv-modal-header">
              <h2 id="inv-adjust-modal-title">تسجيل عجز/ زيادة</h2>
              <button
                type="button"
                className="inv-modal-close"
                onClick={() => setAdjustTarget(null)}
                aria-label="إغلاق النافذة"
                disabled={adjustSubmitting}
              >
                <InvIcon name="close" size={18} />
              </button>
            </header>

            <form className="inv-modal-body" onSubmit={(e) => void handleSubmitAdjust(e)}>
              <div className="inv-adjust-summary">
                <strong>{adjustTarget.nameAr}</strong>
                <span>
                  المتبقي الحالي:{' '}
                  <strong className="inv-num">{formatInvNumber(adjustTarget.remainingQty)}</strong>{' '}
                  {adjustTarget.unit} · إجمالي التسويات:{' '}
                  <strong className="inv-num">{formatSignedDelta(adjustTarget.adjustmentQty)}</strong>
                </span>
              </div>

              {adjustError && (
                <div className="inv-form-error" role="alert">
                  {adjustError}
                </div>
              )}

              <div className="inv-adjust-toggle" role="group" aria-label="نوع التسوية">
                <button
                  type="button"
                  aria-pressed={adjustType === 'surplus'}
                  className={`inv-adjust-opt inv-adjust-opt--plus${adjustType === 'surplus' ? ' is-active' : ''}`}
                  onClick={() => setAdjustType('surplus')}
                >
                  زيادة (+)
                </button>
                <button
                  type="button"
                  aria-pressed={adjustType === 'deficit'}
                  className={`inv-adjust-opt inv-adjust-opt--minus${adjustType === 'deficit' ? ' is-active' : ''}`}
                  onClick={() => setAdjustType('deficit')}
                >
                  عجز (-)
                </button>
              </div>

              <label className="inv-field">
                <span>الكمية *</span>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  dir="ltr"
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  placeholder="مثال: 5"
                />
              </label>

              <label className="inv-field">
                <span>سبب التسوية (إلزامي) *</span>
                <textarea
                  rows={3}
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="اكتب سبب تسجيل العجز أو الزيادة للتوثيق في سجل التدقيق…"
                />
              </label>

              <footer className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  onClick={() => setAdjustTarget(null)}
                  disabled={adjustSubmitting}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="inv-btn inv-btn--primary"
                  disabled={adjustSubmitting}
                >
                  {adjustSubmitting ? 'جارٍ التسجيل…' : 'اعتماد التسوية'}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Soft Archive */}
      {archiveTarget && (
        <div
          className="inv-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inv-archive-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !archiveSubmitting) setArchiveTarget(null)
          }}
        >
          <div className="inv-modal inv-modal--narrow">
            <header className="inv-modal-header">
              <h2 id="inv-archive-modal-title">تأكيد حذف البند</h2>
              <button
                type="button"
                className="inv-modal-close"
                onClick={() => setArchiveTarget(null)}
                aria-label="إغلاق النافذة"
                disabled={archiveSubmitting}
              >
                <InvIcon name="close" size={18} />
              </button>
            </header>

            <div className="inv-modal-body">
              {archiveError && (
                <div className="inv-form-error" role="alert">
                  {archiveError}
                </div>
              )}
              <p className="inv-archive-desc">
                هل أنت متأكد من حذف البند <strong>«{archiveTarget.nameAr}»</strong>؟ سيتم تنفيذ حذف
                منطقي (أرشفة) مع حفظ السجل بالكامل في سجل التدقيق.
              </p>

              <footer className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  onClick={() => setArchiveTarget(null)}
                  disabled={archiveSubmitting}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  className="inv-btn inv-btn--danger"
                  onClick={() => void handleConfirmArchive()}
                  disabled={archiveSubmitting}
                >
                  {archiveSubmitting ? 'جارٍ الحذف…' : 'تأكيد الحذف'}
                </button>
              </footer>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
