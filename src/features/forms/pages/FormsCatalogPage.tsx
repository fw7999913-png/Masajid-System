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

type CardStatusFilter = 'all' | 'multi_batch' | 'draft' | 'completed' | 'not_started'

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
  const stageFilter: StageFilterValue = useMemo(
    () => parseInitialStageFilter(requestedStage, requestedCategory),
    [requestedStage, requestedCategory],
  )
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>('all')
  const [showHidden, setShowHidden] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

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

  // Map latest submission + batch metrics per templateId
  const templateActivity = useMemo(() => {
    const map = new Map<
      string,
      {
        latestId: string
        latestStatus: 'draft' | 'completed'
        totalCount: number
        completedItems: number
        totalItems: number
        totalBatches: number
        completedBatches: number
        itemClosed: boolean
        activeBatchName: string
        updatedAt: string
        attachmentCount: number
        canEdit: boolean
        ownerName: string
        isLocked: boolean
        rafidTransferredAt: string | null
      }
    >()
    for (const sub of catalog.submissions) {
      const existing = map.get(sub.templateId)
      if (!existing) {
        const totalBatches = sub.totalBatches ?? 1
        const completedBatches = sub.completedBatches ?? (sub.status === 'completed' ? 1 : 0)
        const itemClosed =
          typeof sub.itemClosed === 'boolean' ? sub.itemClosed : sub.status === 'completed'
        map.set(sub.templateId, {
          latestId: sub.id,
          latestStatus: sub.status,
          totalCount: 1,
          completedItems: sub.completedItemsCount ?? 0,
          totalItems: sub.totalItemsCount ?? 0,
          totalBatches,
          completedBatches,
          itemClosed,
          activeBatchName: sub.activeBatchName ?? 'الدفعة 1',
          updatedAt: sub.updatedAt,
          attachmentCount: sub.attachmentCount,
          canEdit: sub.canEdit,
          ownerName: sub.ownerName ?? '',
          isLocked: sub.isLocked === true,
          rafidTransferredAt: sub.rafidTransferredAt ?? null,
        })
      } else {
        existing.totalCount += 1
        existing.attachmentCount += sub.attachmentCount
      }
    }
    return map
  }, [catalog.submissions])

  function getCardState(item: ResolvedTemplateSummary) {
    const act = templateActivity.get(item.template.id)
    const isMultiBatch = item.defaultMultiBatch || (act ? act.totalBatches > 1 : false)
    let statusKey: 'not_started' | 'draft' | 'completed' = 'not_started'

    if (act && act.totalCount > 0) {
      if (isMultiBatch) {
        // Multi-batch form counts as fully completed ONLY when the item is explicitly closed
        statusKey = act.itemClosed ? 'completed' : 'draft'
      } else {
        // Single-batch regular form counts immediately when approved/completed
        statusKey = act.itemClosed || act.latestStatus === 'completed' ? 'completed' : 'draft'
      }
    }
    return { act, isMultiBatch, statusKey }
  }

  // Compute overall KPIs (matching reference design: Completed, In-Progress, Multi-Batch, Total Weight)
  const overview = useMemo(() => {
    let completedTemplates = 0
    let inProgressTemplates = 0
    let multiBatchTemplates = 0
    let earnedWeight = 0

    for (const item of resolvedTemplates) {
      if (item.template.hiddenInProject) continue
      const { isMultiBatch, statusKey } = getCardState(item)
      if (isMultiBatch) multiBatchTemplates += 1
      if (statusKey === 'completed') {
        completedTemplates += 1
        earnedWeight += item.weight
      } else if (statusKey === 'draft') {
        inProgressTemplates += 1
      }
    }

    const totalVisible = resolvedTemplates.filter((t) => !t.template.hiddenInProject).length
    const roundedWeight = Math.min(V17_TOTAL_WEIGHT, Math.round(earnedWeight * 10) / 10)
    return {
      totalVisible,
      completedTemplates,
      inProgressTemplates,
      multiBatchTemplates,
      earnedWeight: roundedWeight,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedTemplates, templateActivity])

  const stageFiltered = useMemo(
    () => filterResolvedTemplates(resolvedTemplates, { query, stageFilter, showHidden }),
    [resolvedTemplates, query, stageFilter, showHidden],
  )

  const visibleTemplates = useMemo(() => {
    if (statusFilter === 'all') return stageFiltered
    return stageFiltered.filter((item) => {
      const { isMultiBatch, statusKey } = getCardState(item)
      if (statusFilter === 'multi_batch') return isMultiBatch
      return statusKey === statusFilter
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageFiltered, statusFilter, templateActivity])

  function selectStage(next: StageFilterValue) {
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
      {/* Header & 4-KPI Weighted Progress Card */}
      <header className="fc-header-card">
        <div className="fc-header-top-row">
          <div>
            <p className="fc-eyebrow">المشروع النشط • نظام الأوزان الهندسية (V17)</p>
            <h1 className="fc-title">
              {project.mosqueName || project.name} — فهرس الاستمارات الهندسية ({formatNumber(catalog.templates.length)})
            </h1>
          </div>
          <div className="fc-header-weight-readout">
            <span>نسبة الإنجاز الموزونة:</span>
            <strong>{formatWeightPercent(overview.earnedWeight)}</strong>
          </div>
        </div>

        <div className="fc-overall-bar" aria-label={`الإنجاز الموزون ${formatWeightPercent(overview.earnedWeight)}`}>
          <div
            className="fc-overall-bar-fill"
            style={{ width: `${Math.min(100, overview.earnedWeight)}%` }}
          />
        </div>

        <div className="fc-kpi-strip fc-kpi-strip--4" aria-label="ملخص مؤشرات الاستمارات">
          <div className="fc-kpi-box fc-kpi-box--accent">
            <span className="fc-kpi-label">الاستمارات المكتملة</span>
            <strong className="fc-kpi-value">
              {formatNumber(overview.completedTemplates)} / {formatNumber(overview.totalVisible)}
            </strong>
          </div>
          <div className="fc-kpi-box fc-kpi-box--amber">
            <span className="fc-kpi-label">الاستمارات الجارية</span>
            <strong className="fc-kpi-value">{formatNumber(overview.inProgressTemplates)}</strong>
          </div>
          <div className="fc-kpi-box fc-kpi-box--teal">
            <span className="fc-kpi-label">متعددة الدفعات</span>
            <strong className="fc-kpi-value">{formatNumber(overview.multiBatchTemplates)} استمارات</strong>
          </div>
          <div className="fc-kpi-box">
            <span className="fc-kpi-label">إجمالي الأوزان</span>
            <strong className="fc-kpi-value">{formatWeightPercent(V17_TOTAL_WEIGHT)}</strong>
          </div>
        </div>
      </header>

      {/* 6 Construction Stages Tabs + Search + Status Filter */}
      <section className="fc-controls-card" aria-label="البحث والتصفية بالمراحل الست">
        <div className="fc-stage-tabs" role="tablist" aria-label="تصفية حسب المراحل الإنشائية الست">
          <button
            type="button"
            role="tab"
            className={`fc-stage-tab${stageFilter === 'all' ? ' is-active' : ''}`}
            aria-selected={stageFilter === 'all'}
            onClick={() => selectStage('all')}
          >
            <span className="fc-stage-tab-label">
              الكل ({formatNumber(resolvedTemplates.filter((t) => showHidden || !t.template.hiddenInProject).length)})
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
                  {formatNumber(st.stage)}. {st.label} ({formatNumber(stageWeight)}%)
                </span>
              </button>
            )
          })}
        </div>

        <div className="fc-search-row">
          <div className="fc-search-box">
            <Icon name="search" className="fc-search-icon" />
            <input
              type="search"
              className="fc-search-input"
              aria-label="ابحث في الاستمارات الهندسية بالاسم أو الرمز"
              placeholder="ابحث بالرمز (مثلاً F08) أو باسم الاستمارة…"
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
                ['completed', 'المعتمدة فقط ✓'],
                ['draft', 'مسودة — غير معتمدة'],
                ['multi_batch', 'متعددة الدفعات'],
                ['not_started', 'متاحة'],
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
            const { act, isMultiBatch, statusKey } = getCardState(item)
            const totalItems = act && act.totalItems > 0 ? act.totalItems : item.itemCount
            const doneItems =
              statusKey === 'completed' && (!act || act.completedItems === 0)
                ? totalItems
                : (act?.completedItems ?? 0)
            const progressPct = totalItems > 0 ? Math.min(100, Math.round((doneItems / totalItems) * 100)) : 0

            const ownerText = act?.ownerName ? ` • ${act.ownerName}` : ''
            const statusLabel =
              statusKey === 'completed'
                ? `معتمدة ومقفولة${ownerText}`
                : statusKey === 'draft'
                  ? `مسودة — غير معتمدة${ownerText}`
                  : 'متاحة'

            const primaryTo = act
              ? `${base}/forms/submissions/${encodeURIComponent(act.latestId)}`
              : `${base}/forms/templates/${encodeURIComponent(item.template.id)}/new`
            const primaryLabel = act
              ? act.canEdit
                ? 'فتح الاستمارة'
                : 'عرض الاستمارة'
              : project.assigned
                ? 'فتح الاستمارة'
                : 'استعراض القالب'

            const inProgressBatches = act ? Math.max(0, act.totalBatches - act.completedBatches) : 0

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
                    {act?.rafidTransferredAt && (
                      <span className="fc-matrix-badge" style={{ background: '#dcfce7', color: '#166534' }}>
                        ✓ نُقلت لرافد
                      </span>
                    )}
                  </div>
                  <span className={`fc-status-badge fc-status-badge--${statusKey}`}>
                    {statusLabel}
                  </span>
                </div>

                <h2 className="fc-card-title">{item.title}</h2>

                {isMultiBatch && (
                  <div className="fc-batch-pill-row">
                    {act && act.itemClosed ? (
                      <span className="fc-batch-pill fc-batch-pill--closed">
                        📦 {formatNumber(act.completedBatches)}/{formatNumber(act.totalBatches)} مكتملة • البند مغلق ✓
                      </span>
                    ) : act ? (
                      <span className="fc-batch-pill">
                        📦 {formatNumber(act.totalBatches)} {act.totalBatches === 1 ? 'دفعة' : 'دفعات'} ({formatNumber(act.completedBatches)} مكتملة • {formatNumber(inProgressBatches)} جارية)
                      </span>
                    ) : (
                      <span className="fc-batch-pill fc-batch-pill--idle">
                        📦 يدعم الدفعات / الصبّات المتعددة
                      </span>
                    )}
                  </div>
                )}

                {/* Live Items Progress Bar */}
                <div className="fc-progress-block">
                  <div className="fc-progress-meta">
                    <span>
                      {isMultiBatch && act && !act.itemClosed ? 'الدفعة النشطة: ' : 'البنود المنجزة: '}
                      {formatNumber(doneItems)} / {formatNumber(totalItems)}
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
                  <Link className="fc-open-btn fc-open-btn--soft" to={primaryTo}>
                    {primaryLabel}
                  </Link>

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

      {/* Compact Recent Filled Submissions Log */}
      {catalog.submissions.length > 0 && (
        <section className="fc-history-card" aria-labelledby="fc-history-title">
          <div className="fc-history-head">
            <h2 id="fc-history-title">
              سجل الاستمارات المحفوظة في المشروع ({formatNumber(catalog.submissions.length)})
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
                      {(sub.totalBatches ?? 1) > 1 ? ` · ${formatNumber(sub.totalBatches ?? 1)} دفعات` : ''}
                      {typeof sub.totalItemsCount === 'number' && sub.totalItemsCount > 0
                        ? ` · ${formatNumber(sub.completedItemsCount ?? 0)}/${formatNumber(sub.totalItemsCount)} بند`
                        : ''}
                      {sub.attachmentCount > 0 ? ` · ${formatNumber(sub.attachmentCount)} صور` : ''}
                    </span>
                  </div>
                </div>
                <div className="fc-history-actions">
                  <span className={`fc-status-badge fc-status-badge--${sub.itemClosed ? 'completed' : 'draft'}`}>
                    {sub.itemClosed ? 'مكتملة ✓' : 'جارية'}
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
