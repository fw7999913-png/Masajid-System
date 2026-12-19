import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  PORTAL_STAGE_CATEGORIES,
  V17_TOTAL_WEIGHT,
} from '../../../../shared/engineeringFormsCatalog'
import type { FormTemplateSummary, ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  filterResolvedTemplates,
  formatWeightPercent,
  parseInitialStageFilter,
  resolveTemplateSummary,
  type ResolvedTemplateSummary,
  type StageFilterValue,
} from '../domain/v17FormState'

type CardStatusFilter = 'all' | 'not_started' | 'draft' | 'completed'

export function FormsCatalogPage({
  project,
  catalog,
  onRefresh,
}: {
  project: ProjectRecord
  catalog: ProjectFormsCatalogResponse
  onRefresh: () => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedStage = searchParams.get('stage')
  const requestedCategory = searchParams.get('category')

  const [query, setQuery] = useState('')
  const [stageFilter, setStageFilter] = useState<StageFilterValue>(() =>
    parseInitialStageFilter(requestedStage, requestedCategory),
  )
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const next = parseInitialStageFilter(requestedStage, requestedCategory)
    if (requestedStage || requestedCategory) {
      setStageFilter(next)
    }
  }, [requestedStage, requestedCategory])

  useEffect(() => {
    document.title = `الاستمارات الهندسية (41) — ${project.name} | مساجد`
  }, [project.name])

  const base = `/projects/${encodeURIComponent(project.id)}`

  const resolvedTemplates = useMemo<ResolvedTemplateSummary[]>(
    () => catalog.templates.map(resolveTemplateSummary),
    [catalog.templates],
  )

  const hiddenCount = useMemo(
    () => catalog.templates.filter((t) => t.hiddenInProject).length,
    [catalog.templates],
  )

  // Map latest submission + counts per templateId
  const templateActivity = useMemo(() => {
    const map = new Map<
      string,
      {
        latestId: string
        latestStatus: 'draft' | 'completed'
        completedCount: number
        draftCount: number
        totalCount: number
        completedItems: number
        totalItems: number
        updatedAt: string
        attachmentCount: number
        canEdit: boolean
      }
    >()
    for (const sub of catalog.submissions) {
      const existing = map.get(sub.templateId)
      if (!existing) {
        map.set(sub.templateId, {
          latestId: sub.id,
          latestStatus: sub.status,
          completedCount: sub.status === 'completed' ? 1 : 0,
          draftCount: sub.status === 'draft' ? 1 : 0,
          totalCount: 1,
          completedItems: sub.completedItemsCount ?? 0,
          totalItems: sub.totalItemsCount ?? 0,
          updatedAt: sub.updatedAt,
          attachmentCount: sub.attachmentCount,
          canEdit: sub.canEdit,
        })
      } else {
        existing.totalCount += 1
        existing.attachmentCount += sub.attachmentCount
        if (sub.status === 'completed') existing.completedCount += 1
        else existing.draftCount += 1
      }
    }
    return map
  }, [catalog.submissions])

  // Compute overall KPIs (completed forms, drafts, earned engineering weight out of 100%)
  const overview = useMemo(() => {
    let completedTemplates = 0
    let draftTemplates = 0
    let earnedWeight = 0
    let totalPhotos = 0

    for (const item of resolvedTemplates) {
      if (item.template.hiddenInProject) continue
      const act = templateActivity.get(item.template.id)
      if (!act) continue
      totalPhotos += act.attachmentCount
      if (act.completedCount > 0) {
        completedTemplates += 1
        earnedWeight += item.weight
      } else if (act.draftCount > 0) {
        draftTemplates += 1
        const ratio = act.totalItems > 0 ? act.completedItems / act.totalItems : 0.35
        earnedWeight += item.weight * Math.max(0, Math.min(1, ratio))
      }
    }

    const totalVisible = resolvedTemplates.filter((t) => !t.template.hiddenInProject).length
    return {
      totalVisible,
      completedTemplates,
      draftTemplates,
      earnedWeight: Math.min(V17_TOTAL_WEIGHT, Math.round(earnedWeight * 10) / 10),
      totalPhotos,
    }
  }, [resolvedTemplates, templateActivity])

  const stageFiltered = useMemo(
    () => filterResolvedTemplates(resolvedTemplates, { query, stageFilter, showHidden }),
    [resolvedTemplates, query, stageFilter, showHidden],
  )

  const visibleTemplates = useMemo(() => {
    if (statusFilter === 'all') return stageFiltered
    return stageFiltered.filter((item) => {
      const act = templateActivity.get(item.template.id)
      const cardStatus: Exclude<CardStatusFilter, 'all'> =
        !act || act.totalCount === 0
          ? 'not_started'
          : act.completedCount > 0
            ? 'completed'
            : 'draft'
      return cardStatus === statusFilter
    })
  }, [stageFiltered, statusFilter, templateActivity])

  function selectStage(next: StageFilterValue) {
    setStageFilter(next)
    const nextParams = new URLSearchParams(searchParams)
    if (next === 'all') {
      nextParams.delete('stage')
      nextParams.delete('category')
    } else {
      nextParams.set('stage', String(next))
      nextParams.delete('category')
    }
    setSearchParams(nextParams, { replace: true })
  }

  async function toggleTemplateVisibility(tmpl: FormTemplateSummary) {
    setBusyId(tmpl.id)
    setActionError('')
    try {
      const detail = await api<{
        customization: {
          hiddenSectionKeys: string[]
          sectionOrder: string[]
          hiddenFieldKeys: string[]
          fieldLabelOverrides: Record<string, string>
          customFields: unknown[]
        } | null
      }>(`projects/${encodeURIComponent(project.id)}/forms/templates/${encodeURIComponent(tmpl.id)}`)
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
    <div className="fc-page">
      {/* Header & Weighted Progress Strip */}
      <header className="fc-header-card">
        <div className="fc-header-main">
          <div>
            <p className="fc-eyebrow">{project.mosqueName || project.name} · دليل الاستمارات الهندسية الموزون</p>
            <h1 className="fc-title">فهرس الاستمارات الهندسية ({formatNumber(catalog.templates.length)})</h1>
            <p className="fc-subtitle">
              الاستمارات الـ 41 المعتمدة بمحتواها الحرفي وأوزانها الهندسية (المجموع {formatWeightPercent(V17_TOTAL_WEIGHT)}) مقسّمة على المراحل الإنشائية الست.
            </p>
          </div>
          <div className="fc-kpi-strip" aria-label="ملخص إنجاز الاستمارات">
            <div className="fc-kpi-box fc-kpi-box--accent">
              <span className="fc-kpi-label">الإنجاز الموزون</span>
              <strong className="fc-kpi-value">{formatWeightPercent(overview.earnedWeight)}</strong>
              <span className="fc-kpi-sub">من أصل 100.0%</span>
            </div>
            <div className="fc-kpi-box">
              <span className="fc-kpi-label">استمارات مكتملة</span>
              <strong className="fc-kpi-value">{formatNumber(overview.completedTemplates)}</strong>
              <span className="fc-kpi-sub">من {formatNumber(overview.totalVisible)} استمارة</span>
            </div>
            <div className="fc-kpi-box">
              <span className="fc-kpi-label">مسودات قيد التعبئة</span>
              <strong className="fc-kpi-value">{formatNumber(overview.draftTemplates)}</strong>
              <span className="fc-kpi-sub">{formatNumber(overview.totalPhotos)} صورة موثّقة</span>
            </div>
          </div>
        </div>
      </header>

      {/* Search + 6-Stage Filter Chips + Status Filter */}
      <section className="fc-controls-card" aria-label="البحث والتصفية بالمراحل الست">
        <div className="fc-search-row">
          <div className="fc-search-box">
            <Icon name="search" className="fc-search-icon" />
            <input
              type="search"
              className="fc-search-input"
              aria-label="ابحث في الاستمارات الهندسية بالاسم أو الرمز"
              placeholder="ابحث بالرمز (مثل F02 أو F22) أو اسم الاستمارة (مثل البيارات، الأعمدة، اللياسة)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="fc-search-clear"
                aria-label="مسح البحث"
                onClick={() => setQuery('')}
              >
                ×
              </button>
            )}
          </div>

          <div className="fc-status-pills" role="group" aria-label="تصفية حسب الحالة">
            {(
              [
                ['all', 'الكل'],
                ['not_started', 'لم تبدأ'],
                ['draft', 'مسودة'],
                ['completed', 'مكتملة'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`fc-status-pill${statusFilter === key ? ' is-active' : ''}`}
                aria-pressed={statusFilter === key}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 6 Construction Stages Tabs */}
        <div className="fc-stage-tabs" role="tablist" aria-label="تصفية حسب المراحل الإنشائية الست">
          <button
            type="button"
            role="tab"
            className={`fc-stage-tab${stageFilter === 'all' ? ' is-active' : ''}`}
            aria-selected={stageFilter === 'all'}
            onClick={() => selectStage('all')}
          >
            <span className="fc-stage-tab-label">الكل</span>
            <span className="fc-stage-tab-meta">
              {formatNumber(resolvedTemplates.filter((t) => showHidden || !t.template.hiddenInProject).length)} · 100%
            </span>
          </button>

          {PORTAL_STAGE_CATEGORIES.map((st) => {
            const stageItems = resolvedTemplates.filter(
              (t) => t.portalStage === st.stage && (showHidden || !t.template.hiddenInProject),
            )
            const stageWeight = Math.round(stageItems.reduce((acc, i) => acc + i.weight, 0) * 10) / 10
            return (
              <button
                key={st.key}
                type="button"
                role="tab"
                className={`fc-stage-tab${stageFilter === st.stage ? ' is-active' : ''}`}
                aria-selected={stageFilter === st.stage}
                onClick={() => selectStage(st.stage)}
              >
                <span className="fc-stage-tab-label">
                  {formatNumber(st.stage)}. {st.label}
                </span>
                <span className="fc-stage-tab-meta">
                  {formatNumber(stageItems.length)} · {formatWeightPercent(stageWeight)}
                </span>
              </button>
            )
          })}
        </div>

        {hiddenCount > 0 && (
          <div className="fc-hidden-toggle-row">
            <label className="fc-hidden-checkbox">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
              />
              <span>إظهار الاستمارات المخفية في هذا المشروع ({formatNumber(hiddenCount)})</span>
            </label>
          </div>
        )}
      </section>

      {actionError && <p className="field-error" role="alert">{actionError}</p>}

      {/* 41 Forms Cards Grid */}
      {visibleTemplates.length > 0 ? (
        <section className="fc-grid" aria-label="قائمة الاستمارات الهندسية">
          {visibleTemplates.map((item) => {
            const act = templateActivity.get(item.template.id)
            const totalItems = act && act.totalItems > 0 ? act.totalItems : item.itemCount
            const doneItems =
              act?.completedCount && act.completedCount > 0 && act.completedItems === 0
                ? totalItems
                : (act?.completedItems ?? 0)
            const progressPct = totalItems > 0 ? Math.min(100, Math.round((doneItems / totalItems) * 100)) : 0
            const statusKey: 'not_started' | 'draft' | 'completed' =
              !act || act.totalCount === 0
                ? 'not_started'
                : act.completedCount > 0
                  ? 'completed'
                  : 'draft'
            const statusLabel =
              statusKey === 'completed' ? 'مكتملة' : statusKey === 'draft' ? 'مسودة' : 'لم تبدأ'

            const primaryTo = act
              ? `${base}/forms/submissions/${encodeURIComponent(act.latestId)}`
              : `${base}/forms/templates/${encodeURIComponent(item.template.id)}/new`
            const primaryLabel = act
              ? act.canEdit
                ? 'فتح واستكمال'
                : 'عرض الاستمارة'
              : project.assigned
                ? 'بدء التعبئة'
                : 'استعراض القالب'

            return (
              <article
                key={item.template.id}
                className={`fc-card fc-card--${statusKey}${item.template.hiddenInProject ? ' fc-card--hidden' : ''}`}
                aria-label={`${item.code} — ${item.title}`}
              >
                <div className="fc-card-top">
                  <div className="fc-card-badges">
                    <span className="fc-code-badge" dir="ltr">{item.code}</span>
                    <span className="fc-weight-badge">وزن {formatWeightPercent(item.weight)}</span>
                    {item.layout === 'zone_matrix' && (
                      <span className="fc-matrix-badge">مصفوفة مناطق</span>
                    )}
                  </div>
                  <span className={`fc-status-badge fc-status-badge--${statusKey}`}>
                    {statusKey === 'completed' && <Icon name="check" />}
                    {statusKey === 'draft' && <Icon name="clock" />}
                    {statusLabel}
                  </span>
                </div>

                <h2 className="fc-card-title">{item.title}</h2>

                <div className="fc-card-stage-line">
                  <span className="fc-stage-pill">
                    المرحلة {formatNumber(item.portalStage)}: {item.portalStageName}
                  </span>
                  {act && act.attachmentCount > 0 && (
                    <span className="fc-photo-count">
                      <Icon name="camera" /> {formatNumber(act.attachmentCount)}
                    </span>
                  )}
                </div>

                {/* Live Items Progress Bar */}
                <div className="fc-progress-block">
                  <div className="fc-progress-meta">
                    <span>
                      {formatNumber(doneItems)} / {formatNumber(totalItems)}{' '}
                      {item.layout === 'zone_matrix' ? 'منطقة' : 'بند'}
                    </span>
                    <strong>{formatNumber(progressPct)}%</strong>
                  </div>
                  <div className="fc-progress-track" aria-hidden="true">
                    <div
                      className={`fc-progress-fill fc-progress-fill--${statusKey}`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                <div className="fc-card-footer">
                  <Link className="fc-open-btn" to={primaryTo}>
                    {primaryLabel}
                  </Link>

                  {act && project.assigned && (
                    <Link
                      className="fc-secondary-btn"
                      to={`${base}/forms/templates/${encodeURIComponent(item.template.id)}/new`}
                      title="إنشاء نسخة جديدة من هذه الاستمارة"
                    >
                      + نسخة
                    </Link>
                  )}

                  {catalog.canManageCustomization && (
                    <button
                      type="button"
                      className="fc-ghost-btn"
                      disabled={busyId === item.template.id}
                      onClick={() => void toggleTemplateVisibility(item.template)}
                    >
                      {item.template.hiddenInProject ? 'إظهار' : 'إخفاء'}
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </section>
      ) : (
        <EmptyState title="لا توجد استمارات مطابقة للتصفية الحالية">
          <p>جرّب تعديل كلمة البحث أو اختيار مرحلة إنشائية أو حالة أخرى.</p>
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              setQuery('')
              setStatusFilter('all')
              selectStage('all')
            }}
          >
            عرض جميع الاستمارات (41)
          </button>
        </EmptyState>
      )}

      {/* Compact Recent Filled Submissions Log (when project has saved copies) */}
      {catalog.submissions.length > 0 && (
        <section className="fc-history-card" aria-labelledby="fc-history-title">
          <div className="fc-history-head">
            <h2 id="fc-history-title">
              سجل النسخ المحفوظة في المشروع ({formatNumber(catalog.submissions.length)})
            </h2>
            <span className="fc-history-hint">مرتّبة حسب آخر تحديث</span>
          </div>
          <div className="fc-history-list">
            {catalog.submissions.map((sub) => (
              <div key={sub.id} className="fc-history-row">
                <div className="fc-history-info">
                  <span className="fc-code-badge fc-code-badge--sm" dir="ltr">{sub.templateCode}</span>
                  <div className="fc-history-text">
                    <strong>
                      {sub.templateTitle}
                      {sub.title ? ` — ${sub.title}` : ''}
                    </strong>
                    <span>
                      {sub.createdByName} · آخر تحديث {formatSaudiDateTime(sub.updatedAt)}
                      {typeof sub.totalItemsCount === 'number' && sub.totalItemsCount > 0
                        ? ` · ${formatNumber(sub.completedItemsCount ?? 0)}/${formatNumber(sub.totalItemsCount)} بند`
                        : ''}
                      {sub.attachmentCount > 0 ? ` · ${formatNumber(sub.attachmentCount)} صور` : ''}
                    </span>
                  </div>
                </div>
                <div className="fc-history-actions">
                  <span className={`fc-status-badge fc-status-badge--${sub.status === 'completed' ? 'completed' : 'draft'}`}>
                    {sub.status === 'completed' ? 'مكتملة' : 'مسودة'}
                  </span>
                  <Link
                    className="fc-secondary-btn"
                    to={`${base}/forms/submissions/${encodeURIComponent(sub.id)}`}
                  >
                    {sub.canEdit ? 'فتح' : 'عرض'}
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
