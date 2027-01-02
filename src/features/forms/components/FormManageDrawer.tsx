import type { FormSubmissionRecord, V17BatchRecord, V17FormPayload, V17FormTemplate } from '../../../../shared/forms'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { formatWeightPercent } from '../domain/v17FormState'

export function FormManageDrawer({
  open,
  project,
  form,
  submission,
  v17,
  activeBatch,
  batches,
  isMultiBatchMode,
  isItemClosed,
  shortItemName,
  completedBatchesCount,
  inProgressBatchesCount,
  canEdit,
  saving,
  archiving,
  ownershipBusy,
  ownershipNotice,
  ownershipError,
  transferTargetId,
  onChangeTransferTarget,
  stageStartDate,
  stageEndDate,
  stageName,
  title,
  visitId,
  visits,
  activeBatchSupervisor,
  onClose,
  onOpenBatchReport,
  onOpenFinalReport,
  onOpenPhotosSelector,
  onOpenRafidModal,
  onPrintPdf,
  onToggleCloseFullItem,
  onRunOwnershipAction,
  onRequestDelete,
  onUpdateBatchDate,
  onUpdateBatchDescription,
  onUpdateStageStartDate,
  onUpdateStageEndDate,
  onUpdateStageNumber,
  onUpdateProjectCode,
  onUpdateSupervisorName,
  onUpdateManagerName,
  onUpdateStageName,
  onUpdateTitle,
  onUpdateVisitId,
}: {
  open: boolean
  project: ProjectRecord
  form: V17FormTemplate
  submission: FormSubmissionRecord | null
  v17: V17FormPayload
  activeBatch: V17BatchRecord
  batches: readonly V17BatchRecord[]
  isMultiBatchMode: boolean
  isItemClosed: boolean
  shortItemName: string
  completedBatchesCount: number
  inProgressBatchesCount: number
  canEdit: boolean
  saving: boolean
  archiving: boolean
  ownershipBusy: boolean
  ownershipNotice: string
  ownershipError: string
  transferTargetId: string
  onChangeTransferTarget: (id: string) => void
  stageStartDate: string
  stageEndDate: string
  stageName: string
  title: string
  visitId: string
  visits: readonly VisitRecord[]
  activeBatchSupervisor: string
  onClose: () => void
  onOpenBatchReport: () => void
  onOpenFinalReport: () => void
  onOpenPhotosSelector: () => void
  onOpenRafidModal: () => void
  onPrintPdf: () => void
  onToggleCloseFullItem: () => void
  onRunOwnershipAction: (pathSuffix: string, payload: Record<string, unknown>, successMsg: string) => Promise<void>
  onRequestDelete: () => void
  onUpdateBatchDate: (val: string) => void
  onUpdateBatchDescription: (val: string) => void
  onUpdateStageStartDate: (val: string) => void
  onUpdateStageEndDate: (val: string) => void
  onUpdateStageNumber: (val: string) => void
  onUpdateProjectCode: (val: string) => void
  onUpdateSupervisorName: (val: string) => void
  onUpdateManagerName: (val: string) => void
  onUpdateStageName: (val: string) => void
  onUpdateTitle: (val: string) => void
  onUpdateVisitId: (val: string) => void
}) {
  if (!open) return null

  return (
    <div
      className="fe-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manage-drawer-title"
      onClick={onClose}
    >
      <div className="fe-modal-card fe-sheet-mobile fe-manage-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="fe-modal-head">
          <div>
            <h2 id="manage-drawer-title">إدارة وتصدير الاستمارة</h2>
            <p className="fe-modal-sub">
              {form.code} — {form.title}
            </p>
          </div>
          <button type="button" className="fe-modal-close" aria-label="إغلاق" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        {/* Primary Export & Preview Action Cards (matching reference mockup) */}
        <div className="fe-drawer-action-cards">
          <button
            type="button"
            className="fe-drawer-card fe-drawer-card--mint"
            onClick={() => {
              onClose()
              onOpenBatchReport()
            }}
          >
            <span className="fe-drawer-card-icon">
              <Icon name="report" />
            </span>
            <span className="fe-drawer-card-text">
              <strong>معاينة تقرير الدفعة ({activeBatch.name})</strong>
              <span>تقرير مستقل A4 جاهز للطباعة</span>
            </span>
            <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
          </button>

          <button
            type="button"
            className="fe-drawer-card"
            onClick={() => {
              onClose()
              onOpenFinalReport()
            }}
          >
            <span className="fe-drawer-card-icon fe-drawer-card-icon--emerald">
              <Icon name="award" />
            </span>
            <span className="fe-drawer-card-text">
              <strong>التقرير النهائي الشامل</strong>
              <span>يشمل جدول البنود وروابط الصور ص1 ↗</span>
            </span>
            <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
          </button>

          <button
            type="button"
            className="fe-drawer-card"
            onClick={() => {
              onClose()
              onOpenPhotosSelector()
            }}
          >
            <span className="fe-drawer-card-icon fe-drawer-card-icon--teal">
              <Icon name="photo" />
            </span>
            <span className="fe-drawer-card-text">
              <strong>تحديد صور التقرير</strong>
              <span>اختيار وترتيب الصور الظاهرة في الـ PDF</span>
            </span>
            <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
          </button>

          <button
            type="button"
            className="fe-drawer-card fe-drawer-card--amber"
            onClick={() => {
              onClose()
              onOpenRafidModal()
            }}
          >
            <span className="fe-drawer-card-icon fe-drawer-card-icon--amber">
              <Icon name="copy" />
            </span>
            <span className="fe-drawer-card-text">
              <strong>نسخ سجل رافد الجاهز</strong>
              <span>ملخص الدفعة أو الاستمارة للرفع الفوري</span>
            </span>
            <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
          </button>

          <button
            type="button"
            className="fe-drawer-card"
            onClick={() => {
              onClose()
              onPrintPdf()
            }}
          >
            <span className="fe-drawer-card-icon fe-drawer-card-icon--slate">
              <Icon name="download" />
            </span>
            <span className="fe-drawer-card-text">
              <strong>طباعة / تصدير PDF مباشرة</strong>
              <span>طباعة التقرير الحالي بمقاس A4</span>
            </span>
            <Icon name="chevronLeft" className="fe-drawer-card-arrow" />
          </button>
        </div>

        {/* Weight & Full-Item Closure Explanation */}
        <details className="fe-drawer-section" open={isMultiBatchMode}>
          <summary className="fe-drawer-summary">
            <span>الوزن الهندسي ({formatWeightPercent(form.weight)}) وإغلاق البند</span>
          </summary>
          <div className="fe-drawer-section-body">
            <p className="fe-drawer-note">
              المرحلة {formatNumber(form.portalStage)}: <strong>{form.portalStageName}</strong> · الوزن الهندسي المعتمد:{' '}
              <strong>{formatWeightPercent(form.weight)}</strong>.
              {isMultiBatchMode
                ? ` في الاستمارات متعددة الدفعات (${formatNumber(batches.length)} دفعة: ${formatNumber(completedBatchesCount)} مكتملة • ${formatNumber(inProgressBatchesCount)} جارية) لا يُحتسب كامل الوزن في إنجاز المشروع إلا بعد إغلاق البند بالكامل بعد آخر دفعة.`
                : ' يُحتسب كامل وزن الاستمارة في نسبة إنجاز المشروع فور اعتمادها.'}
            </p>
            {isMultiBatchMode && canEdit && (
              <button
                type="button"
                className={isItemClosed ? 'fe-btn fe-btn--outline fe-btn--lg-full' : 'fe-btn fe-btn--primary fe-btn--lg-full'}
                disabled={saving}
                onClick={onToggleCloseFullItem}
              >
                {isItemClosed
                  ? 'إعادة فتح البند للمتابعة'
                  : `إغلاق بند ${shortItemName} بالكامل (اعتماد الوزن ${formatWeightPercent(form.weight)})`}
              </button>
            )}
          </div>
        </details>

        {/* Ownership, Lock & Rafid Transfer */}
        <details className="fe-drawer-section" open={Boolean(submission)}>
          <summary className="fe-drawer-summary">
            <span>
              ملكية الاستمارة وتحويلها{' '}
              {submission?.ownerName ? `(${submission.ownerName})` : ''}
            </span>
          </summary>
          <div className="fe-drawer-section-body">
            <p className="fe-drawer-note">
              {submission?.isLocked
                ? `🔒 معتمدة ومقفولة${submission.ownerName ? ` • ${submission.ownerName}` : ''}`
                : submission?.ownerUserId
                  ? `📝 مسودة قيد العمل • ${submission.ownerName || submission.createdByName}`
                  : '🟢 متاحة — تُستلم تلقائيًا باسمك عند أول حفظ تعديل.'}
            </p>

            {ownershipNotice && <p className="fe-banner-success" role="status">{ownershipNotice}</p>}
            {ownershipError && <p className="field-error" role="alert">{ownershipError}</p>}

            {submission && (
              <div className="fe-drawer-ownership-actions">
                {submission.status === 'completed' && (
                  <button
                    type="button"
                    className={submission.rafidTransferredAt ? 'fe-btn fe-btn--outline' : 'fe-btn fe-btn--primary'}
                    disabled={ownershipBusy}
                    onClick={() =>
                      void onRunOwnershipAction(
                        'rafid',
                        { transferred: !submission.rafidTransferredAt },
                        submission.rafidTransferredAt
                          ? 'تم إلغاء تأشير النقل إلى رافد.'
                          : '✓ تم تأشير الاستمارة كـ «تم النقل إلى رافد».',
                      )
                    }
                  >
                    {submission.rafidTransferredAt ? 'إلغاء تأشير رافد' : '✓ تأشير: تم النقل إلى رافد'}
                  </button>
                )}

                {submission.isLocked && submission.canManageOwnership && (
                  <button
                    type="button"
                    className="fe-btn fe-btn--outline"
                    disabled={ownershipBusy}
                    onClick={() =>
                      void onRunOwnershipAction('unlock', {}, 'تم فك قفل الاستمارة وإعادتها إلى حالة مسودة للتعديل.')
                    }
                  >
                    🔓 فك قفل الاستمارة
                  </button>
                )}

                {submission.canReleaseOwnership && (
                  <button
                    type="button"
                    className="fe-btn fe-btn--outline"
                    disabled={ownershipBusy}
                    onClick={() =>
                      void onRunOwnershipAction('release', {}, 'تمت إتاحة الاستمارة لاستلامها من أي مشرف عند الحفظ.')
                    }
                  >
                    إتاحة الاستمارة لبقية المشرفين
                  </button>
                )}

                {submission.canManageOwnership && project.supervisors.length > 0 && (
                  <div className="fe-transfer-row">
                    <select
                      aria-label="اختيار المشرف الجديد لتحويل الملكية"
                      value={transferTargetId}
                      disabled={ownershipBusy}
                      onChange={(e) => onChangeTransferTarget(e.target.value)}
                    >
                      {project.supervisors.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="fe-btn fe-btn--outline"
                      disabled={ownershipBusy || !transferTargetId}
                      onClick={() =>
                        void onRunOwnershipAction(
                          'transfer',
                          { newOwnerId: transferTargetId },
                          'تم تحويل ملكية الاستمارة بنجاح.',
                        )
                      }
                    >
                      تحويل الملكية
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </details>

        {/* Header Metadata Fields */}
        <details className="fe-drawer-section">
          <summary className="fe-drawer-summary">
            <span>بيانات الترويسة والتواريخ والزيارة</span>
          </summary>
          <div className="fe-drawer-section-body">
            <div className="fe-meta-grid">
              <label className="fe-field">
                <span>تاريخ الدفعة / الزيارة</span>
                <input
                  type="date"
                  value={activeBatch.date || v17.visitDate || ''}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateBatchDate(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>نطاق / وصف الدفعة</span>
                <input
                  type="text"
                  maxLength={160}
                  placeholder="مثال: القواعد الشمالية والرقاب"
                  value={activeBatch.description ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateBatchDescription(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>بداية المرحلة</span>
                <input
                  type="date"
                  value={stageStartDate}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateStageStartDate(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>نهاية المرحلة</span>
                <input
                  type="date"
                  value={stageEndDate}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateStageEndDate(e.target.value)}
                />
              </label>
              {form.hasStageNumberField && (
                <label className="fe-field">
                  <span>رقم المرحلة</span>
                  <input
                    type="text"
                    value={v17.stageNumber ?? ''}
                    placeholder="مثال: 1"
                    disabled={!canEdit}
                    onChange={(e) => onUpdateStageNumber(e.target.value)}
                  />
                </label>
              )}
              <label className="fe-field">
                <span>رقم المشروع (للترويسة)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={v17.projectCode ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateProjectCode(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>اسم المشرف الميداني</span>
                <input
                  type="text"
                  value={activeBatchSupervisor}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateSupervisorName(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>اسم مدير المشاريع (للاعتماد)</span>
                <input
                  type="text"
                  placeholder="مثال: م. فهد السبيعي"
                  value={v17.managerName ?? ''}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateManagerName(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>وصف المرحلة / النطاق</span>
                <input
                  type="text"
                  placeholder={form.portalStageName}
                  value={stageName}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateStageName(e.target.value)}
                />
              </label>
              <label className="fe-field">
                <span>وصف إضافي للنسخة (اختياري)</span>
                <input
                  type="text"
                  placeholder="مثال: الدور الأرضي أو البيارة الشرقية"
                  value={title}
                  disabled={!canEdit}
                  onChange={(e) => onUpdateTitle(e.target.value)}
                />
              </label>
              {visits.length > 0 && (
                <label className="fe-field">
                  <span>ربط بزيارة ميدانية</span>
                  <select
                    value={visitId}
                    disabled={!canEdit}
                    onChange={(e) => onUpdateVisitId(e.target.value)}
                  >
                    <option value="">بدون ربط بزيارة</option>
                    {visits.map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatSaudiDateTime(v.occurredAt)} — {v.notes?.slice(0, 35) || 'زيارة ميدانية'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        </details>

        {/* Soft Delete Form Action */}
        {submission && !submission.isLocked && submission.canDelete !== false && (
          <div className="fe-drawer-danger-zone">
            <button
              type="button"
              className="fe-btn fe-btn--danger-ghost fe-btn--lg-full"
              disabled={archiving}
              onClick={() => {
                onClose()
                onRequestDelete()
              }}
            >
              <Icon name="trash" />
              <span>{archiving ? 'جارٍ الحذف…' : 'حذف الاستمارة المعبّأة (نقل لسلة المحذوفات)'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
