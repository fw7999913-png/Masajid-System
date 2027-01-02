import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import associationLogo from '../../../assets/association-logo.png'
import {
  fetchInventoryItems,
  fetchInventoryOperations,
  fetchInventoryOperationSurvey,
  getInventoryErrorMessage,
} from '../api/inventoryApi'
import {
  INV_OPERATION_STATUS_LABELS,
  type InvBootstrapResponse,
  type InvItemDto,
  type InvOperationDto,
} from '../domain/contracts'
import {
  buildAnnual12PrintHtml,
  buildHandover2PagesPrintHtml,
  printStandaloneHtmlDocument,
} from '../domain/officialFormPrint'
import {
  buildHandoverDocumentData,
  coerceOfficialFormKey,
  DEFAULT_ANNUAL_TABLE_HEADERS,
  DEFAULT_INV_COMMITTEE,
  getOfficialFormMeta,
  INV_ANNUAL_QUICK_JUMPS,
  INV_OFFICIAL_FORMS,
  isHandoverFormKey,
  resolveOfficialFormKeyForOperation,
  toInvEnglishDigits,
  type InvCommitteeConfig,
  type InvHandoverDocumentData,
  type InvHandoverFormKey,
  type InvOfficialFormKey,
} from '../domain/officialForms'
import type { InvSurveyDto, InvSurveyOptionKey, InvSurveyQuestionKey } from '../domain/surveySchema'
import { InvIcon } from './InvIcons'
import { OfficialFormSheet } from './OfficialFormSheet'

interface ToastState {
  kind: 'ok' | 'error'
  text: string
}

export interface OfficialFormsViewProps {
  bootstrap: InvBootstrapResponse
  initialOperation?: InvOperationDto | null
}

export function OfficialFormsView({
  bootstrap,
  initialOperation = null,
}: OfficialFormsViewProps) {
  const { activeYear } = bootstrap
  const rawYear = activeYear?.year_number
  const yearNumber =
    typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2200
      ? rawYear
      : 2026
  const isYearClosed = Boolean(activeYear?.is_closed)

  const [searchParams, setSearchParams] = useSearchParams()
  const urlOpId = searchParams.get('op')
  const urlTemplate = searchParams.get('template')

  const matchedInitialOp =
    initialOperation && (!urlOpId || urlOpId === initialOperation.id)
      ? initialOperation
      : null

  const initialFormKey: InvOfficialFormKey =
    coerceOfficialFormKey(urlTemplate)
    ?? (matchedInitialOp ? resolveOfficialFormKeyForOperation(matchedInitialOp) : 'inventory12')

  // Active form & linked operation
  const [selectedFormKey, setSelectedFormKey] = useState<InvOfficialFormKey>(initialFormKey)
  const [selectedOpId, setSelectedOpId] = useState<string>(
    () => matchedInitialOp?.id ?? urlOpId ?? '',
  )

  // Real data from API: fiscal year items (for 12-page Annual Inventory) + operations (for 9 Handovers)
  const [annualItems, setAnnualItems] = useState<InvItemDto[]>([])
  const [operations, setOperations] = useState<InvOperationDto[]>(() =>
    matchedInitialOp ? [matchedInitialOp] : [],
  )
  const [loading, setLoading] = useState<boolean>(true)
  const [loadError, setLoadError] = useState<string>('')

  // Survey cache for linked handover operations
  const [surveyCache, setSurveyCache] = useState<Record<string, InvSurveyDto | null>>({})

  // Print-only customization state
  const [committee, setCommittee] = useState<InvCommitteeConfig>(() => ({
    ...DEFAULT_INV_COMMITTEE,
    members: [...DEFAULT_INV_COMMITTEE.members],
  }))
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({})
  const [editMode, setEditMode] = useState<boolean>(false)
  const [committeeModalOpen, setCommitteeModalOpen] = useState<boolean>(false)
  const [committeeDraft, setCommitteeDraft] = useState<InvCommitteeConfig>(() => ({
    ...DEFAULT_INV_COMMITTEE,
    members: [...DEFAULT_INV_COMMITTEE.members],
  }))

  // Handover document state (null when viewing inventory12)
  const [handoverData, setHandoverData] = useState<InvHandoverDocumentData | null>(() =>
    isHandoverFormKey(initialFormKey)
      ? buildHandoverDocumentData({
          formKey: initialFormKey,
          yearNumber,
          operation: matchedInitialOp,
        })
      : null,
  )

  const [printing, setPrinting] = useState<boolean>(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const appliedInitialOpRef = useRef<string | null>(matchedInitialOp?.id ?? null)

  // Load items + operations for active fiscal year
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function loadAll() {
      setLoading(true)
      setLoadError('')
      try {
        const [itemsRes, opsRes] = await Promise.all([
          fetchInventoryItems({ year: yearNumber }, controller.signal),
          fetchInventoryOperations({ year: yearNumber, limit: 500 }, controller.signal),
        ])
        if (!active || controller.signal.aborted) return
        setAnnualItems(itemsRes.items)
        setOperations(opsRes.operations)

        // Hydrate operation from ?op=... if navigated directly by URL
        if (urlOpId && appliedInitialOpRef.current !== urlOpId) {
          const matched = opsRes.operations.find((o) => o.id === urlOpId)
          if (matched) {
            const coerced = coerceOfficialFormKey(urlTemplate)
            const nextKey: InvHandoverFormKey =
              coerced && isHandoverFormKey(coerced)
                ? coerced
                : resolveOfficialFormKeyForOperation(matched)
            setSelectedFormKey(nextKey)
            setSelectedOpId(matched.id)
            setHandoverData(
              buildHandoverDocumentData({
                formKey: nextKey,
                yearNumber,
                operation: matched,
              }),
            )
            appliedInitialOpRef.current = matched.id
          }
        }
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setLoadError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void loadAll()
    return () => {
      active = false
      controller.abort()
    }
  }, [yearNumber, urlOpId, urlTemplate])

  const selectedOperation = useMemo(
    () => operations.find((op) => op.id === selectedOpId) ?? null,
    [operations, selectedOpId],
  )

  // Auto-load saved satisfaction survey when linked to a dispense operation
  useEffect(() => {
    if (!selectedOperation) return
    if (Object.prototype.hasOwnProperty.call(surveyCache, selectedOperation.id)) return
    const controller = new AbortController()
    let active = true

    async function loadSurvey() {
      try {
        const res = await fetchInventoryOperationSurvey(selectedOperation!.id, controller.signal)
        if (!active || controller.signal.aborted) return
        setSurveyCache((prev) => ({ ...prev, [selectedOperation!.id]: res.survey }))
        if (res.survey) {
          setHandoverData((prev) => {
            if (!prev || prev.sourceOperationId !== selectedOperation!.id) return prev
            return buildHandoverDocumentData({
              formKey: prev.key,
              yearNumber,
              operation: selectedOperation,
              survey: res.survey,
            })
          })
        }
      } catch {
        // Survey is optional
      }
    }

    void loadSurvey()
    return () => {
      active = false
      controller.abort()
    }
  }, [selectedOperation, surveyCache, yearNumber])

  const activeMeta = useMemo(() => getOfficialFormMeta(selectedFormKey), [selectedFormKey])
  const isAnnual = selectedFormKey === 'inventory12'

  const syncUrlParams = useCallback(
    (nextFormKey: InvOfficialFormKey, nextOpId: string) => {
      const next = new URLSearchParams(searchParams)
      next.set('template', nextFormKey)
      if (nextFormKey !== 'inventory12' && nextOpId) {
        next.set('op', nextOpId)
      } else {
        next.delete('op')
      }
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  const handleSelectForm = useCallback(
    (nextKey: InvOfficialFormKey) => {
      setSelectedFormKey(nextKey)
      if (nextKey === 'inventory12') {
        setHandoverData(null)
        syncUrlParams(nextKey, '')
        return
      }
      const op = operations.find((o) => o.id === selectedOpId) ?? null
      setHandoverData(
        buildHandoverDocumentData({
          formKey: nextKey,
          yearNumber,
          operation: op,
          survey: op ? (surveyCache[op.id] ?? null) : null,
        }),
      )
      syncUrlParams(nextKey, op?.id ?? '')
    },
    [operations, selectedOpId, surveyCache, syncUrlParams, yearNumber],
  )

  const handleSelectOperation = useCallback(
    (nextOpId: string) => {
      setSelectedOpId(nextOpId)
      if (!isHandoverFormKey(selectedFormKey)) return
      const op = operations.find((o) => o.id === nextOpId) ?? null
      setHandoverData(
        buildHandoverDocumentData({
          formKey: selectedFormKey,
          yearNumber,
          operation: op,
          survey: op ? (surveyCache[op.id] ?? null) : null,
        }),
      )
      syncUrlParams(selectedFormKey, op?.id ?? '')
    },
    [operations, selectedFormKey, surveyCache, syncUrlParams, yearNumber],
  )

  const handleResetCustomTexts = useCallback(() => {
    setCustomTexts({})
    setCommittee({
      ...DEFAULT_INV_COMMITTEE,
      members: [...DEFAULT_INV_COMMITTEE.members],
    })
    if (isHandoverFormKey(selectedFormKey)) {
      const op = operations.find((o) => o.id === selectedOpId) ?? null
      setHandoverData(
        buildHandoverDocumentData({
          formKey: selectedFormKey,
          yearNumber,
          operation: op,
          survey: op ? (surveyCache[op.id] ?? null) : null,
        }),
      )
    }
    setToast({ kind: 'ok', text: 'تمت استعادة النصوص والمسميات الأصلية.' })
  }, [operations, selectedFormKey, selectedOpId, surveyCache, yearNumber])

  const handleAddRowToHandover = useCallback(() => {
    if (!isHandoverFormKey(selectedFormKey)) return
    setHandoverData((prev) => {
      if (!prev) return prev
      if (prev.layoutType === 'mnt_dual') {
        return {
          ...prev,
          dualRows: [
            ...prev.dualRows,
            {
              id: `dual-add-${Date.now()}`,
              elec: 'بند كهرباء جديد',
              elecQty: prev.isLinkedToOperation ? '0' : '',
              plumb: '',
              plumbQty: prev.isLinkedToOperation ? '0' : '',
              note: '',
            },
          ],
        }
      }
      return {
        ...prev,
        standardRows: [
          ...prev.standardRows,
          {
            id: `std-add-${Date.now()}`,
            item: 'بند جديد',
            qty: prev.isLinkedToOperation ? '0' : '',
            unit: 'عدد',
            note: '',
          },
        ],
      }
    })
  }, [selectedFormKey])

  const handleDeleteHandoverRow = useCallback((rowId: string) => {
    setHandoverData((prev) => {
      if (!prev) return prev
      if (prev.layoutType === 'mnt_dual') {
        if (prev.dualRows.length <= 1) return prev
        return { ...prev, dualRows: prev.dualRows.filter((r) => r.id !== rowId) }
      }
      if (prev.standardRows.length <= 1) return prev
      return { ...prev, standardRows: prev.standardRows.filter((r) => r.id !== rowId) }
    })
  }, [])

  const handleUpdateHandoverField = useCallback(
    (
      field:
        | 'title'
        | 'intro'
        | 'delivererTitle'
        | 'receiverTitle'
        | 'mosque'
        | 'deliverer'
        | 'receiver'
        | 'date'
        | 'mobile'
        | 'idNum'
        | 'regNum',
      value: string,
    ) => {
      setHandoverData((prev) => (prev ? { ...prev, [field]: toInvEnglishDigits(value) } : prev))
    },
    [],
  )

  const handleUpdateDualRow = useCallback(
    (
      rowId: string,
      field: 'elec' | 'elecQty' | 'plumb' | 'plumbQty' | 'note',
      value: string,
    ) => {
      setHandoverData((prev) =>
        prev
          ? {
              ...prev,
              dualRows: prev.dualRows.map((r) =>
                r.id === rowId ? { ...r, [field]: toInvEnglishDigits(value) } : r,
              ),
            }
          : prev,
      )
    },
    [],
  )

  const handleUpdateStandardRow = useCallback(
    (rowId: string, field: 'item' | 'qty' | 'note', value: string) => {
      setHandoverData((prev) =>
        prev
          ? {
              ...prev,
              standardRows: prev.standardRows.map((r) =>
                r.id === rowId ? { ...r, [field]: toInvEnglishDigits(value) } : r,
              ),
            }
          : prev,
      )
    },
    [],
  )

  const handleToggleSurveyInitiative = useCallback((initiative: string) => {
    setHandoverData((prev) => {
      if (!prev) return prev
      const exists = prev.survey.initiatives.includes(initiative)
      return {
        ...prev,
        survey: {
          ...prev.survey,
          initiatives: exists
            ? prev.survey.initiatives.filter((i) => i !== initiative)
            : [...prev.survey.initiatives, initiative],
        },
      }
    })
  }, [])

  const handleSelectSurveyAnswer = useCallback(
    (questionKey: InvSurveyQuestionKey, optionKey: InvSurveyOptionKey) => {
      setHandoverData((prev) => {
        if (!prev) return prev
        const nextAnswers = { ...prev.survey.answers }
        if (nextAnswers[questionKey] === optionKey) {
          delete nextAnswers[questionKey]
        } else {
          nextAnswers[questionKey] = optionKey
        }
        return { ...prev, survey: { ...prev.survey, answers: nextAnswers } }
      })
    },
    [],
  )

  const handleUpdateSurveyText = useCallback(
    (
      field: 'suggestions' | 'adminMessage' | 'newsChannel' | 'respondentName' | 'respondentPhone',
      value: string,
    ) => {
      setHandoverData((prev) =>
        prev
          ? { ...prev, survey: { ...prev.survey, [field]: toInvEnglishDigits(value) } }
          : prev,
      )
    },
    [],
  )

  const handleJumpToSheet = useCallback((sheetNumber: number) => {
    const el = document.getElementById(`inv-pdf-sheet-${sheetNumber}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  const handlePrintPdf = useCallback(
    async (forceBlank: boolean) => {
      if (printing) return
      setPrinting(true)
      setToast(null)
      try {
        const html = isAnnual
          ? buildAnnual12PrintHtml({
              yearNumber,
              items: annualItems,
              committee,
              headers: DEFAULT_ANNUAL_TABLE_HEADERS,
              customTexts,
              forceBlank,
              logoUrl: associationLogo,
            })
          : buildHandover2PagesPrintHtml({
              doc:
                handoverData
                ?? buildHandoverDocumentData({
                  formKey: selectedFormKey as InvHandoverFormKey,
                  yearNumber,
                  operation: null,
                }),
              forceBlank,
              logoUrl: associationLogo,
            })
        await printStandaloneHtmlDocument(html)
      } catch (err) {
        setToast({
          kind: 'error',
          text: err instanceof Error ? err.message : 'تعذّر تجهيز ملف PDF للطباعة.',
        })
      } finally {
        setPrinting(false)
      }
    },
    [
      annualItems,
      committee,
      customTexts,
      handoverData,
      isAnnual,
      printing,
      selectedFormKey,
      yearNumber,
    ],
  )

  const openCommitteeModal = () => {
    setCommitteeDraft({
      chairman: committee.chairman,
      ceo: committee.ceo,
      decisionText: committee.decisionText,
      members: [...committee.members],
    })
    setCommitteeModalOpen(true)
  }

  const saveCommitteeModal = (e: React.FormEvent) => {
    e.preventDefault()
    setCommittee({
      chairman: toInvEnglishDigits(committeeDraft.chairman).trim(),
      ceo: toInvEnglishDigits(committeeDraft.ceo).trim(),
      decisionText:
        toInvEnglishDigits(committeeDraft.decisionText).trim()
        || DEFAULT_INV_COMMITTEE.decisionText,
      members: committeeDraft.members
        .map((m) => toInvEnglishDigits(m).trim())
        .filter(Boolean),
    })
    setCustomTexts((prev) => {
      const next = { ...prev }
      delete next.p1_decision
      return next
    })
    setCommitteeModalOpen(false)
    setToast({ kind: 'ok', text: 'تم تحديث أسماء اللجنة والقرار في المعاينة والطباعة.' })
  }

  return (
    <div className="inv-pdf-ref-stack">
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

      {/* Top Soft Bento Control Card — 100% Matched to inventory_preview.html & image_3.png */}
      <section className="inv-bento-card inv-pdf-ctrl-card" aria-label="التحكم في الاستمارات الرسمية PDF">
        {/* Row 1: Title/Subtitle (Right) + 3 Soft Customization Buttons (Left) */}
        <div className="inv-pdf-ctrl-top">
          <div className="inv-pdf-ctrl-heading">
            <h1>الاستمارات الرسمية (PDF) — بالكليشة والشعار الأصليين</h1>
            <p>
              ملف الجرد السنوي الكامل (<span className="inv-num">12</span> صفحة) + جميع محاضر
              التسليم واستبانات رضى المستفيدين (<span className="inv-num">9</span> محاضر).
            </p>
          </div>

          <div className="inv-pdf-ctrl-tools">
            <button
              type="button"
              className="inv-pdf-tool-btn inv-pdf-tool-btn--slate"
              onClick={openCommitteeModal}
              disabled={isYearClosed}
            >
              <span>تعديل أسماء اللجنة والقرار ✏️</span>
            </button>

            <button
              type="button"
              className={`inv-pdf-tool-btn ${
                editMode ? 'inv-pdf-tool-btn--amber-active' : 'inv-pdf-tool-btn--amber'
              }`}
              onClick={() => setEditMode((v) => !v)}
              disabled={isYearClosed}
            >
              <span>
                {editMode
                  ? 'إنهاء تعديل النصوص ✓'
                  : 'تعديل النصوص والمسميات وإضافة بند ✏️'}
              </span>
            </button>

            <button
              type="button"
              className="inv-pdf-tool-btn inv-pdf-tool-btn--muted"
              onClick={handleResetCustomTexts}
              disabled={isYearClosed}
            >
              <span>استعادة النصوص الأصلية</span>
            </button>
          </div>
        </div>

        {/* Inline Edit Mode Banner */}
        {editMode && (
          <div className="inv-pdf-edit-banner" role="status">
            <span>
              وضع تعديل النصوص والمسميات مفعّل — انقر على العناوين أو المقدمة أو أسماء البنود
              داخل الورقة للتعديل المباشر قبل الطباعة.
            </span>
            <div className="inv-pdf-edit-banner-actions">
              {!isAnnual && (
                <button
                  type="button"
                  className="inv-pdf-mini-btn inv-pdf-mini-btn--emerald"
                  onClick={handleAddRowToHandover}
                >
                  + إضافة بند جديد
                </button>
              )}
              <button
                type="button"
                className="inv-pdf-mini-btn inv-pdf-mini-btn--amber"
                onClick={() => setEditMode(false)}
              >
                إنهاء ✓
              </button>
            </div>
          </div>
        )}

        {/* Row 2: Form Select (Right) + Optional Operation Picker + Primary/Blank PDF Download Buttons (Left) */}
        <div className="inv-pdf-ctrl-main">
          <div className="inv-pdf-select-col">
            <label htmlFor="inv-pdf-form-select" className="inv-pdf-select-label">
              اختر الاستمارة الرسمية
            </label>
            <select
              id="inv-pdf-form-select"
              className="inv-pdf-select"
              value={selectedFormKey}
              onChange={(e) => handleSelectForm(e.target.value as InvOfficialFormKey)}
            >
              {INV_OFFICIAL_FORMS.map((form) => (
                <option key={form.key} value={form.key}>
                  {form.labelAr}
                </option>
              ))}
            </select>

            {/* Operation Linking Bar (shown elegantly underneath select for any of the 9 handovers) */}
            {!isAnnual && (
              <div className="inv-pdf-op-linker">
                <label htmlFor="inv-pdf-op-select" className="inv-pdf-select-label">
                  تعبئة المحضر من عملية مسجّلة (اختياري)
                </label>
                <div className="inv-pdf-op-linker-row">
                  <select
                    id="inv-pdf-op-select"
                    className="inv-pdf-op-select"
                    value={selectedOpId}
                    onChange={(e) => handleSelectOperation(e.target.value)}
                    disabled={loading && operations.length === 0}
                  >
                    <option value="">— استمارة فارغة (بدون تعبئة سابقة) —</option>
                    {operations.map((op) => {
                      const hasSig = Boolean(op.esign?.signatureData)
                      const statusAr = INV_OPERATION_STATUS_LABELS[op.status]
                      return (
                        <option key={op.id} value={op.id}>
                          {op.operationCode} — {op.mosqueName || 'بدون جهة'} ({statusAr})
                          {hasSig ? ' [موقّع إلكترونياً ✓]' : ''}
                        </option>
                      )
                    })}
                  </select>

                  {selectedOperation && handoverData?.esign.hasElectronicSignature && (
                    <span className="inv-pdf-op-esign-tag">
                      <InvIcon name="penTool" size={13} />
                      <span>توقيع الإمام مُدرج تلقائياً</span>
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="inv-pdf-download-col">
            <button
              type="button"
              className="inv-pdf-dl-btn inv-pdf-dl-btn--primary"
              disabled={printing}
              onClick={() => void handlePrintPdf(false)}
            >
              <span>
                {printing
                  ? 'جارٍ تجهيز ملف PDF…'
                  : `تحميل ملف PDF (${activeMeta.pages} صفحة)`}
              </span>
            </button>
            <button
              type="button"
              className="inv-pdf-dl-btn inv-pdf-dl-btn--blank"
              disabled={printing}
              onClick={() => void handlePrintPdf(true)}
            >
              <span>تحميل فارغة (PDF)</span>
            </button>
          </div>
        </div>

        {loadError && (
          <div className="inv-form-error" role="alert">
            {loadError}
          </div>
        )}

        {/* Row 3: 10 Quick-Switch Pills */}
        <div className="inv-pdf-quick-pills" role="tablist" aria-label="تبديل سريع بين الاستمارات الرسمية">
          {INV_OFFICIAL_FORMS.map((form) => {
            const isActive = form.key === selectedFormKey
            return (
              <button
                key={form.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`inv-pdf-pill${isActive ? ' is-active' : ''}`}
                onClick={() => handleSelectForm(form.key)}
              >
                {form.shortLabelAr}
              </button>
            )
          })}
        </div>

        {/* Row 4: Quick Page Jump (shown when inventory12 is active) */}
        {isAnnual && (
          <div className="inv-pdf-page-jump" aria-label="انتقال سريع لصفحات الجرد">
            <span className="inv-pdf-jump-label">انتقال سريع:</span>
            {INV_ANNUAL_QUICK_JUMPS.map((jump) => (
              <button
                key={jump.sheetNumber}
                type="button"
                className="inv-pdf-jump-btn"
                onClick={() => handleJumpToSheet(jump.sheetNumber)}
              >
                {jump.labelAr}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Authentic A4 Sheet Preview directly below control card */}
      <OfficialFormSheet
        selectedFormKey={selectedFormKey}
        yearNumber={yearNumber}
        annualItems={annualItems}
        committee={committee}
        tableHeaders={DEFAULT_ANNUAL_TABLE_HEADERS}
        customTexts={customTexts}
        handoverData={handoverData}
        editMode={editMode}
        onUpdateCustomText={(k, val) => setCustomTexts((prev) => ({ ...prev, [k]: val }))}
        onUpdateHandoverField={handleUpdateHandoverField}
        onUpdateDualRow={handleUpdateDualRow}
        onUpdateStandardRow={handleUpdateStandardRow}
        onDeleteHandoverRow={handleDeleteHandoverRow}
        onToggleSurveyInitiative={handleToggleSurveyInitiative}
        onSelectSurveyAnswer={handleSelectSurveyAnswer}
        onUpdateSurveyText={handleUpdateSurveyText}
      />

      {/* Committee Edit Modal */}
      {committeeModalOpen && (
        <div
          className="inv-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCommitteeModalOpen(false)
          }}
        >
          <div
            className="inv-modal inv-modal--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-committee-modal-title"
          >
            <div className="inv-modal-header">
              <h2 id="inv-committee-modal-title">تعديل أسماء لجنة الجرد والقرار</h2>
              <button
                type="button"
                className="inv-modal-close"
                aria-label="إغلاق"
                onClick={() => setCommitteeModalOpen(false)}
              >
                <InvIcon name="close" size={18} />
              </button>
            </div>
            <form className="inv-modal-body" onSubmit={saveCommitteeModal}>
              <label className="inv-field">
                <span>رئيس اللجنة</span>
                <input
                  type="text"
                  value={committeeDraft.chairman}
                  onChange={(e) =>
                    setCommitteeDraft((prev) => ({
                      ...prev,
                      chairman: toInvEnglishDigits(e.target.value),
                    }))
                  }
                />
              </label>

              <label className="inv-field">
                <span>المسؤول التنفيذي</span>
                <input
                  type="text"
                  value={committeeDraft.ceo}
                  onChange={(e) =>
                    setCommitteeDraft((prev) => ({
                      ...prev,
                      ceo: toInvEnglishDigits(e.target.value),
                    }))
                  }
                />
              </label>

              <label className="inv-field">
                <span>نص قرار تشكيل اللجنة (يُستبدل {'{YEAR}'} بالسنة)</span>
                <textarea
                  rows={2}
                  value={committeeDraft.decisionText}
                  onChange={(e) =>
                    setCommitteeDraft((prev) => ({
                      ...prev,
                      decisionText: toInvEnglishDigits(e.target.value),
                    }))
                  }
                />
              </label>

              <div className="inv-field">
                <span>أعضاء لجنة الجرد</span>
                <div className="inv-pdf-comm-members">
                  {committeeDraft.members.map((member, idx) => (
                    <div key={idx} className="inv-pdf-comm-member-row">
                      <input
                        type="text"
                        value={member}
                        placeholder={`اسم العضو ${idx + 1}...`}
                        onChange={(e) => {
                          const val = toInvEnglishDigits(e.target.value)
                          setCommitteeDraft((prev) => ({
                            ...prev,
                            members: prev.members.map((m, i) => (i === idx ? val : m)),
                          }))
                        }}
                      />
                      <button
                        type="button"
                        className="inv-icon-btn inv-icon-btn--danger"
                        aria-label={`حذف العضو ${idx + 1}`}
                        onClick={() =>
                          setCommitteeDraft((prev) => ({
                            ...prev,
                            members: prev.members.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <InvIcon name="trash" size={15} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="inv-btn inv-btn--outline inv-btn--sm"
                    onClick={() =>
                      setCommitteeDraft((prev) => ({
                        ...prev,
                        members: [...prev.members, ''],
                      }))
                    }
                  >
                    <InvIcon name="plus" size={14} />
                    <span>إضافة عضو</span>
                  </button>
                </div>
              </div>

              <div className="inv-modal-footer">
                <button
                  type="button"
                  className="inv-btn inv-btn--outline"
                  onClick={() => setCommitteeModalOpen(false)}
                >
                  إلغاء
                </button>
                <button type="submit" className="inv-btn inv-btn--emerald">
                  <InvIcon name="check" size={16} />
                  <span>حفظ التعديلات ✓</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
