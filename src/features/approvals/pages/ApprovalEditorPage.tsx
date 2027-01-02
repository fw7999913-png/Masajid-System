// Create / Edit / Resubmit Approval Request page (Green Soft Bento PWA — Zero Emojis):
// - 2-Button Routing Mode Choice right at start: «الجميع معًا (متوازي)» [DEFAULT] vs «بالترتيب (تسلسلي)»
// - Multi-Select Signers Modal with Search, Checkmarks, and Auto-Filled Saved Job Titles (zero random adds!)
// - Saved Committees («اللجان المحفوظة») — save and recall a signer group in one click
// - Full-Screen Signature Placement Overlay with generous bottom space, separated scroll/pinch vs tap-to-place,
//   automatic advance to next unplaced signer, fine nudge/resize buttons, and direct submit button!
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type {
  ApprovalCommitteeRecord,
  ApprovalRequestDetail,
  ApprovalRoutingMode,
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
  archiveApprovalCommittee,
  createApprovalCommittee,
  createApprovalRequest,
  createApprovalTemplate,
  getApprovalDetail,
  listApprovalCommittees,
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
  placed: boolean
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

function clampPct(val: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, val)) * 100) / 100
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
  const [routingMode, setRoutingMode] = useState<ApprovalRoutingMode>('parallel')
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
  const [committees, setCommittees] = useState<ApprovalCommitteeRecord[]>([])
  const [slots, setSlots] = useState<DraftSlot[]>([])
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null)

  // Multi-Select Signers Modal state
  const [signerPickerOpen, setSignerPickerOpen] = useState(false)
  const [signerSearch, setSignerSearch] = useState('')
  const [pickerCheckedIds, setPickerCheckedIds] = useState<string[]>([])

  // Save Committee state
  const [saveCommitteeOpen, setSaveCommitteeOpen] = useState(false)
  const [committeeName, setCommitteeName] = useState('')
  const [savingCommittee, setSavingCommittee] = useState(false)

  // Full-Screen Placement Overlay state
  const [fullscreenPlacerOpen, setFullscreenPlacerOpen] = useState(false)
  const [zoomScale, setZoomScale] = useState(1)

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
      listApprovalCommittees(connected, moduleKey, controller.signal).catch(() => []),
    ])
      .then(([signerRows, tplRows, commRows]) => {
        if (!controller.signal.aborted) {
          setSigners(Array.isArray(signerRows) ? signerRows : [])
          setTemplates(Array.isArray(tplRows) ? tplRows : [])
          setCommittees(Array.isArray(commRows) ? commRows : [])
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
        setRoutingMode(detail.routingMode === 'sequential' ? 'sequential' : 'parallel')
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
          placed: true,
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

  const signerById = useMemo(() => {
    const map = new Map<string, ApprovalSignerCandidate>()
    for (const s of signers) map.set(s.id, s)
    return map
  }, [signers])

  const filteredPickerSigners = useMemo(() => {
    const q = signerSearch.trim().toLowerCase()
    if (!q) return signers
    return signers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.jobTitle?.toLowerCase().includes(q) ?? false),
    )
  }, [signers, signerSearch])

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

  // Open Multi-Select Signers Modal (replaces old random single-add!)
  function openSignerPicker() {
    setSignerSearch('')
    setPickerCheckedIds(slots.map((s) => s.signerUserId))
    setSignerPickerOpen(true)
  }

  function togglePickerSigner(id: string) {
    setPickerCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  function confirmSignerPicker() {
    const existingByUser = new Map<string, DraftSlot>()
    for (const s of slots) existingByUser.set(s.signerUserId, s)

    const nextSlots: DraftSlot[] = pickerCheckedIds.map((uid, idx) => {
      const kept = existingByUser.get(uid)
      if (kept) return kept
      const candidate = signerById.get(uid)
      const xPos = Math.max(4, Math.min(72, 68 - (idx % 3) * 30))
      const yPos = Math.max(10, Math.min(82, 74 - Math.floor(idx / 3) * 15))
      return {
        key: `slot-${Date.now()}-${idx}-${uid.slice(0, 6)}`,
        signerUserId: uid,
        signerRoleLabel: candidate?.jobTitle ?? '',
        coordPage: currentPage,
        coordXPct: xPos,
        coordYPct: yPos,
        boxWPct: 24,
        boxHPct: 11,
        placed: false,
      }
    })

    setSlots(nextSlots)
    const firstUnplaced = nextSlots.find((s) => !s.placed) ?? nextSlots[0] ?? null
    setSelectedSlotKey(firstUnplaced?.key ?? null)
    setSignerPickerOpen(false)
    setError('')
  }

  function handleApplyCommittee(committee: ApprovalCommitteeRecord) {
    const validMembers = committee.members.filter((m) => signerById.has(m.signerUserId))
    if (validMembers.length === 0) return
    const nextSlots: DraftSlot[] = validMembers.map((m, idx) => {
      const candidate = signerById.get(m.signerUserId)
      const xPos = Math.max(4, Math.min(72, 68 - (idx % 3) * 30))
      const yPos = Math.max(10, Math.min(82, 74 - Math.floor(idx / 3) * 15))
      return {
        key: `comm-${committee.id}-${idx}-${Date.now()}`,
        signerUserId: m.signerUserId,
        signerRoleLabel: m.signerRoleLabel || candidate?.jobTitle || '',
        coordPage: currentPage,
        coordXPct: xPos,
        coordYPct: yPos,
        boxWPct: 24,
        boxHPct: 11,
        placed: false,
      }
    })
    setSlots(nextSlots)
    setRoutingMode(committee.routingMode)
    setSelectedSlotKey(nextSlots[0]?.key ?? null)
    setTemplateNotice(`تم استدعاء لجنة «${committee.name}» (${formatNumber(nextSlots.length)} موقّعين).`)
  }

  async function handleSaveCommittee() {
    if (!committeeName.trim() || slots.length === 0) return
    setSavingCommittee(true)
    setError('')
    try {
      const created = await createApprovalCommittee(connected, {
        moduleKey,
        name: committeeName.trim(),
        routingMode,
        members: slots.map((s) => ({
          signerUserId: s.signerUserId,
          signerRoleLabel: s.signerRoleLabel.trim(),
        })),
      })
      setCommittees((prev) => [created, ...prev])
      setCommitteeName('')
      setSaveCommitteeOpen(false)
      setTemplateNotice(`تم حفظ لجنة «${created.name}» بنجاح لاستدعائها بضغطة واحدة.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSavingCommittee(false)
    }
  }

  async function handleDeleteCommittee(id: string) {
    try {
      await archiveApprovalCommittee(connected, id)
      setCommittees((prev) => prev.filter((c) => c.id !== id))
    } catch (err) {
      setError(errorMessage(err))
    }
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

  // Tap-to-Place & Auto-Advance to Next Unplaced Signer
  function handleTapPlace(centerXPct: number, centerYPct: number, page: number) {
    const targetKey = selectedSlotKey ?? slots.find((s) => !s.placed)?.key ?? slots[0]?.key ?? null
    if (!targetKey) return

    let nextAutoKey: string | null = targetKey
    setSlots((prev) => {
      const updated = prev.map((s) => {
        if (s.key !== targetKey) return s
        const nextX = clampPct(centerXPct - s.boxWPct / 2, 0, 100 - s.boxWPct)
        const nextY = clampPct(centerYPct - s.boxHPct / 2, 0, 100 - s.boxHPct)
        return { ...s, coordXPct: nextX, coordYPct: nextY, coordPage: page, placed: true }
      })
      const currentIdx = updated.findIndex((s) => s.key === targetKey)
      // Find next unplaced signer after current, wrapping around
      const afterUnplaced = updated.slice(currentIdx + 1).find((s) => !s.placed)
      const beforeUnplaced = updated.slice(0, currentIdx).find((s) => !s.placed)
      nextAutoKey = afterUnplaced?.key ?? beforeUnplaced?.key ?? targetKey
      return updated
    })
    setSelectedSlotKey(nextAutoKey)
  }

  function handleMoveBox(key: string, nextXPct: number, nextYPct: number, nextPage: number) {
    setSlots((prev) =>
      prev.map((s) =>
        s.key === key
          ? { ...s, coordXPct: nextXPct, coordYPct: nextYPct, coordPage: nextPage, placed: true }
          : s,
      ),
    )
  }

  function handleResizeBox(key: string, nextWPct: number, nextHPct: number) {
    setSlots((prev) =>
      prev.map((s) => (s.key === key ? { ...s, boxWPct: nextWPct, boxHPct: nextHPct } : s)),
    )
  }

  function handleNudgeSelected(dxPct: number, dyPct: number) {
    if (!selectedSlotKey) return
    setSlots((prev) =>
      prev.map((s) => {
        if (s.key !== selectedSlotKey) return s
        return {
          ...s,
          placed: true,
          coordPage: currentPage,
          coordXPct: clampPct(s.coordXPct + dxPct, 0, 100 - s.boxWPct),
          coordYPct: clampPct(s.coordYPct + dyPct, 0, 100 - s.boxHPct),
        }
      }),
    )
  }

  function handleScaleSelected(delta: number) {
    if (!selectedSlotKey) return
    setSlots((prev) =>
      prev.map((s) => {
        if (s.key !== selectedSlotKey) return s
        const nextW = clampPct(s.boxWPct + delta * 2.5, 10, Math.min(60, 100 - s.coordXPct))
        const nextH = clampPct(s.boxHPct + delta * 1.2, 5, Math.min(35, 100 - s.coordYPct))
        return { ...s, boxWPct: nextW, boxHPct: nextH }
      }),
    )
  }

  function handleApplyTemplate(template: ApprovalTemplateRecord) {
    const fallbackSigner = signers[0]?.id ?? ''
    const applied: DraftSlot[] = (Array.isArray(template.slots) ? template.slots : []).map((sl, idx) => ({
      key: `tpl-${template.id}-${idx}-${Date.now()}`,
      signerUserId: sl.signerUserId && signerById.has(sl.signerUserId) ? sl.signerUserId : fallbackSigner,
      signerRoleLabel: sl.signerRoleLabel,
      coordPage: Math.min(pageCount, Math.max(1, sl.coordPage)),
      coordXPct: sl.coordXPct,
      coordYPct: sl.coordYPct,
      boxWPct: sl.boxWPct,
      boxHPct: sl.boxHPct,
      placed: true,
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

  const hasPreviewDocument = Boolean(sourceBytes || previewUrl)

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
        setError('اختر موقّعًا واحدًا على الأقل قبل تحديد المواقع.')
        return
      }
      const firstTarget = slots.find((s) => !s.placed) ?? slots[0]!
      setSelectedSlotKey(firstTarget.key)
      setCurrentPage(firstTarget.coordPage)
      setWizardStep(3)
      setFullscreenPlacerOpen(true)
    }
  }

  async function submitRequest() {
    setError('')
    if (!title.trim()) {
      setError('أدخل عنوان طلب الاعتماد.')
      if (isMobile) {
        setFullscreenPlacerOpen(false)
        setWizardStep(1)
      }
      return
    }
    if (!isEditMode && !sourceStorageKey) {
      setError('ارفع الورقة الأصلية (PDF أو صورة PNG/JPG) أولًا.')
      if (isMobile) {
        setFullscreenPlacerOpen(false)
        setWizardStep(1)
      }
      return
    }
    if (slots.length === 0 || slots.some((s) => !s.signerUserId)) {
      setError('اختر موقّعًا واحدًا على الأقل قبل إرسال الطلب.')
      if (isMobile) {
        setFullscreenPlacerOpen(false)
        setWizardStep(2)
      }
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
          routingMode,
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
          routingMode,
        })
        navigate(`/approvals/${encodeURIComponent(resubmitted.id)}`)
      } else {
        const created = await createApprovalRequest({
          moduleKey,
          projectId: moduleKey === 'projects' && projectId ? projectId : null,
          title: title.trim(),
          description: description.trim(),
          routingMode,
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

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault()
    void submitRequest()
  }

  const canvasBoxes: SignatureBoxOverlay[] = useMemo(
    () =>
      slots.map((s, idx) => ({
        key: s.key,
        stepOrder: idx + 1,
        signerName: signerById.get(s.signerUserId)?.name ?? 'موقّع',
        signerRoleLabel: s.signerRoleLabel,
        coordPage: s.coordPage,
        coordXPct: s.coordXPct,
        coordYPct: s.coordYPct,
        boxWPct: s.boxWPct,
        boxHPct: s.boxHPct,
        placed: s.placed,
      })),
    [slots, signerById],
  )

  const selectedSlot = useMemo(
    () => slots.find((s) => s.key === selectedSlotKey) ?? slots[0] ?? null,
    [slots, selectedSlotKey],
  )
  const placedCount = useMemo(() => slots.filter((s) => s.placed).length, [slots])
  const allPlaced = slots.length > 0 && placedCount === slots.length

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

  // 2-Button Routing Mode Selector (Parallel [default] vs Sequential)
  const routingModeSelector = (
    <div className="appr-routing-choice-wrap">
      <span className="appr-field-label-inline">طريقة توقيع الموقّعين</span>
      <div className="appr-routing-choice-grid" role="radiogroup" aria-label="طريقة توقيع الموقّعين">
        <button
          type="button"
          role="radio"
          aria-checked={routingMode === 'parallel'}
          className={`appr-routing-btn${routingMode === 'parallel' ? ' is-active' : ''}`}
          onClick={() => setRoutingMode('parallel')}
        >
          <div className="appr-routing-btn-head">
            <Icon name="people" />
            <strong>الجميع معًا (متوازي)</strong>
          </div>
          <span>الأسرع — يوقّع الجميع في أي وقت دون انتظار</span>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={routingMode === 'sequential'}
          className={`appr-routing-btn${routingMode === 'sequential' ? ' is-active' : ''}`}
          onClick={() => setRoutingMode('sequential')}
        >
          <div className="appr-routing-btn-head">
            <Icon name="layers" />
            <strong>بالترتيب (تسلسلي)</strong>
          </div>
          <span>ينتقل الطلب خطوة بخطوة حسب الترتيب</span>
        </button>
      </div>
    </div>
  )

  const fileMetadataFields = (
    <>
      {routingModeSelector}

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

      {/* Clean Toggle Switch */}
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

  // Saved Committees Block (1-tap recall + save group as committee)
  const committeesBlock = (
    <div className="appr-committees-box">
      <div className="appr-committees-head">
        <span className="appr-templates-label">اللجان المحفوظة (استدعاء بضغطة واحدة):</span>
        {slots.length > 0 && !saveCommitteeOpen && (
          <button
            type="button"
            className="appr-link-inline-btn"
            onClick={() => setSaveCommitteeOpen(true)}
          >
            <Icon name="plus" />
            <span>حفظ المجموعة كلجنة</span>
          </button>
        )}
      </div>

      {saveCommitteeOpen && (
        <div className="appr-save-template-row">
          <input
            type="text"
            maxLength={180}
            placeholder="اسم اللجنة (مثال: لجنة اعتماد المستخلصات)"
            value={committeeName}
            onChange={(e) => setCommitteeName(e.target.value)}
          />
          <button
            type="button"
            className="appr-primary-pill"
            disabled={savingCommittee || !committeeName.trim()}
            onClick={() => void handleSaveCommittee()}
          >
            <span>{savingCommittee ? 'جارٍ الحفظ...' : 'حفظ اللجنة'}</span>
          </button>
          <button
            type="button"
            className="appr-soft-btn"
            onClick={() => {
              setSaveCommitteeOpen(false)
              setCommitteeName('')
            }}
          >
            إلغاء
          </button>
        </div>
      )}

      {committees.length > 0 ? (
        <div className="appr-templates-chips">
          {committees.map((comm) => (
            <div key={comm.id} className="appr-committee-chip-wrap">
              <button
                type="button"
                className="appr-template-chip"
                onClick={() => handleApplyCommittee(comm)}
              >
                <Icon name="people" />
                <span>
                  {comm.name} ({formatNumber(comm.members.length)})
                </span>
              </button>
              {(user.isAdmin || comm.createdBy === user.id) && (
                <button
                  type="button"
                  className="appr-committee-del-btn"
                  aria-label={`حذف لجنة ${comm.name}`}
                  onClick={() => void handleDeleteCommittee(comm.id)}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="appr-committees-empty">
          لا توجد لجان محفوظة بعد — اختر الموقّعين ثم اضغط «حفظ المجموعة كلجنة» لإعادة استخدامهم لاحقًا.
        </p>
      )}
    </div>
  )

  const templatesBlock = templates.length > 0 && (
    <div className="appr-templates-inline">
      <span className="appr-templates-label">قوالب مواقع التوقيع المحفوظة:</span>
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
        const signerInfo = signerById.get(slot.signerUserId)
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
              <span className={`appr-signer-order${slot.placed ? ' is-placed' : ''}`}>
                {slot.placed ? <Icon name="check" /> : formatNumber(idx + 1)}
              </span>
              <div className="appr-signer-identity-block">
                <strong>{signerInfo?.name ?? 'موظف الجمعية'}</strong>
                <span className="appr-signer-placed-tag">
                  {slot.placed ? `محدّد على ص ${formatNumber(slot.coordPage)}` : 'بانتظار تحديد موقعه على الورقة'}
                </span>
              </div>
              <div className="appr-signer-row-btns">
                {routingMode === 'sequential' && (
                  <>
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
                      <Icon name="arrowUp" />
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
                      <Icon name="arrowDown" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="bento-icon-action-btn bento-icon-action-btn--danger"
                  aria-label="إزالة الموقّع"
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
                placeholder="الصفة الوظيفية (تُسحب تلقائيًا ويمكن تعديلها)"
                value={slot.signerRoleLabel}
                onChange={(e) =>
                  setSlots((prev) =>
                    prev.map((s) => (s.key === slot.key ? { ...s, signerRoleLabel: e.target.value } : s)),
                  )
                }
              />
            </div>
          </div>
        )
      })}
    </div>
  ) : (
    <div className="appr-empty-signers-cta">
      <p className="appr-helper-text">
        اضغط «اختيار الموقّعين» لتحديد جميع الموقّعين دفعة واحدة من قائمة البحث، أو استدعِ لجنة محفوظة.
      </p>
      <button
        type="button"
        className="appr-primary-pill"
        onClick={openSignerPicker}
        disabled={signers.length === 0}
      >
        <Icon name="people" />
        <span>اختيار الموقّعين</span>
      </button>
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
  // MULTI-SELECT SIGNERS MODAL (Search + Checkboxes + Saved Job Titles)
  // =========================================================================
  const signerPickerModal = signerPickerOpen && (
    <div
      className="quick-action-sheet-backdrop no-print appr-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="اختيار الموقّعين"
      onClick={() => setSignerPickerOpen(false)}
    >
      <div className="quick-action-sheet appr-picker-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="quick-action-sheet-handle" aria-hidden="true" />
        <div className="quick-action-sheet-head">
          <h2>اختيار الموقّعين ({formatNumber(pickerCheckedIds.length)})</h2>
          <button
            type="button"
            className="quick-action-sheet-close"
            aria-label="إغلاق"
            onClick={() => setSignerPickerOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="appr-picker-search">
          <div className="portal-search-box">
            <Icon name="search" />
            <input
              type="search"
              autoFocus
              aria-label="بحث عن موظف بالاسم أو الصفة"
              placeholder="ابحث بالاسم أو الصفة الوظيفية..."
              value={signerSearch}
              onChange={(e) => setSignerSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="appr-picker-list" role="listbox" aria-multiselectable="true">
          {filteredPickerSigners.length === 0 ? (
            <p className="appr-helper-text">لا يوجد موظف مطابق للبحث.</p>
          ) : (
            filteredPickerSigners.map((cand) => {
              const checked = pickerCheckedIds.includes(cand.id)
              return (
                <button
                  key={cand.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  className={`appr-picker-row${checked ? ' is-checked' : ''}`}
                  onClick={() => togglePickerSigner(cand.id)}
                >
                  <span className={`appr-picker-checkbox${checked ? ' is-checked' : ''}`} aria-hidden="true">
                    {checked && <Icon name="check" />}
                  </span>
                  <div className="appr-picker-row-info">
                    <strong>{cand.name}</strong>
                    {cand.jobTitle && <span>{cand.jobTitle}</span>}
                  </div>
                </button>
              )
            })
          )}
        </div>

        <div className="appr-picker-footer">
          <button
            type="button"
            className="appr-soft-btn"
            onClick={() => setSignerPickerOpen(false)}
          >
            إلغاء
          </button>
          <button
            type="button"
            className="appr-primary-pill"
            onClick={confirmSignerPicker}
          >
            <Icon name="check" />
            <span>تأكيد الاختيار ({formatNumber(pickerCheckedIds.length)})</span>
          </button>
        </div>
      </div>
    </div>
  )

  // =========================================================================
  // FULL-SCREEN SIGNATURE PLACEMENT OVERLAY (Scroll-Safe Tap-to-Place + Auto-Advance)
  // =========================================================================
  const activeSignerName = selectedSlot
    ? signerById.get(selectedSlot.signerUserId)?.name ?? 'موقّع'
    : ''

  const fullscreenPlacerOverlay = fullscreenPlacerOpen && hasPreviewDocument && (
    <div
      className="appr-fullscreen-placer no-print"
      role="dialog"
      aria-modal="true"
      aria-label="تحديد مواقع التواقيع على الورقة بملء الشاشة"
    >
      {/* Top Sticky Bar: Active Signer Prompt + Signer Progress Chips + Zoom & Page Controls */}
      <header className="appr-fp-topbar">
        <div className="appr-fp-topbar-row">
          <button
            type="button"
            className="appr-back-pill"
            onClick={() => {
              setFullscreenPlacerOpen(false)
              if (isMobile) setWizardStep(2)
            }}
          >
            <Icon name="chevronRight" />
            <span>رجوع</span>
          </button>

          <div className="appr-fp-active-banner" role="status">
            {allPlaced ? (
              <>
                <Icon name="check" />
                <span>تم تحديد جميع المواقع — اضغط لتعديل أي موقع أو أرسل الطلب</span>
              </>
            ) : (
              <>
                <Icon name="pen" />
                <span>
                  اضغط على الورقة لوضع توقيع: <strong>{activeSignerName}</strong>
                </span>
              </>
            )}
          </div>

          <div className="appr-fp-zoom-group">
            <button
              type="button"
              className="appr-fp-icon-btn"
              aria-label="تصغير الورقة"
              disabled={zoomScale <= 1}
              onClick={() => setZoomScale((z) => Math.max(1, Math.round((z - 0.25) * 100) / 100))}
            >
              <Icon name="zoomOut" />
            </button>
            <span className="appr-fp-zoom-val" dir="ltr">
              {Math.round(zoomScale * 100)}%
            </span>
            <button
              type="button"
              className="appr-fp-icon-btn"
              aria-label="تكبير الورقة"
              disabled={zoomScale >= 2}
              onClick={() => setZoomScale((z) => Math.min(2, Math.round((z + 0.25) * 100) / 100))}
            >
              <Icon name="zoomIn" />
            </button>
          </div>
        </div>

        {/* Signer Chips Bar */}
        <div className="appr-fp-signers-bar" role="group" aria-label="اختر الموقّع">
          {slots.map((slot, idx) => {
            const isSelected = selectedSlotKey === slot.key
            const name = signerById.get(slot.signerUserId)?.name ?? 'موقّع'
            return (
              <button
                key={slot.key}
                type="button"
                className={`appr-fp-signer-chip${isSelected ? ' is-active' : ''}${slot.placed ? ' is-placed' : ''}`}
                onClick={() => {
                  setSelectedSlotKey(slot.key)
                  if (slot.placed) setCurrentPage(slot.coordPage)
                }}
              >
                <span className="appr-fp-signer-dot">
                  {slot.placed ? <Icon name="check" /> : formatNumber(idx + 1)}
                </span>
                <span>{name}</span>
              </button>
            )
          })}
        </div>

        {pageCount > 1 && (
          <div className="appr-fp-pager-bar">
            <button
              type="button"
              className="appr-pager-btn"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              <Icon name="chevronRight" />
              <span>السابقة</span>
            </button>
            <span>
              صفحة <strong>{formatNumber(currentPage)}</strong> من <strong>{formatNumber(pageCount)}</strong>
            </span>
            <button
              type="button"
              className="appr-pager-btn"
              disabled={currentPage >= pageCount}
              onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
            >
              <span>التالية</span>
              <Icon name="chevronLeft" />
            </button>
          </div>
        )}
      </header>

      {/* Free-Scrolling Document Viewport with Generous 200px Bottom Space */}
      <div className="appr-fp-scroll-viewport">
        {error && (
          <div className="appr-alert-banner appr-alert-banner--error" role="alert">
            <span>{error}</span>
          </div>
        )}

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
          placementMode="tap"
          zoomScale={zoomScale}
          hidePager
          hideTip
          selectedBoxKey={selectedSlotKey}
          onSelectBox={setSelectedSlotKey}
          onTapPlace={handleTapPlace}
        />

        {/* Guaranteed generous bottom space so the very last line of the page scrolls comfortably */}
        <div className="appr-fp-bottom-spacer" aria-hidden="true" />
      </div>

      {/* Compact Sticky Bottom Control Bar: Fine Nudge + Resize + Direct Submit */}
      <footer className="appr-fp-bottombar">
        {selectedSlot && selectedSlot.placed && (
          <div className="appr-fp-nudge-bar" aria-label="الضبط الدقيق لموقع وحجم التوقيع">
            <div className="appr-fp-nudge-group">
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تحريك لأعلى"
                onClick={() => handleNudgeSelected(0, -1.5)}
              >
                <Icon name="arrowUp" />
              </button>
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تحريك لأسفل"
                onClick={() => handleNudgeSelected(0, 1.5)}
              >
                <Icon name="arrowDown" />
              </button>
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تحريك لليمين"
                onClick={() => handleNudgeSelected(1.5, 0)}
              >
                <Icon name="arrowRight" />
              </button>
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تحريك لليسار"
                onClick={() => handleNudgeSelected(-1.5, 0)}
              >
                <Icon name="arrowLeft" />
              </button>
            </div>

            <div className="appr-fp-nudge-group">
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تصغير مربع التوقيع"
                onClick={() => handleScaleSelected(-1)}
              >
                <Icon name="zoomOut" />
              </button>
              <button
                type="button"
                className="appr-fp-mini-btn"
                aria-label="تكبير مربع التوقيع"
                onClick={() => handleScaleSelected(1)}
              >
                <Icon name="zoomIn" />
              </button>
            </div>
          </div>
        )}

        <div className="appr-fp-submit-row">
          <span className="appr-fp-placed-counter">
            المحدّد: <strong>{formatNumber(placedCount)}</strong> / {formatNumber(slots.length)}
          </span>
          <button
            type="button"
            className="appr-primary-pill appr-fp-submit-btn"
            disabled={submitting || uploading}
            onClick={() => void submitRequest()}
          >
            <Icon name="send" />
            <span>
              {submitting
                ? 'جارٍ الإرسال...'
                : isEditMode
                  ? 'حفظ وإعادة الإرسال'
                  : 'إرسال الطلب للاعتماد'}
            </span>
          </button>
        </div>
      </footer>
    </div>
  )

  // =========================================================================
  // MOBILE VIEW (< 768px): Fast 3-Step Flow -> Step 3 Opens Full-Screen Placer
  // =========================================================================
  if (isMobile) {
    return (
      <>
        <div
          className="appr-wizard-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isEditMode ? 'تعديل طلب اعتماد' : 'طلب اعتماد جديد'}
        >
          <form className="appr-wizard-sheet" onSubmit={handleFormSubmit}>
            <div className="appr-wizard-handle" aria-hidden="true" />

            <header className="appr-wizard-head">
              <div className="appr-wizard-head-titles">
                <h1 className="appr-wizard-title">
                  {isEditMode ? 'تعديل طلب الاعتماد' : 'طلب اعتماد جديد'}
                </h1>
                <p className="appr-wizard-sub">
                  الخطوة {formatNumber(wizardStep)} من {formatNumber(3)} — توقيع مباشر على الورقة
                </p>
              </div>
              <Link className="appr-wizard-close" to={backHref} aria-label="إغلاق">
                <Icon name="close" />
              </Link>
            </header>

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
                    if (tab.step === 3) {
                      if (!hasPreviewDocument || slots.length === 0) {
                        setError('ارفع الورقة واختر الموقّعين أولًا.')
                        return
                      }
                      setWizardStep(3)
                      setFullscreenPlacerOpen(true)
                      return
                    }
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

            <div className="appr-wizard-body">
              {wizardStep === 1 && <div className="appr-wizard-step-stack">{fileMetadataFields}</div>}

              {wizardStep === 2 && (
                <div className="appr-wizard-step-stack">
                  {committeesBlock}
                  {templatesBlock}
                  <div className="appr-section-subhead">
                    <span className="appr-wizard-step-hint">
                      الموقّعون ({formatNumber(slots.length)}):
                    </span>
                    <button
                      type="button"
                      className="appr-soft-btn appr-soft-btn--emerald"
                      onClick={openSignerPicker}
                      disabled={signers.length === 0}
                    >
                      <Icon name="people" />
                      <span>{slots.length > 0 ? 'تعديل الموقّعين' : 'إضافة موقّع'}</span>
                    </button>
                  </div>
                  {signersListBlock}
                  {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
                </div>
              )}

              {wizardStep === 3 && (
                <div className="appr-wizard-step-stack">
                  <div className="appr-canvas-placeholder">
                    <Icon name="maximize" />
                    <strong>تحديد مواقع التواقيع بملء الشاشة</strong>
                    <p>
                      تم تحديد {formatNumber(placedCount)} من {formatNumber(slots.length)} توقيع.
                    </p>
                    <button
                      type="button"
                      className="appr-primary-pill"
                      onClick={() => setFullscreenPlacerOpen(true)}
                    >
                      <Icon name="maximize" />
                      <span>فتح الورقة بملء الشاشة</span>
                    </button>
                  </div>
                  {saveTemplateRow}
                </div>
              )}
            </div>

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
                  <span>التالي: اختيار الموقّعين</span>
                </button>
              )}

              {wizardStep === 2 && (
                <button
                  type="button"
                  className="appr-primary-pill appr-wizard-next-btn"
                  onClick={handleWizardGoNext}
                >
                  <span>التالي: تحديد المواقع بملء الشاشة</span>
                </button>
              )}

              {wizardStep === 3 && (
                <button
                  type="submit"
                  className="appr-primary-pill appr-wizard-next-btn"
                  disabled={submitting || uploading}
                >
                  <Icon name="send" />
                  <span>
                    {submitting
                      ? 'جارٍ الإرسال...'
                      : isEditMode
                        ? 'حفظ وإعادة الإرسال'
                        : 'إرسال الطلب للاعتماد'}
                  </span>
                </button>
              )}
            </div>
          </form>
        </div>
        {signerPickerModal}
        {fullscreenPlacerOverlay}
      </>
    )
  }

  // =========================================================================
  // DESKTOP VIEW (>= 768px): Balanced 2-Column Layout + Fullscreen Placer Option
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

      <form className="appr-editor-form" onSubmit={handleFormSubmit}>
        <div className="appr-editor-layout">
          {/* Column 1: Routing Mode + Request Metadata + Original Document */}
          <section className="bento-card appr-form-card appr-editor-meta-card">
            <div className="appr-card-heading-row">
              <span className="appr-step-pill-num">١</span>
              <h2>بيانات الطلب والورقة الأصلية</h2>
            </div>

            {fileMetadataFields}
            {templatesBlock}
          </section>

          {/* Column 2: Multi-Select Signers + Committees + Tap-to-Place Preview */}
          <section className="bento-card appr-canvas-card appr-editor-placement-card">
            <div className="appr-section-subhead appr-signers-card-head">
              <div className="appr-card-heading-row">
                <span className="appr-step-pill-num">٢</span>
                <h2>الموقّعون ومواقع التوقيع</h2>
              </div>
              <div className="appr-inline-head-btns">
                <button
                  type="button"
                  className="appr-soft-btn appr-soft-btn--emerald appr-add-signer-btn"
                  onClick={openSignerPicker}
                  disabled={signers.length === 0}
                >
                  <Icon name="people" />
                  <span>{slots.length > 0 ? 'اختيار الموقّعين' : 'إضافة موقّع'}</span>
                </button>
                {hasPreviewDocument && slots.length > 0 && (
                  <button
                    type="button"
                    className="appr-soft-btn"
                    onClick={() => setFullscreenPlacerOpen(true)}
                  >
                    <Icon name="maximize" />
                    <span>ملء الشاشة</span>
                  </button>
                )}
              </div>
            </div>

            {committeesBlock}
            {signersListBlock}

            {slots.length > 0 && hasPreviewDocument && (
              <div className="appr-desktop-active-placer-bar">
                <span className="appr-fp-active-banner appr-fp-active-banner--inline">
                  <Icon name={allPlaced ? 'check' : 'pen'} />
                  <span>
                    {allPlaced
                      ? 'تم وضع جميع التواقيع — يمكنك النقر أو السحب للتعديل الدقيق'
                      : `اضغط على الورقة لوضع توقيع: ${activeSignerName}`}
                  </span>
                </span>
                <div className="appr-quick-signer-chips" role="group" aria-label="اختر الموقّع">
                  {slots.map((slot, idx) => (
                    <button
                      key={slot.key}
                      type="button"
                      className={`appr-quick-signer-chip${selectedSlotKey === slot.key ? ' is-active' : ''}${slot.placed ? ' is-placed' : ''}`}
                      onClick={() => {
                        setSelectedSlotKey(slot.key)
                        if (slot.placed) setCurrentPage(slot.coordPage)
                      }}
                    >
                      {slot.placed && <Icon name="check" />}
                      <span>
                        {formatNumber(idx + 1)}. {signerById.get(slot.signerUserId)?.name ?? 'موقّع'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {hasPreviewDocument ? (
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
                placementMode="drag"
                selectedBoxKey={selectedSlotKey}
                onSelectBox={setSelectedSlotKey}
                onTapPlace={handleTapPlace}
                onMoveBox={handleMoveBox}
                onResizeBox={handleResizeBox}
              />
            ) : (
              <div className="appr-canvas-placeholder">
                <Icon name="report" />
                <strong>معاينة الورقة الأصلية</strong>
                <p>ارفع الورقة (PDF أو صورة) لعرضها بدقة عالية هنا وتحديد مواقع التواقيع مباشرة بالضغط عليها.</p>
              </div>
            )}

            {saveTemplateRow}
            {templateNotice && <p className="appr-inline-notice">{templateNotice}</p>}
          </section>
        </div>

        <div className="bento-card appr-editor-submit-footer">
          <button
            type="submit"
            className="appr-primary-pill appr-submit-btn"
            disabled={submitting || uploading}
          >
            <Icon name="send" />
            <span>
              {submitting
                ? 'جارٍ الإرسال...'
                : isEditMode
                  ? 'حفظ وإعادة الإرسال للاعتماد'
                  : routingMode === 'parallel'
                    ? 'إرسال الطلب لجميع الموقّعين معًا'
                    : 'إرسال الطلب للتوقيع التسلسلي'}
            </span>
          </button>
        </div>
      </form>

      {signerPickerModal}
      {fullscreenPlacerOverlay}
    </div>
  )
}
