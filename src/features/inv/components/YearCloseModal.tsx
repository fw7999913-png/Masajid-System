import { useCallback, useEffect, useState } from 'react'
import {
  closeAndRolloverInventoryYear,
  fetchYearClosePreview,
  getInventoryErrorMessage,
} from '../api/inventoryApi'
import {
  formatInvNumber,
  INV_OPERATION_STATUS_LABELS,
  type InvCloseRolloverResponse,
} from '../domain/contracts'
import type { InvYearClosePreviewDto } from '../domain/yearArchive'
import { InvIcon } from './InvIcons'

export interface YearCloseModalProps {
  open: boolean
  yearNumber: number
  onClose: () => void
  onSuccess: (result: InvCloseRolloverResponse) => void
  onGoToApprovals: () => void
}

export function YearCloseModal({
  open,
  yearNumber,
  onClose,
  onSuccess,
  onGoToApprovals,
}: YearCloseModalProps) {
  const [preview, setPreview] = useState<InvYearClosePreviewDto | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [loadError, setLoadError] = useState<string>('')
  const [confirmed, setConfirmed] = useState<boolean>(false)
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [submitError, setSubmitError] = useState<string>('')
  const [reloadTick, setReloadTick] = useState<number>(0)

  useEffect(() => {
    if (!open) return

    const controller = new AbortController()
    let active = true

    async function loadPreview() {
      setConfirmed(false)
      setSubmitError('')
      setLoading(true)
      setLoadError('')
      try {
        const data = await fetchYearClosePreview(yearNumber, controller.signal)
        if (!active || controller.signal.aborted) return
        setPreview(data)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setLoadError(getInventoryErrorMessage(err))
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void loadPreview()
    return () => {
      active = false
      controller.abort()
    }
  }, [open, yearNumber, reloadTick])

  const handleConfirmClose = useCallback(async () => {
    if (!preview?.canClose || !confirmed || submitting) return
    setSubmitting(true)
    setSubmitError('')
    try {
      const result = await closeAndRolloverInventoryYear(yearNumber)
      onSuccess(result)
    } catch (err) {
      setSubmitError(getInventoryErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }, [preview, confirmed, submitting, yearNumber, onSuccess])

  if (!open) return null

  const nextYear = preview?.nextYear ?? yearNumber + 1

  return (
    <div
      className="inv-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-ycm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div className="inv-modal-panel inv-ycm-panel">
        <header className="inv-modal-header">
          <div className="inv-ycm-header-title">
            <span className="inv-ycm-header-icon">
              <InvIcon name="lock" size={18} />
            </span>
            <div>
              <h2 id="inv-ycm-title">
                إغلاق سنة <span className="inv-num">{yearNumber}</span> والترحيل إلى{' '}
                <span className="inv-num">{nextYear}</span>
              </h2>
              <p>فحص جاهزية الجرد السنوي وترحيل الأرصدة المتبقية كرصيد أول المدة للسنة الجديدة</p>
            </div>
          </div>
          <button
            type="button"
            className="inv-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="إغلاق النافذة"
          >
            <InvIcon name="close" size={18} />
          </button>
        </header>

        <div className="inv-modal-body inv-ycm-body">
          {loading ? (
            <div className="inv-ycm-state" role="status" aria-live="polite">
              <div className="inv-skeleton-bar" style={{ inlineSize: '55%' }} />
              <div className="inv-skeleton-bar" style={{ inlineSize: '85%' }} />
              <p>جارٍ فحص العمليات المفتوحة وحساب أرصدة الإغلاق…</p>
            </div>
          ) : loadError ? (
            <div className="inv-ycm-alert inv-ycm-alert--danger" role="alert">
              <InvIcon name="alert" size={18} />
              <div>
                <strong>تعذّر فحص جاهزية الإغلاق</strong>
                <p>{loadError}</p>
                <button
                  type="button"
                  className="inv-btn inv-btn--secondary inv-btn--sm"
                  onClick={() => setReloadTick((t) => t + 1)}
                >
                  <InvIcon name="refresh" size={15} />
                  <span>إعادة الفحص</span>
                </button>
              </div>
            </div>
          ) : preview ? (
            <>
              {/* Readiness Checklist */}
              <section className="inv-ycm-checklist" aria-label="قائمة فحص الجاهزية">
                <h3 className="inv-ycm-section-title">قائمة فحص جاهزية الإغلاق</h3>
                <ul className="inv-ycm-checks">
                  <li className={preview.isClosed ? 'is-fail' : 'is-pass'}>
                    <InvIcon name={preview.isClosed ? 'xCircle' : 'checkCircle'} size={17} />
                    <span>
                      حالة السنة المالية <strong className="inv-num">{preview.year}</strong>:{' '}
                      {preview.isClosed ? 'مغلقة مسبقاً' : 'مفتوحة وقابلة للإغلاق'}
                    </span>
                  </li>
                  <li className={preview.openOpsCount > 0 ? 'is-fail' : 'is-pass'}>
                    <InvIcon name={preview.openOpsCount > 0 ? 'alert' : 'checkCircle'} size={17} />
                    <span>
                      العمليات المفتوحة (قيد الاعتماد / بانتظار الاستلام):{' '}
                      <strong className="inv-num">{formatInvNumber(preview.openOpsCount)}</strong>
                      {preview.openOpsCount === 0 ? ' — لا توجد عمليات معلّقة' : ' — يلزم إغلاقها أولاً'}
                    </span>
                  </li>
                  <li className="is-pass">
                    <InvIcon name="checkCircle" size={17} />
                    <span>
                      الأصناف النشطة الجاهزة للترحيل:{' '}
                      <strong className="inv-num">{formatInvNumber(preview.activeItemsCount)}</strong> صنف
                      بمجموع أرصدة إغلاق{' '}
                      <strong className="inv-num">{formatInvNumber(preview.totalClosingBalance)}</strong>
                    </span>
                  </li>
                </ul>
              </section>

              {/* Blocked State: Open Operations Found */}
              {preview.openOpsCount > 0 && (
                <section className="inv-ycm-alert inv-ycm-alert--warning" role="alert">
                  <InvIcon name="alert" size={20} />
                  <div className="inv-ycm-blocked-content">
                    <strong>
                      لا يمكن إغلاق سنة <span className="inv-num">{preview.year}</span> قبل إتمام أو رفض{' '}
                      <span className="inv-num">{formatInvNumber(preview.openOpsCount)}</span> عملية مفتوحة
                    </strong>
                    <p>
                      لحماية دقة الجرد السنوي، يجب إنهاء جميع طلبات الصرف والتوريد المعلّقة أو التي بانتظار
                      تأكيد الاستلام قبل الترحيل إلى سنة <span className="inv-num">{preview.nextYear}</span>:
                    </p>
                    <ul className="inv-ycm-open-ops-list">
                      {preview.openOperations.slice(0, 8).map((op) => (
                        <li key={op.id} className="inv-ycm-open-op-row">
                          <span className="inv-ycm-op-code inv-num">{op.operationCode}</span>
                          <span className="inv-ycm-op-mosque">
                            {op.mosqueName || (op.opType === 'supply' ? 'توريد للمستودع' : 'عملية صرف')}
                          </span>
                          <span className={`inv-status-pill inv-status-pill--${op.status}`}>
                            {INV_OPERATION_STATUS_LABELS[op.status]}
                          </span>
                        </li>
                      ))}
                      {preview.openOperations.length > 8 && (
                        <li className="inv-ycm-open-op-more">
                          وعدد{' '}
                          <strong className="inv-num">
                            {formatInvNumber(preview.openOperations.length - 8)}
                          </strong>{' '}
                          عملية أخرى…
                        </li>
                      )}
                    </ul>
                    <div className="inv-ycm-blocked-actions">
                      <button
                        type="button"
                        className="inv-btn inv-btn--primary"
                        onClick={() => {
                          onClose()
                          onGoToApprovals()
                        }}
                      >
                        <InvIcon name="approvals" size={16} />
                        <span>الانتقال إلى الاعتماد لإغلاقها</span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Already Closed State */}
              {preview.isClosed && preview.blockReason && (
                <div className="inv-ycm-alert inv-ycm-alert--warning" role="alert">
                  <InvIcon name="lock" size={18} />
                  <div>
                    <strong>{preview.blockReason}</strong>
                  </div>
                </div>
              )}

              {/* Ready State: Rollover Summary & Sample Closing Balances */}
              {preview.canClose && (
                <>
                  <div className="inv-ycm-kpi-row">
                    <div className="inv-ycm-kpi">
                      <span>الأصناف المرحّلة</span>
                      <strong className="inv-num">{formatInvNumber(preview.activeItemsCount)}</strong>
                    </div>
                    <div className="inv-ycm-kpi">
                      <span>مجموع أرصدة الإغلاق</span>
                      <strong className="inv-num">{formatInvNumber(preview.totalClosingBalance)}</strong>
                    </div>
                    <div className="inv-ycm-kpi inv-ycm-kpi--accent">
                      <span>السنة الجديدة</span>
                      <strong className="inv-num">{preview.nextYear}</strong>
                    </div>
                  </div>

                  {preview.sampleItems.length > 0 && (
                    <section className="inv-ycm-sample-wrap">
                      <h3 className="inv-ycm-section-title">
                        عينة من أرصدة الإغلاق التي ستصبح «رصيد أول المدة» في{' '}
                        <span className="inv-num">{preview.nextYear}</span>
                      </h3>
                      <div className="inv-ycm-table-scroll">
                        <table className="inv-ycm-table">
                          <thead>
                            <tr>
                              <th>الصنف</th>
                              <th>القسم</th>
                              <th>أول المدة</th>
                              <th>المورّد</th>
                              <th>المنصرف</th>
                              <th>التسوية</th>
                              <th>المرحل لـ {preview.nextYear}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.sampleItems.slice(0, 6).map((item) => (
                              <tr key={item.id}>
                                <td>
                                  <strong>{item.nameAr}</strong>
                                  {item.itemCode && (
                                    <span className="inv-ycm-item-code inv-num">{item.itemCode}</span>
                                  )}
                                </td>
                                <td>{item.categoryNameAr}</td>
                                <td><span className="inv-num">{formatInvNumber(item.openingBalance)}</span></td>
                                <td><span className="inv-num">{formatInvNumber(item.suppliedQty)}</span></td>
                                <td><span className="inv-num">{formatInvNumber(item.dispensedQty)}</span></td>
                                <td><span className="inv-num">{formatInvNumber(item.adjustmentQty)}</span></td>
                                <td className="inv-ycm-carry">
                                  <span className="inv-num">{formatInvNumber(item.closingBalance)}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {preview.activeItemsCount > 6 && (
                        <p className="inv-ycm-sample-note">
                          سيتم ترحيل جميع الأصناف النشطة (
                          <strong className="inv-num">{formatInvNumber(preview.activeItemsCount)}</strong>{' '}
                          صنفاً) مع تصفير المورّد والمنصرف والتسويات للسنة الجديدة.
                        </p>
                      )}
                    </section>
                  )}

                  <label className="inv-ycm-confirm-box">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      disabled={submitting}
                    />
                    <span>
                      أؤكد إغلاق سنة <strong className="inv-num">{preview.year}</strong> نهائياً وترحيل
                      الأرصدة المتبقية إلى سنة <strong className="inv-num">{preview.nextYear}</strong>
                    </span>
                  </label>
                </>
              )}

              {submitError && (
                <div className="inv-ycm-alert inv-ycm-alert--danger" role="alert">
                  <InvIcon name="alert" size={18} />
                  <div>
                    <strong>تعذّر إتمام الإغلاق والترحيل</strong>
                    <p>{submitError}</p>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        <footer className="inv-modal-footer inv-ycm-footer">
          <button
            type="button"
            className="inv-btn inv-btn--secondary"
            onClick={onClose}
            disabled={submitting}
          >
            إلغاء
          </button>
          <button
            type="button"
            className="inv-btn inv-btn--amber"
            disabled={!preview?.canClose || !confirmed || submitting || loading}
            onClick={() => void handleConfirmClose()}
          >
            <InvIcon name="check" size={16} />
            <span>{submitting ? 'جارٍ الإغلاق والترحيل…' : 'تأكيد الإغلاق والترحيل ✓'}</span>
          </button>
        </footer>
      </div>
    </div>
  )
}
