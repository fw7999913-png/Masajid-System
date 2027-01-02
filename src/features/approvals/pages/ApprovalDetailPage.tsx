// Approval Request Detail & Direct Signing page (Green Soft Bento PWA — Zero Emojis):
// - Supports both Parallel («الجميع معًا») and Sequential («بالترتيب») signing modes
// - Multi-signer WhatsApp reminder (wa.me), High-DPI Live/Saved Signature, CEO-only Official Stamp,
//   and Delete Request with confirmation modal (creator before completion or system_admin).
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { ApprovalRequestDetail, ApprovalStepStatus } from '../../../../shared/approvals'
import type { Person } from '../../../../shared/projects'
import type { SavedSignatureRecord } from '../../../../shared/signatures'
import { SignaturePadModal } from '../../signatures/components/SignaturePadModal'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { MODULE_SHORT_LABELS } from '../../../shared/lib/moduleAccess'
import { DocumentSignatureCanvas, type SignatureBoxOverlay } from '../components/DocumentSignatureCanvas'
import {
  approvalSourceUrl,
  approvalStampedUrl,
  archiveApprovalRequest,
  buildApprovalWhatsAppUrl,
  getApprovalDetail,
  rejectApprovalStep,
  returnApprovalStep,
  signApprovalStep,
} from '../data/approvalsClient'
import { DEMO_DOCUMENT_IMAGE_URL } from '../data/demoApprovals'

const STEP_STATUS_LABELS: Record<ApprovalStepStatus, string> = {
  waiting: 'بانتظار الدور',
  active: 'بانتظار التوقيع',
  approved: 'تم التوقيع',
  returned: 'أعاد للتعديل',
  rejected: 'رفض الطلب',
  invalidated: 'مُلغى بعد الإعادة',
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? '')
      resolve(result.split(',')[1] ?? '')
    }
    reader.onerror = () => reject(new Error('تعذّر قراءة صورة التوقيع.'))
    reader.readAsDataURL(blob)
  })
}

export function ApprovalDetailPage({
  user,
  connected,
}: {
  user: Person
  connected: boolean
}) {
  const { approvalId } = useParams()
  const navigate = useNavigate()
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ApprovalRequestDetail | null>(null)
  const [error, setError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [viewMode, setViewMode] = useState<'source' | 'stamped'>('source')

  const [signModalOpen, setSignModalOpen] = useState(false)
  const [livePadOpen, setLivePadOpen] = useState(false)
  const [hasSavedSig, setHasSavedSig] = useState(false)
  const [signNote, setSignNote] = useState('')
  const [showStampMeta, setShowStampMeta] = useState(false)
  const [applyOfficialStamp, setApplyOfficialStamp] = useState(false)
  const [hasOfficialStamp, setHasOfficialStamp] = useState(false)
  const [reasonModal, setReasonModal] = useState<null | 'return' | 'reject'>(null)
  const [reasonText, setReasonText] = useState('')
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const isCeoOfficialStampEligible =
    user.canApplyOfficialStamp === true &&
    user.accountType !== 'contractor' &&
    user.accountType !== 'consultant'
  const loading = Boolean(approvalId) && loadedId !== approvalId

  useEffect(() => {
    if (!approvalId) return
    const controller = new AbortController()
    getApprovalDetail(connected, approvalId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setDetail(res ?? null)
          setError('')
          setCurrentPage(1)
          setViewMode(res?.hasStampedFile && res?.status === 'approved' ? 'stamped' : 'source')
          setLoadedId(approvalId)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setDetail(null)
          setError(errorMessage(err))
          setLoadedId(approvalId)
        }
      })
    return () => controller.abort()
  }, [approvalId, connected])

  useEffect(() => {
    document.title = detail?.title ? `${detail.title} | قسم الاعتمادات` : 'تفاصيل الاعتماد | نظام مساجد'
  }, [detail?.title])

  useEffect(() => {
    if (!connected || !detail?.canSignNow) return
    let active = true
    api<{ signature: SavedSignatureRecord | null }>('me/signature')
      .then((res) => {
        if (active) setHasSavedSig(Boolean(res?.signature))
      })
      .catch(() => {
        if (active) setHasSavedSig(false)
      })
    if (isCeoOfficialStampEligible) {
      api<{ stamp: unknown | null }>('approvals/official-stamp')
        .then((res) => {
          if (active) setHasOfficialStamp(Boolean(res?.stamp))
        })
        .catch(() => {
          if (active) setHasOfficialStamp(false)
        })
    }
    return () => {
      active = false
    }
  }, [connected, detail?.canSignNow, isCeoOfficialStampEligible])

  const safeSteps = useMemo(() => (Array.isArray(detail?.steps) ? detail.steps : []), [detail])

  const remainingSignerNames = useMemo(() => {
    if (Array.isArray(detail?.remainingSignerNames) && detail.remainingSignerNames.length > 0) {
      return detail.remainingSignerNames
    }
    return safeSteps
      .filter((s) => s.status === 'active' || s.status === 'waiting')
      .map((s) => s.signerName)
      .filter(Boolean)
  }, [detail, safeSteps])

  const canvasBoxes: SignatureBoxOverlay[] = useMemo(
    () =>
      safeSteps.map((s) => ({
        key: s.id,
        stepOrder: s.stepOrder ?? 1,
        signerName: s.signerName ?? 'موقّع',
        signerRoleLabel: s.signerRoleLabel ?? '',
        status: s.status,
        coordPage: s.coordPage ?? 1,
        coordXPct: s.coordXPct ?? 15,
        coordYPct: s.coordYPct ?? 75,
        boxWPct: s.boxWPct ?? 25,
        boxHPct: s.boxHPct ?? 12,
      })),
    [safeSteps],
  )

  async function handleSignWithSaved() {
    if (!detail?.id) return
    setBusy(true)
    setError('')
    try {
      const updated = await signApprovalStep(connected, detail.id, {
        useSavedSignature: true,
        note: signNote.trim() || undefined,
        showStampMeta,
        ...(isCeoOfficialStampEligible && applyOfficialStamp ? { applyOfficialStamp: true } : {}),
      })
      setSignModalOpen(false)
      setSignNote('')
      setShowStampMeta(false)
      setApplyOfficialStamp(false)
      if (updated && updated.id) {
        setDetail(updated)
        setActionNotice(
          updated.status === 'approved'
            ? 'تم اعتماد الوثيقة نهائيًا وقفلها بنجاح.'
            : updated.routingMode === 'parallel'
              ? 'تم تسجيل توقيعك بنجاح على الوثيقة.'
              : 'تم تسجيل توقيعك وانتقال الطلب تلقائيًا إلى الموقّع التالي.',
        )
        if (updated.hasStampedFile) {
          setCurrentPage(1)
          setViewMode('stamped')
        }
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleSignWithLive(payload: { blob: Blob }) {
    if (!detail?.id) return
    setBusy(true)
    setError('')
    try {
      const b64 = await blobToBase64(payload.blob)
      const updated = await signApprovalStep(connected, detail.id, {
        useSavedSignature: false,
        liveSignatureBase64: b64,
        liveSignatureMediaType: 'image/png',
        note: signNote.trim() || undefined,
        showStampMeta,
        ...(isCeoOfficialStampEligible && applyOfficialStamp ? { applyOfficialStamp: true } : {}),
      })
      setLivePadOpen(false)
      setSignModalOpen(false)
      setSignNote('')
      setShowStampMeta(false)
      setApplyOfficialStamp(false)
      if (updated && updated.id) {
        setDetail(updated)
        setActionNotice(
          updated.status === 'approved'
            ? 'تم اعتماد الوثيقة نهائيًا وقفلها بنجاح.'
            : updated.routingMode === 'parallel'
              ? 'تم تسجيل توقيعك الحي بنجاح على الوثيقة.'
              : 'تم تسجيل توقيعك الحي وانتقال الطلب تلقائيًا إلى الموقّع التالي.',
        )
        if (updated.hasStampedFile) {
          setCurrentPage(1)
          setViewMode('stamped')
        }
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmReason() {
    if (!detail?.id || !reasonModal || !reasonText.trim()) return
    setBusy(true)
    setError('')
    try {
      const updated =
        reasonModal === 'return'
          ? await returnApprovalStep(connected, detail.id, reasonText.trim())
          : await rejectApprovalStep(detail.id, reasonText.trim())
      setReasonModal(null)
      setReasonText('')
      if (updated && updated.id) {
        setDetail(updated)
        setCurrentPage(1)
        setViewMode('source')
        setActionNotice(
          reasonModal === 'return'
            ? 'تمت إعادة الطلب للتعديل وإبطال التوقيعات السابقة تلقائيًا.'
            : 'تم تسجيل رفض الطلب وإغلاق مسار التوقيع.',
        )
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmDelete() {
    if (!detail?.id) return
    setBusy(true)
    setError('')
    try {
      await archiveApprovalRequest(connected, detail.id)
      navigate(`/approvals?module=${detail.moduleKey ?? 'projects'}`, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="bento-page appr-page appr-page--wide">
        <div className="bento-card appr-state-card">جارٍ تحميل تفاصيل الاعتماد...</div>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="bento-page appr-page appr-page--wide">
        <section className="detail-panel" role="alert">
          <h1>طلب الاعتماد غير موجود</h1>
          <p className="muted-line">{error || 'تعذّر العثور على طلب الاعتماد المطلوب.'}</p>
          <Link className="button-link" to="/approvals">
            العودة إلى قسم الاعتمادات
          </Link>
        </section>
      </div>
    )
  }

  const safeModuleKey = detail.moduleKey ?? 'projects'
  const moduleLabel = MODULE_SHORT_LABELS[safeModuleKey] ?? 'المشاريع'
  const backToListPath = `/approvals?module=${safeModuleKey}`
  const isParallel = detail.routingMode === 'parallel'

  const showWhatsAppReminder =
    detail.status === 'pending' && !detail.lockedAt && remainingSignerNames.length > 0
  const whatsAppUrl = showWhatsAppReminder
    ? buildApprovalWhatsAppUrl(detail.title ?? '', remainingSignerNames, detail.id)
    : ''

  const canDelete = detail.canArchive || user.isAdmin || (!detail.lockedAt && detail.createdBy === user.id)

  const effectiveSourceUrl = connected
    ? viewMode === 'stamped' && detail.hasStampedFile
      ? approvalStampedUrl(detail.id, false)
      : approvalSourceUrl(detail.id)
    : DEMO_DOCUMENT_IMAGE_URL

  const effectiveMediaType =
    connected && viewMode === 'stamped' && detail.hasStampedFile
      ? 'application/pdf'
      : (detail.sourceMediaType ?? 'application/pdf')

  return (
    <div className="bento-page appr-page appr-page--wide">
      {/* Clean Single-Row Top Header */}
      <header className="appr-page-header">
        <h1 className="appr-page-title">{detail.title || 'تفاصيل الاعتماد'}</h1>

        <div className="appr-page-header-actions">
          {showWhatsAppReminder && (
            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="appr-whatsapp-btn"
              aria-label="تذكير الموقّعين المتبقين عبر واتساب"
            >
              <Icon name="message" />
              <span>تذكير عبر واتساب</span>
            </a>
          )}
          {canDelete && (
            <button
              type="button"
              className="appr-soft-btn appr-btn-danger"
              disabled={busy}
              onClick={() => setDeleteModalOpen(true)}
            >
              <Icon name="trash" />
              <span>حذف الطلب</span>
            </button>
          )}
          <Link className="appr-back-pill" to={backToListPath}>
            <Icon name="chevronRight" />
            <span>رجوع</span>
          </Link>
        </div>
      </header>

      {actionNotice && (
        <div className="bento-card appr-alert-banner appr-alert-banner--success" role="status">
          <span>{actionNotice}</span>
        </div>
      )}
      {error && (
        <div className="bento-card appr-alert-banner appr-alert-banner--error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {detail.returnReason && (
        <div className="bento-card appr-alert-banner appr-alert-banner--returned" role="status">
          <strong>تمت إعادة الطلب للتعديل:</strong>
          <p>{detail.returnReason}</p>
        </div>
      )}
      {detail.rejectionReason && (
        <div className="bento-card appr-alert-banner appr-alert-banner--error" role="status">
          <strong>سبب الرفض:</strong>
          <p>{detail.rejectionReason}</p>
        </div>
      )}

      {/* Balanced 2-Column Desktop Layout */}
      <div className="appr-editor-layout">
        <div className="appr-editor-sidebar">
          <section className="bento-card appr-form-card">
            <div className="appr-detail-badges">
              <span className="appr-status-badge appr-status-badge--mine">{moduleLabel}</span>
              <span className="appr-routing-chip">
                {isParallel ? 'الجميع معًا (متوازي)' : 'بالترتيب (تسلسلي)'}
              </span>
              {detail.projectName && <span className="appr-meta-chip">{detail.projectName}</span>}
              {(detail.cycleNumber ?? 1) > 1 && (
                <span className="appr-meta-chip">الدورة رقم {formatNumber(detail.cycleNumber)}</span>
              )}
            </div>

            {detail.description && <p className="appr-detail-desc">{detail.description}</p>}
            <p className="appr-detail-meta">
              أُنشئ بواسطة <strong>{detail.createdByName || 'موظف الجمعية'}</strong>
              {detail.createdAt ? ` • ${formatSaudiDateTime(detail.createdAt)}` : ''}
            </p>

            {detail.lockedAt && (
              <div className="appr-verified-pill">
                <Icon name="shield" />
                <div>
                  <strong>معتمد ومقفول نهائيًا</strong>
                  <span>{formatSaudiDateTime(detail.lockedAt)}</span>
                </div>
              </div>
            )}

            <div className="appr-detail-primary-actions">
              {detail.status === 'approved' && detail.hasStampedFile && connected && (
                <a
                  href={approvalStampedUrl(detail.id, true)}
                  className="appr-primary-pill appr-submit-btn"
                  download
                >
                  <Icon name="download" />
                  <span>تحميل ملف PDF المعتمد</span>
                </a>
              )}

              {detail.canResubmit && (
                <Link
                  className="appr-primary-pill appr-submit-btn"
                  to={`/approvals/${encodeURIComponent(detail.id)}/edit`}
                >
                  <Icon name="pen" />
                  <span>تعديل وإعادة إرسال</span>
                </Link>
              )}
            </div>
          </section>

          {/* Active Signer 3-Action Bar */}
          {detail.canSignNow && (
            <section className="bento-card appr-action-bar" aria-label="إجراءات الموقّع الحالي">
              <div className="appr-action-bar-text">
                <strong>{isParallel ? 'الوثيقة بانتظار توقيعك' : 'الدور الآن عليك للتوقيع والاعتماد'}</strong>
                <span>اعتمد بتوقيعك المحفوظ عالي الدقة أو الرسم الحي، أو أعد الطلب للتعديل، أو ارفضه.</span>
              </div>
              <div className="appr-action-bar-btns">
                <button
                  type="button"
                  className="appr-primary-pill"
                  disabled={busy}
                  onClick={() => setSignModalOpen(true)}
                >
                  <Icon name="check" />
                  <span>اعتماد وتوقيع</span>
                </button>
                <button
                  type="button"
                  className="appr-soft-btn appr-btn-warn"
                  disabled={busy}
                  onClick={() => {
                    setReasonText('')
                    setReasonModal('return')
                  }}
                >
                  <Icon name="refresh" />
                  <span>إعادة للتعديل</span>
                </button>
                <button
                  type="button"
                  className="appr-soft-btn appr-btn-danger"
                  disabled={busy}
                  onClick={() => {
                    setReasonText('')
                    setReasonModal('reject')
                  }}
                >
                  <Icon name="close" />
                  <span>رفض</span>
                </button>
              </div>
            </section>
          )}

          {/* Signers Stepper */}
          <section className="bento-card appr-stepper-card" aria-label="قائمة الموقّعين">
            <div className="appr-section-subhead">
              <h2>
                الموقّعون ({formatNumber(detail.approvedSteps ?? 0)} / {formatNumber(detail.totalSteps ?? safeSteps.length)})
              </h2>
            </div>
            <ol className="appr-stepper-list">
              {safeSteps.map((step) => (
                <li key={step.id} className={`appr-step-item appr-step-item--${step.status}`}>
                  <span className="appr-step-num">
                    {step.status === 'approved' ? <Icon name="check" /> : formatNumber(step.stepOrder)}
                  </span>
                  <div className="appr-step-body">
                    <div className="appr-step-top">
                      <strong>{step.signerName}</strong>
                      <span className={`appr-step-badge appr-step-badge--${step.status}`}>
                        {step.status === 'active' && !isParallel
                          ? 'عليه الدور الآن'
                          : STEP_STATUS_LABELS[step.status] ?? step.status}
                      </span>
                    </div>
                    {step.signerRoleLabel && <span className="appr-step-role">{step.signerRoleLabel}</span>}
                    {step.actedAt && (
                      <span className="appr-step-time">{formatSaudiDateTime(step.actedAt)}</span>
                    )}
                    {step.actionNote && <p className="appr-step-note">{step.actionNote}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {/* Sticky Main Column: HiDPI Document Viewer */}
        <section className="bento-card appr-canvas-card appr-canvas-card--sticky">
          <div className="appr-section-subhead">
            <h2>معاينة الوثيقة</h2>
            {detail.hasStampedFile && connected && (
              <div className="portal-view-toggle" role="group" aria-label="نسخة الوثيقة">
                <button
                  type="button"
                  className={viewMode === 'stamped' ? 'is-active' : undefined}
                  onClick={() => {
                    setViewMode('stamped')
                    setCurrentPage(1)
                  }}
                >
                  النسخة المختومة PDF
                </button>
                <button
                  type="button"
                  className={viewMode === 'source' ? 'is-active' : undefined}
                  onClick={() => {
                    setViewMode('source')
                    setCurrentPage(1)
                  }}
                >
                  الورقة الأصلية والمواقع
                </button>
              </div>
            )}
          </div>

          <DocumentSignatureCanvas
            sourceUrl={effectiveSourceUrl}
            sourceMediaType={effectiveMediaType}
            pageCount={
              viewMode === 'stamped' && detail.appendSignaturePage
                ? (detail.pageCount ?? 1) + 1
                : (detail.pageCount ?? 1)
            }
            currentPage={currentPage}
            onPageChange={setCurrentPage}
            boxes={viewMode === 'source' ? canvasBoxes : []}
            editable={false}
          />
        </section>
      </div>

      {/* Sign Modal */}
      {signModalOpen && !livePadOpen && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="اعتماد وتوقيع الوثيقة"
        >
          <div className="quick-action-sheet appr-modal-sheet">
            <div className="quick-action-sheet-handle" aria-hidden="true" />
            <div className="quick-action-sheet-head">
              <h2>اعتماد وتوقيع الوثيقة</h2>
              <button
                type="button"
                className="quick-action-sheet-close"
                aria-label="إغلاق"
                disabled={busy}
                onClick={() => setSignModalOpen(false)}
              >
                <Icon name="close" />
              </button>
            </div>

            <div className="appr-modal-body">
              <label className="appr-field">
                <span>ملاحظة اعتماد (اختياري)</span>
                <input
                  type="text"
                  maxLength={500}
                  placeholder="مثال: تم التدقيق والمطابقة"
                  value={signNote}
                  onChange={(e) => setSignNote(e.target.value)}
                />
              </label>

              <div className="appr-toggle-card">
                <div className="appr-toggle-text">
                  <strong id="show-stamp-meta-label">إظهار الاسم والتاريخ أسفل التوقيع</strong>
                  <span>الافتراضي: توقيع حبر شفاف عالي الدقة فقط بلا إطار فوق الورقة الأصلية</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showStampMeta}
                  aria-labelledby="show-stamp-meta-label"
                  className={`appr-switch${showStampMeta ? ' is-on' : ''}`}
                  disabled={busy}
                  onClick={() => setShowStampMeta((v) => !v)}
                >
                  <span className="appr-switch-thumb" />
                </button>
              </div>

              {isCeoOfficialStampEligible && (
                <div className="appr-toggle-card appr-toggle-card--ceo">
                  <div className="appr-toggle-text">
                    <strong id="apply-official-stamp-label">إرفاق ختم الجمعية الرسمي مع التوقيع</strong>
                    <span>
                      {connected && !hasOfficialStamp
                        ? 'لم تُرفع صورة الختم الرسمي بعد — ارفعها من صفحة البروفايل.'
                        : 'خيار حصري للمدير التنفيذي: يُختم شعار الجمعية الشفاف بجانب التوقيع.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={applyOfficialStamp}
                    aria-labelledby="apply-official-stamp-label"
                    className={`appr-switch${applyOfficialStamp ? ' is-on' : ''}`}
                    disabled={busy || (connected && !hasOfficialStamp)}
                    onClick={() => setApplyOfficialStamp((v) => !v)}
                  >
                    <span className="appr-switch-thumb" />
                  </button>
                </div>
              )}

              <div className="appr-sign-choices">
                <button
                  type="button"
                  className="appr-primary-pill"
                  disabled={busy || (connected && !hasSavedSig)}
                  onClick={() => void handleSignWithSaved()}
                >
                  <Icon name="check" />
                  <span>{busy ? 'جارٍ الختم...' : 'اعتماد بتوقيعي المحفوظ'}</span>
                </button>

                <button
                  type="button"
                  className="appr-soft-btn"
                  disabled={busy}
                  onClick={() => setLivePadOpen(true)}
                >
                  <Icon name="pen" />
                  <span>رسم توقيع حي الآن</span>
                </button>
              </div>

              {connected && !hasSavedSig && (
                <p className="muted-line">
                  ليس لديك توقيع محفوظ بعد. يمكنك استخدام «رسم توقيع حي الآن» أو حفظ توقيعك عالي الدقة من{' '}
                  <Link to="/profile">صفحة البروفايل</Link>.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* High-DPI Live Signature Pad */}
      {livePadOpen && (
        <SignaturePadModal
          defaultName={user.name}
          personalMode
          allowImageUpload={false}
          onCancel={() => setLivePadOpen(false)}
          onSave={handleSignWithLive}
        />
      )}

      {/* Mandatory Reason Modal for Return / Reject */}
      {reasonModal && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label={reasonModal === 'return' ? 'إعادة الطلب للتعديل' : 'رفض الطلب'}
        >
          <div className="quick-action-sheet appr-modal-sheet">
            <div className="quick-action-sheet-handle" aria-hidden="true" />
            <div className="quick-action-sheet-head">
              <h2>{reasonModal === 'return' ? 'إعادة الطلب للتعديل' : 'رفض طلب الاعتماد'}</h2>
              <button
                type="button"
                className="quick-action-sheet-close"
                aria-label="إغلاق"
                disabled={busy}
                onClick={() => setReasonModal(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="appr-modal-body">
              <p className="muted-line">
                {reasonModal === 'return'
                  ? 'سيتم إبطال جميع التوقيعات السابقة تلقائيًا وإرجاع الطلب لصاحبه للتعديل وإعادة الإرسال من البداية.'
                  : 'سيتم إغلاق الطلب كـ «مرفوض» وتوثيق السبب في سجل التدقيق.'}
              </p>
              <label className="appr-field">
                <span>{reasonModal === 'return' ? 'سبب الإعادة للتعديل *' : 'سبب الرفض *'}</span>
                <textarea
                  rows={3}
                  required
                  maxLength={2000}
                  placeholder="اكتب السبب بوضوح..."
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                />
              </label>
              <div className="appr-sign-choices">
                <button
                  type="button"
                  className={reasonModal === 'return' ? 'appr-primary-pill' : 'bento-profile-logout-btn'}
                  disabled={busy || !reasonText.trim()}
                  onClick={() => void handleConfirmReason()}
                >
                  <span>{busy ? 'جارٍ الحفظ...' : reasonModal === 'return' ? 'تأكيد الإعادة للتعديل' : 'تأكيد الرفض'}</span>
                </button>
                <button
                  type="button"
                  className="appr-soft-btn"
                  disabled={busy}
                  onClick={() => setReasonModal(null)}
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteModalOpen && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف الطلب"
          onClick={() => !busy && setDeleteModalOpen(false)}
        >
          <div className="quick-action-sheet appr-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="quick-action-sheet-handle" aria-hidden="true" />
            <div className="quick-action-sheet-head">
              <h2>تأكيد حذف الطلب</h2>
              <button
                type="button"
                className="quick-action-sheet-close"
                aria-label="إغلاق"
                disabled={busy}
                onClick={() => setDeleteModalOpen(false)}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="appr-modal-body">
              <p className="appr-confirm-text">
                هل أنت متأكد من حذف طلب الاعتماد <strong>«{detail.title}»</strong>؟
              </p>
              <p className="muted-line">
                سيتم إخفاء الطلب من سجل الاعتمادات ولن يتمكن الموقّعون من فتحه بعد ذلك.
              </p>
              <div className="appr-sign-choices">
                <button
                  type="button"
                  className="bento-profile-logout-btn"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                >
                  <Icon name="trash" />
                  <span>{busy ? 'جارٍ الحذف...' : 'تأكيد حذف الطلب'}</span>
                </button>
                <button
                  type="button"
                  className="appr-soft-btn"
                  disabled={busy}
                  onClick={() => setDeleteModalOpen(false)}
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
