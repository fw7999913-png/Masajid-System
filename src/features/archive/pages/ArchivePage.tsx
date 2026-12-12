// Organized Project Archiving (ZIP download) & Incremental PC Sync guide page.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ProjectArchiveSummary } from '../../../../shared/archive'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { copyTextToClipboard } from '../../../shared/lib/whatsappSummary'
import { downloadReportFile } from '../../reports/lib/downloadReport'

export function ArchivePage({
  project,
  summary,
}: {
  project: ProjectRecord
  summary: ProjectArchiveSummary
}) {
  const base = `/projects/${encodeURIComponent(project.id)}`
  const [downloading, setDownloading] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = `الأرشفة والمزامنة — ${project.name} | مساجد`
  }, [project.name])

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:5173'
  const syncCommand = `npm run sync:pc -- --url ${origin} --dir ./أرشيف-المساجد --project ${project.id}`
  const syncAllCommand = `npm run sync:pc -- --url ${origin} --dir ./أرشيف-المساجد`

  async function handleDownloadZip() {
    setDownloading(true)
    setError('')
    setNotice('')
    try {
      await downloadReportFile(
        `projects/${encodeURIComponent(project.id)}/archive.zip`,
        `أرشيف-${project.id.slice(0, 8)}.zip`,
      )
      setNotice('تم تنزيل حزمة أرشيف المشروع الكاملة (ZIP) بنجاح.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  async function handleCopyCmd(cmd: string) {
    const ok = await copyTextToClipboard(cmd)
    if (ok) setNotice('تم نسخ أمر المزامنة بنجاح.')
    else setError('تعذّر النسخ تلقائيًا؛ يمكنك تحديد الأمر ونسخه يدويًا.')
  }

  return (
    <div className="page-stack">
      <div className="subpage-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>الأرشفة والمزامنة مع الكمبيوتر</h1>
        </div>
        <Link className="button-secondary compact-btn" to={base}>
          العودة للمشروع
        </Link>
      </div>

      {notice && <p className="success-banner" role="status">{notice}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}

      <section className="detail-panel" aria-labelledby="zip-archive-title">
        <p className="eyebrow">أرشيف فوري من المتصفح</p>
        <h2 id="zip-archive-title">حزمة أرشيف المشروع الكاملة (ZIP)</h2>
        <p className="muted-line">
          تُجمع جميع تقارير المشروع الرسمية (PDF وExcel) والصور المرفقة وفهرس <code>manifest.json</code> داخل ملف مضغوط واحد منظم بالمجلدات الجاهزة للحفظ على Windows وmacOS.
        </p>

        <div className="archive-stats-grid">
          <div className="stat-box">
            <span>الزيارات</span>
            <strong>{formatNumber(summary.visitCount)}</strong>
          </div>
          <div className="stat-box">
            <span>الاستمارات المعبّأة</span>
            <strong>{formatNumber(summary.formSubmissionCount)}</strong>
          </div>
          <div className="stat-box">
            <span>العيوب (مفتوحة / مغلقة)</span>
            <strong>{formatNumber(summary.openDefectsCount)} / {formatNumber(summary.resolvedDefectsCount)}</strong>
          </div>
          <div className="stat-box">
            <span>الصور المرفقة</span>
            <strong>{formatNumber(summary.photoCount)}</strong>
          </div>
          <div className="stat-box">
            <span>إجمالي الملفات المتوقعة</span>
            <strong>{formatNumber(summary.estimatedFileCount)}</strong>
          </div>
        </div>

        <p className="muted-line">
          آخر تحديث للمشروع:{' '}
          <strong>{summary.lastUpdatedAt ? formatSaudiDateTime(summary.lastUpdatedAt) : 'لا توجد تحديثات مسجلة بعد'}</strong>
        </p>

        <ul className="archive-tree-list">
          <li><code>00-ملخص-المشروع/</code> — التقرير الشامل (PDF + Excel) وفهرس <code>manifest.json</code></li>
          <li><code>01-المتابعة-اليومية/</code> — تقرير الزيارات والملاحظات (PDF + Excel)</li>
          <li><code>02-الاستمارات-الهندسية/</code> — ملف PDF وExcel لكل استمارة معبّأة</li>
          <li><code>03-المقاسات-والتكاليف/</code> — تقرير حصر الكميات والمقارنة المالية (PDF + Excel)</li>
          <li><code>04-العيوب-والملاحظات-المفتوحة/</code> — تقرير العيوب للمقاول (PDF بصور قبل/بعد ودون تكاليف)</li>
          <li><code>05-الصور-والمرفقات/</code> — الصور مرتبة حسب الزيارة والاستمارة والسياق والبند (قبل/بعد)</li>
        </ul>

        <div className="button-row">
          <button
            type="button"
            className="button-link"
            disabled={downloading}
            onClick={() => void handleDownloadZip()}
          >
            <Icon name="archive" />
            <span>{downloading ? 'جارٍ تجهيز الأرشيف…' : 'تنزيل أرشيف المشروع الكامل (ZIP)'}</span>
          </button>
        </div>
      </section>

      <section className="detail-panel" aria-labelledby="pc-sync-title">
        <p className="eyebrow">مزامنة تزايدية للكمبيوتر</p>
        <h2 id="pc-sync-title">أداة المزامنة المحلية التلقائية (<code>npm run sync:pc</code>)</h2>
        <p className="muted-line">
          تسحب الأداة تلقائيًا الملفات والتقارير والصور <strong>الجديدة أو المحدّثة فقط</strong> إلى مجلد على جهاز الكمبيوتر، وتحفظ حالة المزامنة في <code>.masajid-sync-state.json</code> لمنع تكرار التنزيل، مع عزل تام لمساجد ومشاريع كل مشرف.
        </p>

        <div className="sync-cmd-box">
          <p className="muted-line"><strong>لمزامنة هذا المشروع فقط:</strong></p>
          <pre className="cmd-pre" dir="ltr"><code>{syncCommand}</code></pre>
          <button type="button" className="button-secondary compact-btn" onClick={() => void handleCopyCmd(syncCommand)}>
            <Icon name="copy" />
            <span>نسخ أمر مزامنة هذا المشروع</span>
          </button>
        </div>

        <div className="sync-cmd-box">
          <p className="muted-line"><strong>لمزامنة جميع مشاريعك المكلّف بها:</strong></p>
          <pre className="cmd-pre" dir="ltr"><code>{syncAllCommand}</code></pre>
          <button type="button" className="button-secondary compact-btn" onClick={() => void handleCopyCmd(syncAllCommand)}>
            <Icon name="copy" />
            <span>نسخ أمر مزامنة مشاريعي</span>
          </button>
        </div>
      </section>
    </div>
  )
}
