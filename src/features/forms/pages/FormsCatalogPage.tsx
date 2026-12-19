import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { engineeringFormCategories } from '../../../../shared/engineeringFormsCatalog'
import type { FormTemplateSummary, ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { filterFormTemplates, submissionStatusLabels } from '../domain/formsEngine'

const CORE_FALLBACK_CODES = ['F01', 'F08', 'F16', 'F25']
const VALID_CATEGORIES = new Set(engineeringFormCategories.map((c) => c.code))

export function FormsCatalogPage({
  project,
  catalog,
  onRefresh,
}: {
  project: ProjectRecord
  catalog: ProjectFormsCatalogResponse
  onRefresh: () => void
}) {
  const [searchParams] = useSearchParams()
  const requestedCategory = searchParams.get('category') ?? ''
  const [query, setQuery] = useState('')
  const [categoryCode, setCategoryCode] = useState<string>(() =>
    VALID_CATEGORIES.has(requestedCategory as never) ? requestedCategory : 'all',
  )
  const [showHidden, setShowHidden] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    if (requestedCategory && VALID_CATEGORIES.has(requestedCategory as never)) {
      setCategoryCode(requestedCategory)
    }
  }, [requestedCategory])

  useEffect(() => {
    document.title = `الاستمارات الهندسية — ${project.name} | مساجد`
  }, [project.name])

  const base = `/projects/${encodeURIComponent(project.id)}`
  const hiddenCount = catalog.templates.filter((t) => t.hiddenInProject).length
  const visibleTemplates = filterFormTemplates(catalog.templates, { query, categoryCode, showHidden })

  // Compute real per-template completed & draft counts from project submissions
  const statsByTemplate = new Map<string, { completed: number; draft: number; total: number }>()
  for (const sub of catalog.submissions) {
    const entry = statsByTemplate.get(sub.templateId) ?? { completed: 0, draft: 0, total: 0 }
    entry.total += 1
    if (sub.status === 'completed') entry.completed += 1
    else entry.draft += 1
    statsByTemplate.set(sub.templateId, entry)
  }

  // "الأكثر استخدامًا في هذا المشروع": real used templates in this mosque (or core foundational templates if none yet)
  const usedTemplates = catalog.templates
    .filter((t) => !t.hiddenInProject && (statsByTemplate.get(t.id)?.total ?? t.submissionCount) > 0)
    .sort((a, b) => (statsByTemplate.get(b.id)?.total ?? b.submissionCount) - (statsByTemplate.get(a.id)?.total ?? a.submissionCount))
    .slice(0, 4)

  const frequentTemplates =
    usedTemplates.length > 0
      ? usedTemplates
      : CORE_FALLBACK_CODES
          .map((code) => catalog.templates.find((t) => t.code === code && !t.hiddenInProject))
          .filter((t): t is FormTemplateSummary => Boolean(t))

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

  function renderTemplateStatusBadges(tmpl: FormTemplateSummary) {
    const st = statsByTemplate.get(tmpl.id)
    const completed = st?.completed ?? 0
    const draft = st?.draft ?? 0
    const total = st?.total ?? tmpl.submissionCount
    if (total === 0) {
      return <span className="status-pill status-pill--neutral">لم تُعبّأ</span>
    }
    return (
      <>
        {completed > 0 && (
          <span className="status-pill status-pill--done">
            مكتملة ({formatNumber(completed)})
          </span>
        )}
        {draft > 0 && (
          <span className="status-pill status-pill--amber">
            مسودة ({formatNumber(draft)})
          </span>
        )}
        {completed === 0 && draft === 0 && total > 0 && (
          <span className="status-pill status-pill--done">
            معبّأة ({formatNumber(total)})
          </span>
        )}
      </>
    )
  }

  return (
    <div className="field-stack">
      <header className="field-page-header">
        <div>
          <p className="eyebrow">{project.mosqueName} · {project.name}</p>
          <h1>الاستمارات الهندسية ({formatNumber(catalog.templates.length)})</h1>
          <p className="page-intro">
            الاستمارات الـ 41 مصنّفة حسب المراحل الإنشائية مع التصوير الفوري قبل الحفظ وتكرار الأقسام حسب السياق.
          </p>
        </div>
      </header>

      {/* Most Used / Core Forms Quick Strip */}
      {frequentTemplates.length > 0 && (
        <section className="frequent-forms-strip" aria-labelledby="frequent-forms-title">
          <div className="field-item-head">
            <div>
              <h2 id="frequent-forms-title">الأكثر استخدامًا في هذا المشروع</h2>
              <p className="muted-line" style={{ margin: 0 }}>
                {usedTemplates.length > 0
                  ? 'أكثر الاستمارات التي تم تعبئتها واستخدامها في هذا المسجد.'
                  : 'أبرز الاستمارات الهندسية الميدانية الأساسية للبدء السريع في هذا المشروع.'}
              </p>
            </div>
          </div>
          <div className="frequent-forms-grid">
            {frequentTemplates.map((tmpl) => (
              <Link
                key={tmpl.id}
                className="frequent-form-chip"
                to={`${base}/forms/templates/${encodeURIComponent(tmpl.id)}/new`}
              >
                <div className="frequent-form-chip-head">
                  <span className="form-code-badge" dir="ltr">{tmpl.code}</span>
                  {renderTemplateStatusBadges(tmpl)}
                </div>
                <strong>{tmpl.title}</strong>
                <span className="muted-line" style={{ margin: 0, fontSize: '0.78rem' }}>{tmpl.categoryLabel}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Filled Forms Section (or guided empty card) */}
      <section className="detail-panel field-stack" aria-labelledby="filled-forms-title">
        <h2 id="filled-forms-title">الاستمارات المعبّأة في المشروع ({formatNumber(catalog.submissions.length)})</h2>
        {catalog.submissions.length > 0 ? (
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
                    <span className={`status-pill ${sub.status === 'completed' ? 'status-pill--done' : 'status-pill--neutral'}`}>
                      <Icon name={sub.status === 'completed' ? 'check' : 'clock'} />
                      {submissionStatusLabels[sub.status]}
                    </span>
                    <span className="meta-chip">إصدار {formatNumber(sub.templateVersion)}</span>
                    <span className="meta-chip">صور: {formatNumber(sub.attachmentCount)}</span>
                  </div>
                  <Link className="button-secondary compact-btn" to={`${base}/forms/submissions/${encodeURIComponent(sub.id)}`}>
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
        ) : (
          <EmptyState title="لم تُعبّأ استمارات هندسية بعد في هذا المشروع">
            <p>توثّق الاستمارات الـ 41 استلام الأعمال الإنشائية والمعمارية والكهروميكانيكية بالصور والتوقيع الرسمي.</p>
            {project.assigned && frequentTemplates[0] && (
              <Link
                className="button-link compact-btn"
                to={`${base}/forms/templates/${encodeURIComponent(frequentTemplates[0].id)}/new`}
              >
                بدء تعبئة أول استمارة ({frequentTemplates[0].code})
              </Link>
            )}
          </EmptyState>
        )}
      </section>

      {/* Categorized 41 Forms Catalog with Stage Tabs & Instant Arabic Search */}
      <section className="detail-panel field-stack" aria-labelledby="forms-catalog-title">
        <div className="field-item-head">
          <h2 id="forms-catalog-title">دليل الاستمارات الهندسية حسب المراحل</h2>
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

        <div className="filter-bar filter-pills" role="tablist" aria-label="تصفية حسب المرحلة الإنشائية">
          <button
            type="button"
            role="tab"
            className="filter-btn"
            aria-selected={categoryCode === 'all'}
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
                role="tab"
                className="filter-btn"
                aria-selected={categoryCode === cat.code}
                onClick={() => setCategoryCode(cat.code)}
              >
                {cat.label} ({formatNumber(count)})
              </button>
            )
          })}
        </div>

        {actionError && <p className="field-error" role="alert">{actionError}</p>}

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
                    {renderTemplateStatusBadges(tmpl)}
                    {tmpl.hiddenInProject && <span className="status-pill status-pill--neutral">مخفية في المشروع</span>}
                  </div>
                  <span className="meta-chip">{tmpl.categoryLabel}</span>
                </div>

                <h3 className="field-item-title">{tmpl.title}</h3>
                {tmpl.description && <p className="field-item-notes">{tmpl.description}</p>}

                <div className="dimension-chips">
                  <span className="meta-chip">أقسام: {formatNumber(tmpl.sectionCount)}</span>
                  <span className="meta-chip">بنود: {formatNumber(tmpl.fieldCount)}</span>
                  <span className="meta-chip">إصدار {formatNumber(tmpl.activeVersion)}</span>
                  {tmpl.hasRepeatableSections && <span className="meta-chip">متكرر حسب السياق</span>}
                </div>

                <div className="form-actions" style={{ marginBlockStart: 'auto' }}>
                  <Link
                    className="button-secondary compact-btn"
                    to={`${base}/forms/templates/${encodeURIComponent(tmpl.id)}/new`}
                  >
                    {project.assigned ? 'تعبئة استمارة جديدة' : 'استعراض القالب'}
                  </Link>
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
            <p>جرّب تعديل كلمة البحث أو اختيار مرحلة إنشائية أخرى.</p>
            {(query || categoryCode !== 'all') && (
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
