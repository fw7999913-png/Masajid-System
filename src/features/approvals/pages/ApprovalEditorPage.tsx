// Create / Edit / Resubmit Approval Request page with original PDF/Image upload,
// interactive signature box placement (x%, y%, page), active internal signers, and Templates.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type {
  ApprovalRequestDetail,
  ApprovalSignerCandidate,
  ApprovalSourceMediaType,
  ApprovalTemplateRecord,
} from '../../../../shared/approvals'
import type { ModuleKey, Person, ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage } from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { canCreateApprovals } from '../../../shared/lib/moduleAccess'
import { DocumentSignatureCanvas, type SignatureBoxOverlay } from '../components/DocumentSignatureCanvas'
import {
  approvalSourceUrl,
  createApprovalRequest,
  createApprovalTemplate,
  getApprovalDetail,
  listApprovalSigners,
  listApprovalTemplates,
  resubmitApprovalRequest,
  updateApprovalRequest,
  uploadApprovalSource,
} from '../data/approvalsClient'
import { DEMO_DOCUMENT_IMAGE_URL } from '../data/demoApprovals'

interface DraftSlot {
  key: string
  signerUserId: string
  signerRoleLabel: string
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
}

function parseModule(raw: string | null): ModuleKey {
  if (raw === 'inventory' || raw === 'management') return raw
  return 'projects'
}

export function ApprovalEditorPage({
  user,
  connected,
  projects = [],
}: {
  user: Person
  connected: boolean
  projects?: readonly ProjectRecord[]
}) {
  const navigate = useNavigate()
  const { approvalId } = useParams()
  const [searchParams] = useSearchParams()
  const isEditMode = Boolean(approvalId)
  const initialModule = parseModule(searchParams.get('module'))

  const [moduleKey, setModuleKey] = useState<ModuleKey>(initialModule)
  const [existing, setExisting] = useState<ApprovalRequestDetail | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectId, setProjectId] = useState('')
  const [appendSignaturePage, setAppendSignaturePage] = useState(false)

  const [sourceStorageKey, setSourceStorageKey] = useState('')
  const [sourceMediaType, setSourceMediaType] = useState<ApprovalSourceMediaType>('application/pdf')
  const [sourceFilename, setSourceFilename] = useState('')
  const [sourceByteSize, setSourceByteSize] = useState(0)
  const [pageCount, setPageCount] = useState(1)
  const [previewUrl, setPreviewUrl] = useState('')
  const [currentPage, setCurrentPage] = useState(1)

  const [signers, setSigners] = useState<ApprovalSignerCandidate[]>([])
  const [templates, setTemplates] = useState<ApprovalTemplateRecord[]>([])
  const [slots, setSlots] = useState<DraftSlot[]>([])
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null)

  const [templateName, setTemplateName] = useState('')
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [templateNotice, setTemplateNotice] = useState('')

  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [loading, setLoading] = useState(isEditMode)
  const [error, setError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const objectUrlRef = useRef<string | null>(null)

  const allowCreate = canCreateApprovals(user, moduleKey)

  useEffect(() => {
    document.title = isEditMode
      ? 'تعديل وإعادة إرسال طلب اعتماد | نظام مساجد'
      : 'طلب اعتماد جديد | نظام مساجد'
  }, [isEditMode])

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      listApprovalSigners(connected, controller.signal),
      listApprovalTemplates(connected, moduleKey, controller.signal),
    ])
      .then(([signerRows, tplRows]) => {
        if (!controller.signal.aborted) {
          setSigners(signerRows)
          setTemplates(tplRows)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [connected, moduleKey])

  useEffect(() => {
    if (!approvalId) return
    const controller = new AbortController()
    getApprovalDetail(connected, approvalId, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted) return
        setExisting(detail)
        setModuleKey(detail.moduleKey)
        setTitle(detail.title)
        setDescription(detail.description)
        setProjectId(detail.projectId ?? '')
        setAppendSignaturePage(detail.appendSignaturePage)
        setSourceMediaType(detail.sourceMediaType)
        setSourceFilename(detail.sourceFilename)
        setSourceByteSize(detail.sourceByteSize)
        setPageCount(detail.pageCount)
        setPreviewUrl(connected ? approvalSourceUrl(detail.id) : DEMO_DOCUMENT_IMAGE_URL)
        const loadedSlots: DraftSlot[] = detail.steps.map((s, idx) => ({
          key: `slot-${idx + 1}-${s.id}`,
          signerUserId: s.signerUserId,
          signerRoleLabel: s.signerRoleLabel,
          coordPage: s.coordPage,
          coordXPct: s.coordXPct,
          coordYPct: s.coordYPct,
          boxWPct: s.boxWPct,
          boxHPct: s.boxHPct,
        }))
        setSlots(loadedSlots)
        setSelectedSlotKey(loadedSlots[0]?.key ?? null)
        setLoading(false)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(err))
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [approvalId, connected])

  const signerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of signers) map.set(s.id, s.name)
    return map
  }, [signers])

  async function handleFileSelect(file: File | null) {
    if (!file) return
    setError('')
    setUploading(true)
    try {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      const localUrl = URL.createObjectURL(file)
      objectUrlRef.current = localUrl

      if (!connected) {
        setSourceStorageKey('demo-uploaded')
        setSourceMediaType((file.type as ApprovalSourceMediaType) || 'application/pdf')
        setSourceFilename(file.name)
        setSourceByteSize(file.size)
        setPageCount(1)
        setCurrentPage(1)
        setPreviewUrl(localUrl)
        setUploading(false)
        return
      }

      const uploaded = await uploadApprovalSource(moduleKey, file)
      setSourceStorageKey(uploaded.storageKey)
      setSourceMediaType(uploaded.mediaType)
      setSourceFilename(uploaded.filename)
      setSourceByteSize(uploaded.byteSize)
      setPageCount(uploaded.pageCount)
      setCurrentPage(1)
      setPreviewUrl(localUrl)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  function handleAddSigner() {
    const defaultSigner = signers.find((s) => !slots.some((sl) => sl.signerUserId === s.id)) ?? signers[0]
    if (!defaultSigner) return
    const idx = slots.length
    const key = `slot-${Date.now()}-${idx}`
    const xPos = Math.max(4, Math.min(72, 68 - (idx % 3) * 30))
    const yPos = Math.max(10, Math.min(82, 74 - Math.floor(idx / 3) * 15))
    const next: DraftSlot = {
      key,
      signerUserId: defaultSigner.id,
      signerRoleLabel: '',
      coordPage: currentPage,
      coordXPct: xPos,
      coordYPct: yPos,
      boxWPct: 25,
      boxHPct: 12,
    }
    setSlots((prev) => [...prev, next])
    setSelectedSlotKey(key)
  }

  function handleRemoveSlot(key: string) {
    setSlots((prev) => {
      const next = prev.filter((s) => s.key !== key)
      if (selectedSlotKey === key) setSelectedSlotKey(next[0]?.key ?? null)
      return next
    })
  }

  function handleMoveSlotOrder(index: number, delta: -1 | 1) {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= slots.length) return
    setSlots((prev) => {
      const copy = [...prev]
      const [moved] = copy.splice(index, 1)
      copy.splice(targetIdx, 0, moved!)
      return copy
    })
  }

  function handleMoveBox(key: string, nextXPct: number, nextYPct: number, nextPage: number) {
    setSlots((prev) =>
      prev.map((s) =>
        s.key === key ? { ...s, coordXPct: nextXPct, coordYPct: nextYPct, coordPage: nextPage } : s,
      ),
    )
  }

  function handleApplyTemplate(template: ApprovalTemplateRecord) {
    const fallbackSigner = signers[0]?.id ?? ''
    const applied: DraftSlot[] = template.slots.map((sl, idx) => ({
      key: `tpl-${template.id}-${idx}-${Date.now()}`,
      signerUserId: (sl.signerUserId && signerNameById.has(sl.signerUserId)) ? sl.signerUserId : fallbackSigner,
      signerRoleLabel: sl.signerRoleLabel,
      coordPage: Math.min(pageCount, Math.max(1, sl.coordPage)),
      coordXPct: sl.coordXPct,
      coordYPct: sl.coordYPct,
      boxWPct: sl.boxWPct,
      boxHPct: sl.boxHPct,
    }))
    setSlots(applied)
    setAppendSignaturePage(template.appendSignaturePage)
    setSelectedSlotKey(applied[0]?.key ?? null)
    setTemplateNotice(`تم تطبيق القالب «${template.name}» بنجاح.`)
  }

  async function handleSaveTemplate() {
    if (!templateName.trim() || slots.length === 0) return
    setSavingTemplate(true)
    setTemplateNotice('')
    setError('')
    try {
      if (!connected) {
        setTemplateNotice('تم حفظ القالب في جلسة المعاينة.')
        setTemplateName('')
        setSavingTemplate(false)
        return
      }
      const created = await createApprovalTemplate(
        moduleKey,
        templateName.trim(),
        appendSignaturePage,
        slots.map((s, idx) => ({
          stepOrder: idx + 1,
          signerUserId: s.signerUserId || null,
          signerRoleLabel: s.signerRoleLabel.trim(),
          coordPage: s.coordPage,
          coordXPct: s.coordXPct,
          coordYPct: s.coordYPct,
          boxWPct: s.boxWPct,
          boxHPct: s.boxHPct,
        })),
      )
      setTemplates((prev) => [created, ...prev])
      setTemplateName('')
      setTemplateNotice(`تم حفظ القالب «${created.name}» لاستخدامه لاحقًا.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSavingTemplate(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!title.trim()) {
      setError('أدخل عنوان طلب الاعتماد.')
      return
    }
    if (!isEditMode && !sourceStorageKey) {
      setError('ارفع الورقة الأصلية (PDF أو صورة PNG/JPG) أولًا.')
      return
    }
    if (slots.length === 0 || slots.some((s) => !s.signerUserId)) {
      setError('أضف موقّعًا واحدًا على الأقل وحدد اسم كل موقّع.')
      return
    }

    const formattedSteps = slots.map((s, idx) => ({
      stepOrder: idx + 1,
      signerUserId: s.signerUserId,
      signerRoleLabel: s.signerRoleLabel.trim(),
      coordPage: Math.min(pageCount, Math.max(1, s.coordPage)),
      coordXPct: s.coordXPct,
      coordYPct: s.coordYPct,
      boxWPct: s.boxWPct,
      boxHPct: s.boxHPct,
    }))

    setSubmitting(true)
    try {
      if (!connected) {
        navigate('/approvals/demo-appr-1')
        return
      }
      if (isEditMode && approvalId) {
        await updateApprovalRequest(approvalId, {
          title: title.trim(),
          description: description.trim(),
          projectId: moduleKey === 'projects' && projectId ? projectId : null,
          appendSignaturePage,
          ...(sourceStorageKey
            ? {
                sourceStorageKey,
                sourceMediaType,
                sourceFilename,
                sourceByteSize,
                pageCount,
              }
            : {}),
        })
        const resubmitted = await resubmitApprovalRequest(approvalId, {
          steps: formattedSteps,
          appendSignaturePage,
        })
        navigate(`/approvals/${encodeURIComponent(resubmitted.id)}`)
      } else {
        const created = await createApprovalRequest({
          moduleKey,
          projectId: moduleKey === 'projects' && projectId ? projectId : null,
          title: title.trim(),
          description: description.trim(),
          sourceStorageKey,
          sourceMediaType,
          sourceFilename,
          sourceByteSize,
          pageCount,
          appendSignaturePage,
          steps: formattedSteps,
        })
        navigate(`/approvals/${encodeURIComponent(created.id)}`)
      }
    } catch (err) {
      setError(errorMessage(err))
      setSubmitting(false)
    }
  }

  const canvasBoxes: SignatureBoxOverlay[] = useMemo(
    () =>
      slots.map((s, idx) => ({
        key: s.key,
        stepOrder: idx + 1,
        signerName: signerNameById.get(s.signerUserId) ?? 'اختر موقّعًا',
        signerRoleLabel: s.signerRoleLabel,
        coordPage: s.coordPage,
        coordXPct: s.coordXPct,
        coordYPct: s.coordYPct,
        boxWPct: s.boxWPct,
        boxHPct: s.boxHPct,
      })),
    [slots, signerNameById],
  )

  if (!allowCreate) {
    return (
      <div className="bento-page appr-page">
        <section className="detail-panel" role="alert">
          <h1>صلاحية غير متاحة</h1>
          <p className="muted-line">إنشاء أو تعديل طلبات الاعتماد متاح للمشرفين ومديري الأقسام فقط.</p>
          <Link className="button-link" to="/approvals">
            العودة إلى قسم الاعتمادات
          </Link>
        </section>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="bento-page appr-page">
        <div className="bento-card appr-state-card">جارٍ تحميل بيانات الطلب...</div>
      </div>
    )
  }

  return (
    <div className="bento-page appr-page">
      <header className="appr-page-header">
        <div className="appr-page-header-start">
          <Link className="appr-back-pill" to={isEditMode && approvalId ? `/approvals/${encodeURIComponent(approvalId)}` : '/approvals'}>
            <Icon name="chevronRight" />
            <span>رجوع</span>
          </Link>
          <h1 className="appr-page-title">
            {isEditMode ? 'تعديل وإعادة إرسال طلب الاعتماد' : 'طلب اعتماد جديد'}
          </h1>
        </div>
      </header>

      {existing?.returnReason && (
        <div className="bento-card appr-alert-banner appr-alert-banner--returned" role="status">
          <strong>سبب الإعادة للتعديل:</strong>
          <p>{existing.returnReason}</p>
        </div>
      )}

      {error && (
        <div className="bento-card appr-alert-banner appr-alert-banner--error" role="alert">
          <span>{error}</span>
        </div>
      )}

      <form className="appr-editor-layout" onSubmit={handleSubmit}>
        {/* Left/Top Column: Metadata + Upload + Signers + Templates */}
        <div className="appr-editor-sidebar">
          <section className="bento-card appr-form-card">
            <h2>1. بيانات الوثيقة الأصلية</h2>

            <label className="appr-field">
              <span>عنوان طلب الاعتماد *</span>
              <input
                type="text"
                required
                maxLength={240}
                placeholder="مثال: اعتماد مستخلص الدفعة الثالثة — جامع الرحمة"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>

            {moduleKey === 'projects' && projects.length > 0 && (
              <label className="appr-field">
                <span>المشروع المرتبط (اختياري)</span>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">— غير مرتبط بمشروع محدد —</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.mosqueName || p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="appr-field">
              <span>ملاحظات مختصرة (اختياري)</span>
              <textarea
                rows={2}
                maxLength={4000}
                placeholder="تفاصيل إضافية للموقّعين..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <div className="appr-upload-box">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => void handleFileSelect(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                className="button-secondary appr-upload-btn"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="folder" />
                <span>
                  {uploading
                    ? 'جارٍ رفع وفحص الورقة...'
                    : sourceFilename
                      ? `استبدال الورقة (${sourceFilename})`
                      : 'رفع الورقة الأصلية (PDF أو صورة PNG/JPG)'}
                </span>
              </button>
              {sourceFilename && (
                <small className="appr-upload-meta">
                  {sourceFilename} • {formatNumber(pageCount)} {pageCount === 1 ? 'صفحة' : 'صفحات'}
                </small>
              )}
            </div>

            <label className="appr-checkbox-row">
              <input
                type="checkbox"
                checked={appendSignaturePage}
                onChange={(e) => setAppendSignaturePage(e.target.checked)}
              />
              <span>إضافة صفحة توقيعات رسمية مستقلة في نهاية الملف</span>
            </label>
          </section>

          {/* Templates Section */}
          <section className="bento-card appr-form-card">
            <h2>2. قوالب مواقع التوقيع</h2>
            {templates.length > 0 ? (
              <div className="appr-templates-chips">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="appr-template-chip"
                    onClick={() => handleApplyTemplate(tpl)}
                  >
                    <Icon name="layers" />
                    <span>{tpl.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted-line">لا توجد قوالب محفوظة بعد لهذا القسم.</p>
            )}

            {slots.length > 0 && (
              <div className="appr-save-template-row">
                <input
                  type="text"
                  maxLength={180}
                  placeholder="اسم القالب لحفظ المواقع الحالية..."
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <button
                  type="button"
                  className="button-secondary compact-btn"
                  disabled={savingTemplate || !templateName.trim()}
                  onClick={() => void handleSaveTemplate()}
                >
                  حفظ كقالب
                </button>
              </div>
            )}
            {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
          </section>

          {/* Sequential Signers Section */}
          <section className="bento-card appr-form-card">
            <div className="appr-section-subhead">
              <h2>3. الموقّعون بالترتيب التسلسلي</h2>
              <button
                type="button"
                className="button-secondary compact-btn"
                onClick={handleAddSigner}
                disabled={signers.length === 0}
              >
                <Icon name="plus" />
                <span>إضافة موقّع</span>
              </button>
            </div>

            {slots.length === 0 ? (
              <p className="muted-line">أضف الموقّعين بالتسلسل ثم انقر فوق الورقة لتحديد موقع توقيع كل شخص.</p>
            ) : (
              <div className="appr-signers-list">
                {slots.map((slot, idx) => {
                  const active = selectedSlotKey === slot.key
                  return (
                    <div
                      key={slot.key}
                      className={`appr-signer-row${active ? ' is-selected' : ''}`}
                      onClick={() => {
                        setSelectedSlotKey(slot.key)
                        setCurrentPage(slot.coordPage)
                      }}
                    >
                      <div className="appr-signer-row-head">
                        <span className="appr-signer-order">{formatNumber(idx + 1)}</span>
                        <select
                          aria-label={`الموقّع رقم ${idx + 1}`}
                          value={slot.signerUserId}
                          onChange={(e) =>
                            setSlots((prev) =>
                              prev.map((s) => (s.key === slot.key ? { ...s, signerUserId: e.target.value } : s)),
                            )
                          }
                        >
                          {signers.map((cand) => (
                            <option key={cand.id} value={cand.id}>
                              {cand.name}
                            </option>
                          ))}
                        </select>
                        <div className="appr-signer-row-btns">
                          <button
                            type="button"
                            className="bento-icon-action-btn"
                            aria-label="تحريك للأعلى"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleMoveSlotOrder(idx, -1)
                            }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="bento-icon-action-btn"
                            aria-label="تحريك للأسفل"
                            disabled={idx === slots.length - 1}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleMoveSlotOrder(idx, 1)
                            }}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="bento-icon-action-btn bento-icon-action-btn--danger"
                            aria-label="حذف الموقّع"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleRemoveSlot(slot.key)
                            }}
                          >
                            <Icon name="trash" />
                          </button>
                        </div>
                      </div>

                      <div className="appr-signer-row-meta">
                        <input
                          type="text"
                          maxLength={120}
                          placeholder="الصفة الوظيفية (مثال: المدير المالي)"
                          value={slot.signerRoleLabel}
                          onChange={(e) =>
                            setSlots((prev) =>
                              prev.map((s) => (s.key === slot.key ? { ...s, signerRoleLabel: e.target.value } : s)),
                            )
                          }
                        />
                        <span className="appr-coord-pill" dir="ltr">
                          ص {formatNumber(slot.coordPage)} • {Math.round(slot.coordXPct)}%, {Math.round(slot.coordYPct)}%
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="appr-submit-bar">
              <button type="submit" className="bento-new-project-btn appr-submit-btn" disabled={submitting || uploading}>
                <Icon name="check" />
                <span>
                  {submitting
                    ? 'جارٍ الإرسال...'
                    : isEditMode
                      ? 'حفظ وإعادة الإرسال للتوقيع'
                      : 'إرسال الطلب للتوقيع التسلسلي'}
                </span>
              </button>
            </div>
          </section>
        </div>

        {/* Right/Main Column: Interactive Document Canvas */}
        <section className="bento-card appr-canvas-card">
          <div className="appr-section-subhead">
            <h2>معاينة الورقة وتحديد مواقع التوقيعات</h2>
            {selectedSlotKey && (
              <span className="bento-status-pill bento-status-pill--live">
                اخترت الموقّع #{formatNumber(slots.findIndex((s) => s.key === selectedSlotKey) + 1)}
              </span>
            )}
          </div>

          {previewUrl ? (
            <DocumentSignatureCanvas
              sourceUrl={previewUrl}
              sourceMediaType={sourceMediaType}
              pageCount={pageCount}
              currentPage={currentPage}
              onPageChange={setCurrentPage}
              boxes={canvasBoxes}
              editable
              selectedBoxKey={selectedSlotKey}
              onSelectBox={setSelectedSlotKey}
              onMoveBox={handleMoveBox}
            />
          ) : (
            <div className="appr-canvas-placeholder">
              <Icon name="report" />
              <p>ارفع الورقة الأصلية (PDF أو صورة) لعرضها هنا وتحديد مواقع التوقيعات مباشرة عليها.</p>
            </div>
          )}
        </section>
      </form>
    </div>
  )
}
