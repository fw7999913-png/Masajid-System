// Create / Edit / Resubmit Approval Request page (Green Soft Bento PWA):
// - Mobile (< 768px): 3-Step Wizard inside a Soft Bento Bottom Sheet matching the approved reference design:
//   Step 1 (١. الملف) -> Step 2 (٢. الموقّعون) -> Step 3 (٣. المواقع) with HiDPI preview, drag & resize.
// - Desktop (>= 768px): Balanced 2-column Soft Bento layout with strict min-width: 0 / zero horizontal clipping.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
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

type WizardStep = 1 | 2 | 3

function parseModule(raw: string | null): ModuleKey {
  if (raw === 'inventory' || raw === 'management') return raw
  return 'projects'
}

function detectMediaType(file: File): ApprovalSourceMediaType {
  const lower = file.name.toLowerCase()
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) return 'application/pdf'
  if (file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (file.type === 'image/webp' || lower.endsWith('.webp')) return 'image/webp'
  return 'image/png'
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(max-width: 767px)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 767px)')
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return isMobile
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
  const isMobile = useIsMobileViewport()

  const [wizardStep, setWizardStep] = useState<WizardStep>(1)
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
  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [dragOver, setDragOver] = useState(false)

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
          setSigners(Array.isArray(signerRows) ? signerRows : [])
          setTemplates(Array.isArray(tplRows) ? tplRows : [])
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
        if (controller.signal.aborted || !detail) return
        setExisting(detail)
        setModuleKey(detail.moduleKey ?? 'projects')
        setTitle(detail.title ?? '')
        setDescription(detail.description ?? '')
        setProjectId(detail.projectId ?? '')
        setAppendSignaturePage(Boolean(detail.appendSignaturePage))
        setSourceMediaType(detail.sourceMediaType ?? 'application/pdf')
        setSourceFilename(detail.sourceFilename ?? '')
        setSourceByteSize(detail.sourceByteSize ?? 0)
        setPageCount(detail.pageCount ?? 1)
        setSourceBytes(null)
        setPreviewUrl(connected ? approvalSourceUrl(detail.id) : DEMO_DOCUMENT_IMAGE_URL)
        const loadedSlots: DraftSlot[] = (Array.isArray(detail.steps) ? detail.steps : []).map((s, idx) => ({
          key: `slot-${idx + 1}-${s.id}`,
          signerUserId: s.signerUserId,
          signerRoleLabel: s.signerRoleLabel ?? '',
          coordPage: s.coordPage ?? 1,
          coordXPct: s.coordXPct ?? 15,
          coordYPct: s.coordYPct ?? 75,
          boxWPct: s.boxWPct ?? 25,
          boxHPct: s.boxHPct ?? 12,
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

  const handleDetectedPages = useCallback((pages: number) => {
    if (pages >= 1) {
      setPageCount((prev) => Math.max(prev, pages))
    }
  }, [])

  async function handleFileSelect(file: File | null) {
    if (!file) return
    setError('')
    setUploading(true)
    try {
      const detectedType = detectMediaType(file)
      setSourceMediaType(detectedType)
      setSourceFilename(file.name)
      setSourceByteSize(file.size)
      setCurrentPage(1)

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }

      if (detectedType === 'application/pdf') {
        const arrayBuf = await file.arrayBuffer()
        setSourceBytes(new Uint8Array(arrayBuf))
        setPreviewUrl('')
      } else {
        setSourceBytes(null)
        const localUrl = URL.createObjectURL(file)
        objectUrlRef.current = localUrl
        setPreviewUrl(localUrl)
      }

      if (!connected) {
        setSourceStorageKey('demo-uploaded')
        setPageCount(1)
        setUploading(false)
        return
      }

      const uploaded = await uploadApprovalSource(moduleKey, file)
      setSourceStorageKey(uploaded.storageKey)
      setSourceMediaType(uploaded.mediaType)
      setSourceFilename(uploaded.filename)
      setSourceByteSize(uploaded.byteSize)
      setPageCount(uploaded.pageCount)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const dropped = e.dataTransfer.files?.[0] ?? null
    if (dropped) void handleFileSelect(dropped)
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

  function handleResizeBox(key: string, nextWPct: number, nextHPct: number) {
    setSlots((prev) =>
      prev.map((s) => (s.key === key ? { ...s, boxWPct: nextWPct, boxHPct: nextHPct } : s)),
    )
  }

  function handleApplyTemplate(template: ApprovalTemplateRecord) {
    const fallbackSigner = signers[0]?.id ?? ''
    const applied: DraftSlot[] = (Array.isArray(template.slots) ? template.slots : []).map((sl, idx) => ({
      key: `tpl-${template.id}-${idx}-${Date.now()}`,
      signerUserId: sl.signerUserId && signerNameById.has(sl.signerUserId) ? sl.signerUserId : fallbackSigner,
      signerRoleLabel: sl.signerRoleLabel,
      coordPage: Math.min(pageCount, Math.max(1, sl.coordPage)),
      coordXPct: sl.coordXPct,
      coordYPct: sl.coordYPct,
      boxWPct: sl.boxWPct,
      boxHPct: sl.boxHPct,
    }))
    setSlots(applied)
    setAppendSignaturePage(Boolean(template.appendSignaturePage))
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

  function handleWizardGoNext() {
    setError('')
    if (wizardStep === 1) {
      if (!title.trim()) {
        setError('أدخل عنوان طلب الاعتماد أولًا.')
        return
      }
      if (!isEditMode && !sourceStorageKey && !hasPreviewDocument) {
        setError('ارفع الورقة الأصلية (PDF أو صورة PNG/JPG) قبل المتابعة.')
        return
      }
      setWizardStep(2)
      return
    }
    if (wizardStep === 2) {
      if (slots.length === 0 || slots.some((s) => !s.signerUserId)) {
        setError('أضف موقّعًا واحدًا على الأقل قبل تحديد المواقع.')
        return
      }
      setWizardStep(3)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!title.trim()) {
      setError('أدخل عنوان طلب الاعتماد.')
      if (isMobile) setWizardStep(1)
      return
    }
    if (!isEditMode && !sourceStorageKey) {
      setError('ارفع الورقة الأصلية (PDF أو صورة PNG/JPG) أولًا.')
      if (isMobile) setWizardStep(1)
      return
    }
    if (slots.length === 0 || slots.some((s) => !s.signerUserId)) {
      setError('أضف موقّعًا واحدًا على الأقل وحدد اسم كل موقّع.')
      if (isMobile) setWizardStep(2)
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

  const hasPreviewDocument = Boolean(sourceBytes || previewUrl)

  if (!allowCreate) {
    return (
      <div className="bento-page appr-page">
        <section className="detail-panel" role="alert">
          <h1>صلاحية غير متاحة</h1>
          <p className="muted-line">إنشاء أو تعديل طلبات الاعتماد متاح للمشرفين ومديري الأقسام فقط.</p>
          <Link className="button-link" to={`/approvals?module=${moduleKey}`}>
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

  const backHref =
    isEditMode && approvalId
      ? `/approvals/${encodeURIComponent(approvalId)}`
      : `/approvals?module=${moduleKey}`

  // Shared File + Metadata Fields block
  const fileMetadataFields = (
    <>
      <label className="appr-field">
        <span>عنوان طلب الاعتماد *</span>
        <input
          type="text"
          required
          maxLength={240}
          placeholder="عنوان الطلب (مثال: خطاب ترسية مقاول)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>

      {moduleKey === 'projects' && projects.length > 0 && (
        <label className="appr-field">
          <span>المشروع المرتبط (اختياري)</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">إدارة المشاريع — غير مرتبط بمشروع محدد</option>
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

      {/* Mint Dashed Dropzone */}
      <div
        className={`appr-dropzone${dragOver ? ' is-drag-over' : ''}${sourceFilename ? ' has-file' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="رفع الورقة الأصلية"
          onChange={(e) => void handleFileSelect(e.target.files?.[0] ?? null)}
        />

        {sourceFilename ? (
          <div className="appr-dropzone-file">
            <span className="appr-dropzone-file-icon" aria-hidden="true">
              <Icon name="report" />
            </span>
            <div className="appr-dropzone-file-info">
              <strong className="appr-dropzone-filename" dir="auto" title={sourceFilename}>
                {sourceFilename}
              </strong>
              <span className="appr-dropzone-meta">
                {uploading
                  ? 'جارٍ رفع وفحص الورقة...'
                  : `${formatNumber(pageCount)} ${pageCount === 1 ? 'صفحة' : 'صفحات'}`}
              </span>
            </div>
            <button
              type="button"
              className="appr-soft-btn"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              استبدال
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="appr-dropzone-trigger"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="appr-dropzone-icon" aria-hidden="true">
              <Icon name="folder" />
            </span>
            <strong>{uploading ? 'جارٍ رفع وفحص الورقة...' : 'رفع ورقة PDF أو صورة من جهازك'}</strong>
            <span>اسحب الملف هنا أو اضغط للاختيار (PDF, PNG, JPG حتى ٢٠ ميجابايت)</span>
          </button>
        )}
      </div>

      {/* Clean Soft Bento Toggle Switch (Zero QR mention) */}
      <div className="appr-toggle-card">
        <div className="appr-toggle-text">
          <strong id="append-sig-page-label">إضافة صفحة توقيعات مستقلة</strong>
          <span>إرفاق صفحة رسمية بشعار الجمعية في نهاية الملف عند الحاجة</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={appendSignaturePage}
          aria-labelledby="append-sig-page-label"
          className={`appr-switch${appendSignaturePage ? ' is-on' : ''}`}
          onClick={() => setAppendSignaturePage((v) => !v)}
        >
          <span className="appr-switch-thumb" />
        </button>
      </div>
    </>
  )

  const templatesBlock = templates.length > 0 && (
    <div className="appr-templates-inline">
      <span className="appr-templates-label">تطبيق قالب أماكن التوقيع المحفوظ:</span>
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
    </div>
  )

  const signersListBlock = slots.length > 0 ? (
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
  ) : (
    <p className="appr-helper-text">
      اضغط «إضافة موقّع» لإضافة الموقّعين بالتسلسل ثم حدّد موقع وحجم مربع توقيع كل شخص على الورقة.
    </p>
  )

  const quickSignerChipsBlock = slots.length > 0 && (
    <div className="appr-quick-signer-chips" role="group" aria-label="اختر الموقّع لتحديد موقعه على الورقة">
      {slots.map((slot, idx) => {
        const isSelected = selectedSlotKey === slot.key
        return (
          <button
            key={slot.key}
            type="button"
            className={`appr-quick-signer-chip${isSelected ? ' is-active' : ''}`}
            onClick={() => {
              setSelectedSlotKey(slot.key)
              setCurrentPage(slot.coordPage)
            }}
          >
            <span>
              {formatNumber(idx + 1)}. {signerNameById.get(slot.signerUserId) ?? 'موقّع'}
            </span>
          </button>
        )
      })}
    </div>
  )

  const documentPreviewBlock = hasPreviewDocument ? (
    <DocumentSignatureCanvas
      sourceData={sourceBytes}
      sourceUrl={previewUrl}
      sourceMediaType={sourceMediaType}
      pageCount={pageCount}
      currentPage={currentPage}
      onPageChange={setCurrentPage}
      onDetectedPageCount={handleDetectedPages}
      boxes={canvasBoxes}
      editable
      selectedBoxKey={selectedSlotKey}
      onSelectBox={setSelectedSlotKey}
      onMoveBox={handleMoveBox}
      onResizeBox={handleResizeBox}
    />
  ) : (
    <div className="appr-canvas-placeholder">
      <Icon name="report" />
      <strong>معاينة الورقة الأصلية</strong>
      <p>ارفع الورقة (PDF أو صورة) لعرضها بدقة عالية هنا وتحديد مواقع وأحجام التوقيعات مباشرة عليها.</p>
    </div>
  )

  const saveTemplateRow = slots.length > 0 && (
    <div className="appr-save-template-row">
      <input
        type="text"
        maxLength={180}
        placeholder="حفظ المواقع الحالية كقالب متكرر..."
        value={templateName}
        onChange={(e) => setTemplateName(e.target.value)}
      />
      <button
        type="button"
        className="appr-soft-btn"
        disabled={savingTemplate || !templateName.trim()}
        onClick={() => void handleSaveTemplate()}
      >
        حفظ قالب
      </button>
    </div>
  )

  // =========================================================================
  // MOBILE VIEW (< 768px): 3-Step Soft Bento Bottom Sheet Wizard (Reference Images 1-3)
  // =========================================================================
  if (isMobile) {
    return (
      <div className="appr-wizard-backdrop" role="dialog" aria-modal="true" aria-label={isEditMode ? 'تعديل طلب اعتماد' : 'طلب اعتماد جديد'}>
        <form className="appr-wizard-sheet" onSubmit={handleSubmit}>
          <div className="appr-wizard-handle" aria-hidden="true" />

          {/* Sheet Header: Title + Subtitle Right, Close (×) Left */}
          <header className="appr-wizard-head">
            <div className="appr-wizard-head-titles">
              <h1 className="appr-wizard-title">
                {isEditMode ? 'تعديل طلب الاعتماد' : '+ طلب اعتماد جديد'}
              </h1>
              <p className="appr-wizard-sub">
                الخطوة {formatNumber(wizardStep)} من {formatNumber(3)} — توقيع على الورقة الأصلية
              </p>
            </div>
            <Link
              className="appr-wizard-close"
              to={backHref}
              aria-label="إغلاق"
            >
              <Icon name="close" />
            </Link>
          </header>

          {/* 3-Step Horizontal Stepper Tabs */}
          <div className="appr-wizard-tabs" role="tablist" aria-label="خطوات إنشاء طلب الاعتماد">
            {([
              { step: 1 as WizardStep, label: '١. الملف' },
              { step: 2 as WizardStep, label: '٢. الموقّعون' },
              { step: 3 as WizardStep, label: '٣. المواقع' },
            ]).map((tab) => (
              <button
                key={tab.step}
                type="button"
                role="tab"
                aria-selected={wizardStep === tab.step}
                className={`appr-wizard-tab${wizardStep === tab.step ? ' is-active' : ''}`}
                onClick={() => {
                  setError('')
                  setWizardStep(tab.step)
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {existing?.returnReason && (
            <div className="appr-alert-banner appr-alert-banner--returned" role="status">
              <strong>سبب الإعادة للتعديل:</strong>
              <p>{existing.returnReason}</p>
            </div>
          )}

          {error && (
            <div className="appr-alert-banner appr-alert-banner--error" role="alert">
              <span>{error}</span>
            </div>
          )}

          {/* Step Body */}
          <div className="appr-wizard-body">
            {wizardStep === 1 && (
              <div className="appr-wizard-step-stack">
                {fileMetadataFields}
              </div>
            )}

            {wizardStep === 2 && (
              <div className="appr-wizard-step-stack">
                {templatesBlock}
                <div className="appr-section-subhead">
                  <span className="appr-wizard-step-hint">أضف الموقّعين بالترتيب التسلسلي:</span>
                  <button
                    type="button"
                    className="appr-soft-btn appr-soft-btn--emerald"
                    onClick={handleAddSigner}
                    disabled={signers.length === 0}
                  >
                    <Icon name="plus" />
                    <span>إضافة موقّع</span>
                  </button>
                </div>
                {signersListBlock}
                {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
              </div>
            )}

            {wizardStep === 3 && (
              <div className="appr-wizard-step-stack">
                <p className="appr-wizard-step-hint">
                  اختر الموقّع ثم اضغط على الورقة لوضع مربع توقيعه أو اسحب الزاوية لتغيير الحجم:
                </p>
                {quickSignerChipsBlock}
                {documentPreviewBlock}
                {saveTemplateRow}
                {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
              </div>
            )}
          </div>

          {/* Wizard Bottom Navigation Footer */}
          <div className="appr-wizard-footer">
            {wizardStep > 1 && (
              <button
                type="button"
                className="appr-wizard-prev-btn"
                onClick={() => {
                  setError('')
                  setWizardStep((s) => (s === 3 ? 2 : 1))
                }}
              >
                السابق
              </button>
            )}

            {wizardStep === 1 && (
              <button
                type="button"
                className="appr-primary-pill appr-wizard-next-btn"
                disabled={uploading}
                onClick={handleWizardGoNext}
              >
                <span>التالي: اختيار الموقّعين ←</span>
              </button>
            )}

            {wizardStep === 2 && (
              <button
                type="button"
                className="appr-primary-pill appr-wizard-next-btn"
                onClick={handleWizardGoNext}
              >
                <span>التالي: تحديد المواقع ←</span>
              </button>
            )}

            {wizardStep === 3 && (
              <button
                type="submit"
                className="appr-primary-pill appr-wizard-next-btn"
                disabled={submitting || uploading}
              >
                <Icon name="check" />
                <span>
                  {submitting
                    ? 'جارٍ الإرسال...'
                    : isEditMode
                      ? 'حفظ وإعادة الإرسال للتوقيع'
                      : 'إرسال الطلب للتوقيع التسلسلي'}
                </span>
              </button>
            )}
          </div>
        </form>
      </div>
    )
  }

  // =========================================================================
  // DESKTOP VIEW (>= 768px): Comfortable 2-Column Layout with ZERO Clipping
  // =========================================================================
  return (
    <div className="bento-page appr-page appr-page--wide">
      <header className="appr-page-header">
        <h1 className="appr-page-title">
          {isEditMode ? 'تعديل وإعادة إرسال طلب الاعتماد' : 'طلب اعتماد جديد'}
        </h1>

        <div className="appr-page-header-actions">
          <Link className="appr-back-pill" to={backHref}>
            <Icon name="chevronRight" />
            <span>رجوع</span>
          </Link>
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

      <form className="appr-editor-form" onSubmit={handleSubmit}>
        <div className="appr-editor-layout">
          {/* Column 1 (Right in RTL): Request Metadata + Original Document Dropzone + Toggle Switch */}
          <section className="bento-card appr-form-card appr-editor-meta-card">
            <div className="appr-card-heading-row">
              <span className="appr-step-pill-num">١</span>
              <h2>بيانات الطلب والورقة الأصلية</h2>
            </div>

            {fileMetadataFields}
            {templatesBlock}
          </section>

          {/* Column 2 (Left in RTL): Signers Directly Coupled Above Interactive HiDPI Preview */}
          <section className="bento-card appr-canvas-card appr-editor-placement-card">
            <div className="appr-section-subhead appr-signers-card-head">
              <div className="appr-card-heading-row">
                <span className="appr-step-pill-num">٢</span>
                <h2>الموقّعون ومعاينة الورقة</h2>
              </div>
              <button
                type="button"
                className="appr-soft-btn appr-soft-btn--emerald appr-add-signer-btn"
                onClick={handleAddSigner}
                disabled={signers.length === 0}
              >
                <Icon name="plus" />
                <span>إضافة موقّع</span>
              </button>
            </div>

            {quickSignerChipsBlock}
            {signersListBlock}
            {documentPreviewBlock}
            {saveTemplateRow}
            {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
          </section>
        </div>

        {/* Bottom Submit Footer Strictly Below Document Preview */}
        <div className="bento-card appr-editor-submit-footer">
          <button
            type="submit"
            className="appr-primary-pill appr-submit-btn"
            disabled={submitting || uploading}
          >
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
      </form>
    </div>
  )
}
