import { useState } from 'react'
import { Link } from 'react-router'
import { engineeringFormCategories } from '../../../../shared/engineeringFormsCatalog'
import type { FormTemplateSummary, ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { filterFormTemplates, submissionStatusLabels } from '../domain/formsEngine'

export function FormsCatalogPage({
  project,
  catalog,
  onRefresh,
}: {
  project: ProjectRecord
  catalog: ProjectFormsCatalogResponse
  onRefresh: () => void
}) {
  const [query, setQuery] = useState('')
  const [categoryCode, setCategoryCode] = useState<string>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  const base = `/projects/${encodeURIComponent(project.id)}`
  const hiddenCount = catalog.templates.filter((t) => t.hiddenInProject).length
  const visibleTemplates = filterFormTemplates(catalog.templates, { query, categoryCode, showHidden })

  async function toggleTemplateVisibility(tmpl: FormTemplateSummary) {
    setBusyId(tmpl.id)
    setActionError('')
    try {
      const detail = await api<{ customization: { hiddenSectionKeys: string[]; sectionOrder: string[]; hiddenFieldKeys: string[]; fieldLabelOverrides: Record<string, string>; customFields: unknown[] } | null }>(
        `projects/${encodeURIComponent(project.id)}/forms/templates/${encodeURIComponent(tmpl.id)}`,
      )
      const prev = detail.customization
      await api(
        `projects/${encodeURIComponent(project.id)}/forms/templates/${encodeURIComponent(tmpl.id)}/customization`,
        'PUT',
        {
          hidden: !tmpl.hiddenInProject,
          hiddenSectionKeys: prev?.hiddenSectionKeys ?? [],
          sectionOrder: prev?.sectionOrder ?? [],
          hiddenFieldKeys: prev?.hiddenFieldKeys ?? [],
          fieldLabelOverrides: prev?.fieldLabelOverrides ?? {},
          customFields: prev?.customFields ?? [],
        },
      )
      onRefresh()
    } catch (err) {
      setActionError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="field-stack">
      <Link className="back-link" to={base}>
        <Icon name="arrow" />
        العودة إلى المشروع
      </Link>

      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>الاستمارات الهندسية ({formatNumber(catalog.templates.length)})</h1>
          <p className="page-intro">
            فهرس الاستمارات الهندسية الموحّد للمشروع مع دعم الإصدارات وتكرار الأقسام حسب السياق والتصوير المستقل لكل بند.
          </p>
        </div>
        {!project.assigned && <span className="status-pill status-pill--readonly">للقراءة فقط</span>}
      </header>

      <nav className="field-subnav" aria-label="التنقل داخل المشروع">
        <Link className="button-secondary compact-btn" to={`${base}/daily-followup`}>المتابعة اليومية</Link>
        <Link className="button-secondary compact-btn" to={`${base}/quantities`}>المقاسات والكميات</Link>
        <Link className="button-secondary compact-btn" to={`${base}/costs`}>التكاليف والمقارنة</Link>
      </nav>

      {catalog.submissions.length > 0 && (
        <section className="detail-panel field-stack" aria-labelledby="filled-forms-title">
          <h2 id="filled-forms-title">الاستمارات المعبّأة في المشروع ({formatNumber(catalog.submissions.length)})</h2>
          <div className="field-stack">
            {catalog.submissions.map((sub) => (
              <article
                key={sub.id}
                className="field-item-card"
                aria-label={`${sub.templateCode} ${sub.templateTitle}${sub.title ? ` — ${sub.title}` : ''}`}
              >
                <div className="field-item-head">
                  <div className="field-item-badges">
                    <span className="form-code-badge" dir="ltr">{sub.templateCode}</span>
                    <span className={`status-pill status-pill--${sub.status}`}>
                      <Icon name={sub.status === 'completed' ? 'check' : 'clock'} />
                      {submissionStatusLabels[sub.status]}
                    </span>
                    <span className="meta-chip">إصدار {formatNumber(sub.templateVersion)}</span>
                    <span className="meta-chip">صور: {formatNumber(sub.attachmentCount)}</span>
                  </div>
                  <Link className="button-link compact-btn" to={`${base}/forms/submissions/${encodeURIComponent(sub.id)}`}>
                    {sub.canEdit ? 'فتح واستكمال' : 'عرض الاستمارة'}
                  </Link>
                </div>
                <h3 className="field-item-title">
                  {sub.templateTitle}
                  {sub.title ? ` — ${sub.title}` : ''}
                </h3>
                {sub.stageName && <p className="field-item-notes">المرحلة / النطاق: {sub.stageName}</p>}
                <div className="field-item-meta">
                  <span>المنشئ: <strong>{sub.createdByName}</strong></span>
                  <span>آخر تحديث: {formatSaudiDateTime(sub.updatedAt)}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="detail-panel field-stack" aria-labelledby="forms-catalog-title">
        <div className="field-item-head">
          <h2 id="forms-catalog-title">كتالوج الاستمارات الهندسية</h2>
          {hiddenCount > 0 && (
            <label className="check-row" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
              />
              <span>إظهار الاستمارات المخفية في هذا المشروع ({formatNumber(hiddenCount)})</span>
            </label>
          )}
        </div>

        <div className="search-wrap" style={{ maxWidth: '34rem' }}>
          <Icon name="search" className="search-icon" />
          <input
            type="search"
            aria-label="ابحث في الاستمارات الهندسية"
            placeholder="ابحث بالرقم أو الرمز (مثل F08) أو اسم الاستمارة (مثل اللياسة، الكهرباء، الأعمدة)…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="filter-bar" role="group" aria-label="تصفية حسب التصنيف الهندسي">
          <button
            type="button"
            className="filter-btn"
            aria-pressed={categoryCode === 'all'}
            onClick={() => setCategoryCode('all')}
          >
            الكل ({formatNumber(catalog.templates.filter((t) => showHidden || !t.hiddenInProject).length)})
          </button>
          {engineeringFormCategories.map((cat) => {
            const count = catalog.templates.filter(
              (t) => t.categoryCode === cat.code && (showHidden || !t.hiddenInProject),
            ).length
            return (
              <button
                key={cat.code}
                type="button"
                className="filter-btn"
                aria-pressed={categoryCode === cat.code}
                onClick={() => setCategoryCode(cat.code)}
              >
                {cat.label} ({formatNumber(count)})
              </button>
            )
          })}
        </div>

        {actionError && <p role="alert">{actionError}</p>}

        {visibleTemplates.length > 0 ? (
          <div className="forms-grid">
            {visibleTemplates.map((tmpl) => (
              <article
                key={tmpl.id}
                className={`form-template-card${tmpl.hiddenInProject ? ' form-template-card--hidden' : ''}`}
                aria-label={`${tmpl.code} — ${tmpl.title}`}
              >
                <div className="form-template-head">
                  <div className="field-item-badges">
                    <span className="form-code-badge" dir="ltr">{tmpl.code}</span>
                    <span className="meta-chip">{tmpl.categoryLabel}</span>
                    {tmpl.hiddenInProject && <span className="status-pill status-pill--hidden-tag">مخفية في المشروع</span>}
                  </div>
                  <span className="meta-chip">إصدار {formatNumber(tmpl.activeVersion)}</span>
                </div>

                <h3 className="field-item-title">{tmpl.title}</h3>
                {tmpl.description && <p className="field-item-notes">{tmpl.description}</p>}

                <div className="dimension-chips">
                  <span className="meta-chip">أقسام: {formatNumber(tmpl.sectionCount)}</span>
                  <span className="meta-chip">بنود: {formatNumber(tmpl.fieldCount)}</span>
                  {tmpl.hasRepeatableSections && <span className="meta-chip">متكرر حسب السياق</span>}
                  {tmpl.submissionCount > 0 && (
                    <span className="meta-chip">
                      <strong>معبّأة: {formatNumber(tmpl.submissionCount)}</strong>
                    </span>
                  )}
                </div>

                <div className="form-actions" style={{ marginBlockStart: 'auto' }}>
                  {project.assigned && (
                    <Link
                      className="button-link compact-btn"
                      to={`${base}/forms/templates/${encodeURIComponent(tmpl.id)}/new`}
                    >
                      تعبئة استمارة جديدة
                    </Link>
                  )}
                  {!project.assigned && (
                    <Link
                      className="button-secondary compact-btn"
                      to={`${base}/forms/templates/${encodeURIComponent(tmpl.id)}/new`}
                    >
                      استعراض القالب
                    </Link>
                  )}
                  {catalog.canManageCustomization && (
                    <button
                      type="button"
                      className="button-secondary compact-btn"
                      disabled={busyId === tmpl.id}
                      onClick={() => void toggleTemplateVisibility(tmpl)}
                    >
                      {tmpl.hiddenInProject ? 'إظهار في المشروع' : 'إخفاء'}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="لا توجد استمارات مطابقة للبحث">
            <p>جرّب تعديل كلمة البحث أو اختيار تصنيف آخر.</p>
            {query && (
              <button type="button" className="button-secondary" onClick={() => { setQuery(''); setCategoryCode('all') }}>
                مسح التصفية
              </button>
            )}
          </EmptyState>
        )}
      </section>
    </div>
  )
}
