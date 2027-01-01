// Live Rafid Export Basket Panel (sticky left column on Desktop + Bottom Sheet on Mobile, 0 emojis).
import type { RafidBasketPlan, SharedPhotoMode } from '../../../../shared/rafidSorting'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  IconAlert,
  IconCheck,
  IconCheckCircle,
  IconCopy,
  IconDownload,
  IconFileText,
  IconFolder,
  IconPackage,
  IconShieldCheck,
  IconStar,
} from './RafidStationIcons'

export interface RafidBasketPanelProps {
  plan: RafidBasketPlan
  sharedMode: SharedPhotoMode
  starredOnly: boolean
  busyAction: '' | 'zip' | 'pdf' | 'mark'
  postExportPromptOpen: boolean
  onChangeSharedMode: (mode: SharedPhotoMode) => void
  onChangeStarredOnly: (starredOnly: boolean) => void
  onJumpToSortingDesk: () => void
  onDownloadZip: () => void
  onDownloadPdf: () => void
  onCopySummary: () => void
  onMarkSelectedExported: () => void
  onDismissPostExportPrompt: () => void
}

export function RafidBasketPanel({
  plan,
  sharedMode,
  starredOnly,
  busyAction,
  postExportPromptOpen,
  onChangeSharedMode,
  onChangeStarredOnly,
  onJumpToSortingDesk,
  onDownloadZip,
  onDownloadPdf,
  onCopySummary,
  onMarkSelectedExported,
  onDismissPostExportPrompt,
}: RafidBasketPanelProps) {
  const hasVisits = plan.selectedVisitIds.length > 0
  const hasExportableContent = plan.totalExportFiles > 0 || plan.folders.length > 0

  return (
    <div className="rs-basket" aria-label="سلة تجهيز رافد الحية">
      <div className="rs-basket-head">
        <div className="rs-basket-title">
          <span className="rs-basket-icon">
            <IconPackage size={18} />
          </span>
          <div>
            <h2>سلة رافد الحية</h2>
            <p className="rs-basket-sub">
              {hasVisits
                ? `${formatNumber(plan.selectedVisitIds.length)} زيارات محددة • ${formatNumber(plan.totalExportFiles)} ملف بالحزمة`
                : 'حدّد زيارة أو أكثر من السجل لتجهيز الحزمة'}
            </p>
          </div>
        </div>
      </div>

      {/* Smart Unsorted Warning Banner */}
      {hasVisits && plan.pendingUnsortedCount > 0 && (
        <div className="rs-alert-banner" role="status">
          <div className="rs-alert-body">
            <IconAlert size={17} />
            <span>
              توجد <strong>{formatNumber(plan.pendingUnsortedCount)}</strong> صور بانتظار الفرز (أو في لقطات سريعة) ضمن الزيارات المحددة.
            </span>
          </div>
          <button
            type="button"
            className="rs-alert-action"
            onClick={onJumpToSortingDesk}
          >
            افرزها الآن
          </button>
        </div>
      )}

      {/* Green Reassurance Pill: Internal Excluded Automatically */}
      <div className="rs-reassurance-pill">
        <IconShieldCheck size={16} />
        <span>
          تم استبعاد <strong>{formatNumber(plan.internalExcludedCount)}</strong> صور وملاحظات داخلية تلقائيًا (حماية رافد 100%)
        </span>
      </div>

      {/* Shared Photos Distribution Mode */}
      <div className="rs-control-group">
        <span className="rs-control-label">توزيع الصور المشتركة في أكثر من قسم:</span>
        <div className="rs-segmented" role="group" aria-label="توزيع الصور المشتركة">
          <button
            type="button"
            className={`rs-seg-btn${sharedMode === 'duplicate' ? ' is-active' : ''}`}
            aria-pressed={sharedMode === 'duplicate'}
            onClick={() => onChangeSharedMode('duplicate')}
          >
            نسخ في كل مجلد قسم
          </button>
          <button
            type="button"
            className={`rs-seg-btn${sharedMode === 'primary_only' ? ' is-active' : ''}`}
            aria-pressed={sharedMode === 'primary_only'}
            onClick={() => onChangeSharedMode('primary_only')}
          >
            مرة واحدة في القسم الرئيسي فقط
          </button>
        </div>
      </div>

      {/* Photo Filter: All vs Starred Only */}
      <div className="rs-control-group">
        <span className="rs-control-label">تصفية الصور المضمّنة:</span>
        <div className="rs-segmented" role="group" aria-label="تصفية الصور">
          <button
            type="button"
            className={`rs-seg-btn${!starredOnly ? ' is-active' : ''}`}
            aria-pressed={!starredOnly}
            onClick={() => onChangeStarredOnly(false)}
          >
            جميع الصور الجاهزة ({formatNumber(plan.uniqueExportPhotos)})
          </button>
          <button
            type="button"
            className={`rs-seg-btn${starredOnly ? ' is-active' : ''}`}
            aria-pressed={starredOnly}
            onClick={() => onChangeStarredOnly(true)}
          >
            <IconStar size={14} filled={starredOnly} />
            <span>المميزة بنجمة فقط ({formatNumber(plan.starredAvailableCount)})</span>
          </button>
        </div>
      </div>

      {/* Live Folder Preview Breakdown */}
      {hasVisits && plan.folders.length > 0 && (
        <div className="rs-folder-preview">
          <div className="rs-folder-preview-head">
            <span>هيكل مجلدات الحزمة ({formatNumber(plan.folders.length)} أقسام)</span>
            <span className="rs-folder-total">{formatNumber(plan.totalExportFiles)} ملف</span>
          </div>
          <div className="rs-folder-chips">
            {plan.folders.map((f) => (
              <span key={f.sectionId} className="rs-folder-chip">
                <IconFolder size={13} />
                <span>{f.folderName}</span>
                <strong>{formatNumber(f.photos.length)}</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Deduplicated Merged Summary Text Preview */}
      {hasVisits && (
        <div className="rs-summary-box">
          <div className="rs-summary-head">
            <span>الملخص النصي المدمج (بدون تكرار)</span>
            <button
              type="button"
              className="rs-inline-copy-btn"
              onClick={onCopySummary}
            >
              <IconCopy size={14} />
              <span>نسخ</span>
            </button>
          </div>
          <pre className="rs-summary-pre">{plan.mergedSummaryText}</pre>
        </div>
      )}

      {/* Three Primary Export Buttons */}
      <div className="rs-export-actions">
        <button
          type="button"
          className="rs-btn rs-btn--primary"
          disabled={!hasVisits || !hasExportableContent || busyAction !== ''}
          onClick={onDownloadZip}
        >
          <IconDownload size={17} />
          <span>{busyAction === 'zip' ? 'جارٍ تجهيز ZIP...' : 'تحميل ZIP لرافد'}</span>
        </button>

        <button
          type="button"
          className="rs-btn rs-btn--mint"
          disabled={!hasVisits || !hasExportableContent || busyAction !== ''}
          onClick={onDownloadPdf}
        >
          <IconFileText size={17} />
          <span>{busyAction === 'pdf' ? 'جارٍ إنشاء PDF...' : 'تقرير PDF مصوّر (A4)'}</span>
        </button>

        <button
          type="button"
          className="rs-btn rs-btn--outline"
          disabled={!hasVisits}
          onClick={onCopySummary}
        >
          <IconCopy size={16} />
          <span>نسخ ملخص رافد</span>
        </button>
      </div>

      {/* Gentle Post-Download Prompt */}
      {postExportPromptOpen && hasVisits && (
        <div className="rs-post-export-prompt" role="status">
          <div className="rs-post-export-text">
            <IconCheckCircle size={17} />
            <span>هل تريد تعليم هذه الزيارات كـ «تم الرفع لرافد»؟</span>
          </div>
          <div className="rs-post-export-btns">
            <button
              type="button"
              className="rs-btn rs-btn--primary rs-btn--sm"
              disabled={busyAction === 'mark'}
              onClick={onMarkSelectedExported}
            >
              <IconCheck size={15} />
              <span>{busyAction === 'mark' ? 'جارٍ التعليم...' : 'نعم، تم الرفع لرافد'}</span>
            </button>
            <button
              type="button"
              className="rs-btn rs-btn--ghost rs-btn--sm"
              onClick={onDismissPostExportPrompt}
            >
              لاحقًا
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
