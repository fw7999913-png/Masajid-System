// Approval Request Detail & Direct Signing page:
// - WhatsApp reminder button in TOP header next to Back button (auto-hidden when approved/locked)
// - Sequential stepper, interactive document preview, active-signer 3-action bar,
//   saved-or-live signature modal, mandatory return/reject reason modals, and final QR PDF download.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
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
  buildApprovalWhatsAppUrl,
  getApprovalDetail,
  rejectApprovalStep,
  returnApprovalStep,
  signApprovalStep,
} from '../data/approvalsClient'
import { DEMO_DOCUMENT_IMAGE_URL } from '../data/demoApprovals'

const STEP_STATUS_LABELS: Record<ApprovalStepStatus, string> = {
  waiting: 'بانتظار الدور',
  active: 'عليه الدور الآن',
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
  const [detail, setDetail] = useState<ApprovalRequestDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [viewMode, setViewMode] = useState<'source' | 'stamped'>('source')

  // Signing & reason modals
  const [signModalOpen, setSignModalOpen] = useState(false)
  const [livePadOpen, setLivePadOpen] = useState(false)
  const [hasSavedSig, setHasSavedSig] = useState(false)
  const [signNote, setSignNote] = useState('')
  const [reasonModal, setReasonModal] = useState<null | 'return' | 'reject'>(null)
  const [reasonText, setReasonText] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!approvalId) return
    const controller = new AbortController()
    getApprovalDetail(connected, approvalId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setDetail(res)
          setError('')
          if (res.hasStampedFile && res.status === 'approved') {
            setViewMode('stamped')
          }
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(err))
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [approvalId, connected])

  useEffect(() => {
    document.title = detail ? `${detail.title} | قسم الاعتمادات` : 'تفاصيل الاعتماد | نظام مساجد'
  }, [detail])

  useEffect(() => {
    if (!connected || !detail?.canSignNow) return
    api<{ signature: SavedSignatureRecord | null }>('me/signature')
      .then((res) => setHasSavedSig(Boolean(res.signature)))
      .catch(() => setHasSavedSig(false))
  }, [connected, detail?.canSignNow])

  const canvasBoxes: SignatureBoxOverlay[] = useMemo(() => {
    if (!detail) return []
    return detail.steps.map((s) => ({
      key: s.id,
      stepOrder: s.stepOrder,
      signerName: s.signerName,
      signerRoleLabel: s.signerRoleLabel,
      status: s.status,
      coordPage: s.coordPage,
      coordXPct: s.coordXPct,
      coordYPct: s.coordYPct,
      boxWPct: s.boxWPct,
      boxHPct: s.boxHPct,
    }))
  }, [detail])

  async function handleSignWithSaved() {
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      const updated = await signApprovalStep(connected, detail.id, {
        useSavedSignature: true,
        note: signNote.trim() || undefined,
      })
      setDetail(updated)
      setSignModalOpen(false)
      setSignNote('')
      setActionNotice(
        updated.status === 'approved'
          ? 'تم اعتماد الوثيقة نهائيًا وقفلها بباركود التحقق QR.'
          : 'تم تسجيل توقيعك وانتقال الطلب تلقائيًا إلى الموقّع التالي.',
      )
      if (updated.hasStampedFile) setViewMode('stamped')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleSignWithLive(payload: { blob: Blob }) {
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      const b64 = await blobToBase64(payload.blob)
      const updated = await signApprovalStep(connected, detail.id, {
        useSavedSignature: false,
        liveSignatureBase64: b64,
        liveSignatureMediaType: 'image/png',
        note: signNote.trim() || undefined,
      })
      setDetail(updated)
      setLivePadOpen(false)
      setSignModalOpen(false)
      setSignNote('')
      setActionNotice(
        updated.status === 'approved'
          ? 'تم اعتماد الوثيقة نهائيًا وقفلها بباركود التحقق QR.'
          : 'تم تسجيل توقيعك الحي وانتقال الطلب تلقائيًا إلى الموقّع التالي.',
      )
      if (updated.hasStampedFile) setViewMode('stamped')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmReason() {
    if (!detail || !reasonModal || !reasonText.trim()) return
    setBusy(true)
    setError('')
    try {
      const updated =
        reasonModal === 'return'
          ? await returnApprovalStep(connected, detail.id, reasonText.trim())
          : await rejectApprovalStep(detail.id, reasonText.trim())
      setDetail(updated)
      setReasonModal(null)
      setReasonText('')
      setViewMode('source')
      setActionNotice(
        reasonModal === 'return'
          ? 'تمت إعادة الطلب للتعديل وإبطال التوقيعات السابقة تلقائيًا.'
          : 'تم تسجيل رفض الطلب وإغلاق مسار التوقيع.',
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="bento-page appr-page">
        <div className="bento-card appr-state-card">جارٍ تحميل تفاصيل الاعتماد...</div>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="bento-page appr-page">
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

  const showWhatsAppReminder =
    detail.status === 'pending' && !detail.lockedAt && Boolean(detail.currentSignerName)
  const whatsAppUrl = showWhatsAppReminder
    ? buildApprovalWhatsAppUrl(detail.title, detail.currentSignerName!, detail.id)
    : ''

  const effectiveSourceUrl = connected
    ? viewMode === 'stamped' && detail.hasStampedFile
      ? approvalStampedUrl(detail.id, false)
      : approvalSourceUrl(detail.id)
    : DEMO_DOCUMENT_IMAGE_URL

  const effectiveMediaType =
    connected && viewMode === 'stamped' && detail.hasStampedFile
      ? 'application/pdf'
      : detail.sourceMediaType

  return (
    <div className="bento-page appr-page">
      {/* Top Header: Back button + WhatsApp Reminder RIGHT AT TOP (auto-hidden when approved/locked) */}
      <header className="appr-page-header appr-detail-top">
        <div className="appr-page-header-start">
          <Link className="appr-back-pill" to="/approvals">
            <Icon name="chevronRight" />
            <span>الاعتمادات</span>
          </Link>

          {showWhatsAppReminder && (
            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="appr-whatsapp-btn"
              aria-label={`تذكير ${detail.currentSignerName} عبر واتساب`}
            >
              <span>تذكير عبر واتساب</span>
            </a>
          )}
        </div>

        <div className="appr-detail-top-actions">
          {detail.status === 'approved' && detail.hasStampedFile && connected && (
            <a
              href={approvalStampedUrl(detail.id, true)}
              className="bento-new-project-btn"
              download
            >
              <Icon name="download" />
              <span>تحميل PDF المختوم بالـ QR</span>
            </a>
          )}

          {detail.canResubmit && (
            <Link
              className="bento-new-project-btn"
              to={`/approvals/${encodeURIComponent(detail.id)}/edit`}
            >
              <Icon name="pen" />
              <span>تعديل وإعادة إرسال</span>
            </Link>
          )}
        </div>
      </header>

      {/* Request Summary & Status Banner */}
      <section className="bento-card appr-detail-hero">
        <div className="appr-detail-hero-main">
          <div className="appr-detail-badges">
            <span className="bento-status-pill bento-status-pill--live">
              {MODULE_SHORT_LABELS[detail.moduleKey]}
            </span>
            {detail.projectName && <span className="appr-meta-chip">{detail.projectName}</span>}
            {detail.cycleNumber > 1 && (
              <span className="appr-meta-chip">الدورة رقم {formatNumber(detail.cycleNumber)}</span>
            )}
          </div>
          <h1 className="appr-detail-title">{detail.title}</h1>
          {detail.description && <p className="appr-detail-desc">{detail.description}</p>}
          <p className="appr-detail-meta">
            أُنشئ بواسطة <strong>{detail.createdByName}</strong> • {formatSaudiDateTime(detail.createdAt)}
          </p>
        </div>

        {detail.lockedAt && detail.verificationCode && (
          <div className="appr-verified-pill">
            <Icon name="shield" />
            <div>
              <strong>معتمد ومقفول نهائيًا</strong>
              <span dir="ltr">{detail.verificationCode}</span>
            </div>
          </div>
        )}
      </section>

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

      {/* Active Signer 3-Action Bar (shown ONLY to current active signer) */}
      {detail.canSignNow && (
        <section className="bento-card appr-action-bar" aria-label="إجراءات الموقّع الحالي">
          <div className="appr-action-bar-text">
            <strong>الدور الآن عليك للتوقيع والاعتماد</strong>
            <span>يمكنك الاعتماد بتوقيعك المحفوظ أو الرسم الحي، أو إعادة الطلب للتعديل، أو الرفض.</span>
          </div>
          <div className="appr-action-bar-btns">
            <button
              type="button"
              className="bento-new-project-btn"
              disabled={busy}
              onClick={() => setSignModalOpen(true)}
            >
              <Icon name="check" />
              <span>اعتماد وتوقيع</span>
            </button>
            <button
              type="button"
              className="button-secondary appr-btn-warn"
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
              className="button-secondary appr-btn-danger"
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

      {/* Sequential Signers Stepper */}
      <section className="bento-card appr-stepper-card" aria-label="مسار التوقيعات التسلسلي">
        <div className="appr-section-subhead">
          <h2>مسار التوقيعات ({formatNumber(detail.approvedSteps)} / {formatNumber(detail.totalSteps)})</h2>
        </div>
        <ol className="appr-stepper-list">
          {detail.steps.map((step) => (
            <li key={step.id} className={`appr-step-item appr-step-item--${step.status}`}>
              <span className="appr-step-num">
                {step.status === 'approved' ? <Icon name="check" /> : formatNumber(step.stepOrder)}
              </span>
              <div className="appr-step-body">
                <div className="appr-step-top">
                  <strong>{step.signerName}</strong>
                  <span className={`appr-step-badge appr-step-badge--${step.status}`}>
                    {STEP_STATUS_LABELS[step.status]}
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

      {/* Document Viewer (Original with interactive boxes OR Stamped PDF) */}
      <section className="bento-card appr-canvas-card">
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
              ? detail.pageCount + 1
              : detail.pageCount
          }
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          boxes={viewMode === 'source' ? canvasBoxes : []}
          editable={false}
        />
      </section>

      {/* Sign Modal: Choose Saved Signature (1-click) or Live Drawing */}
      {signModalOpen && !livePadOpen && (
        <div className="quick-action-sheet-backdrop no-print" role="dialog" aria-modal="true" aria-label="اعتماد وتوقيع الوثيقة">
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

              <div className="appr-sign-choices">
                <button
                  type="button"
                  className="bento-new-project-btn"
                  disabled={busy || (connected && !hasSavedSig)}
                  onClick={() => void handleSignWithSaved()}
                >
                  <Icon name="check" />
                  <span>{busy ? 'جارٍ الختم...' : 'اعتماد بتوقيعي المحفوظ'}</span>
                </button>

                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => setLivePadOpen(true)}
                >
                  <Icon name="pen" />
                  <span>رسم توقيع حي الآن</span>
                </button>
              </div>

              {connected && !hasSavedSig && (
                <p className="muted-line">
                  ليس لديك توقيع محفوظ بعد. يمكنك استخدام «رسم توقيع حي الآن» أو حفظ توقيعك مرة واحدة من{' '}
                  <Link to="/profile">صفحة البروفايل</Link>.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live Transparent Signature Pad */}
      {livePadOpen && (
        <SignaturePadModal
          defaultName={user.name}
          personalMode
          onCancel={() => setLivePadOpen(false)}
          onSave={handleSignWithLive}
        />
      )}

      {/* Mandatory Reason Modal for Return / Reject */}
      {reasonModal && (
        <div className="quick-action-sheet-backdrop no-print" role="dialog" aria-modal="true" aria-label={reasonModal === 'return' ? 'إعادة الطلب للتعديل' : 'رفض الطلب'}>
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
                  className={reasonModal === 'return' ? 'bento-new-project-btn' : 'bento-profile-logout-btn'}
                  disabled={busy || !reasonText.trim()}
                  onClick={() => void handleConfirmReason()}
                >
                  <span>{busy ? 'جارٍ الحفظ...' : reasonModal === 'return' ? 'تأكيد الإعادة للتعديل' : 'تأكيد الرفض'}</span>
                </button>
                <button
                  type="button"
                  className="button-secondary"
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
    </div>
  )
}
