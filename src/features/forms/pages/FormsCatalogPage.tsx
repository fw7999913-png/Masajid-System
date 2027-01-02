import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  PORTAL_STAGE_CATEGORIES,
  V17_TOTAL_WEIGHT,
} from '../../../../shared/engineeringFormsCatalog'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { EmptyState } from '../../../shared/components/EmptyState'
import { Icon } from '../../../shared/components/Icon'
import { api } from '../../../shared/lib/api'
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

type CardStatusFilter = 'all' | 'draft' | 'completed' | 'multi_batch' | 'not_started'

export function FormsCatalogPage({
  project,
  catalog,
}: {
  project: ProjectRecord
  catalog: ProjectFormsCatalogResponse
  onRefresh?: () => void
}) {
  const navigate = useNavigate()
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
  const [projectsList, setProjectsList] = useState<ProjectRecord[]>([])

  useEffect(() => {
    document.title = `الاستمارات الهندسية (41) — ${project.mosqueName || project.name} | مساجد`
  }, [project.mosqueName, project.name])

  // Load projects list lightly for quick mosque switcher in the compact header
  useEffect(() => {
    let active = true
    api<ProjectRecord[]>('projects')
      .then((list) => {
        if (active && Array.isArray(list)) setProjectsList(list)
      })
      .catch(() => {
        // Non-blocking fallback: show current project name only
      })
    return () => {
      active = false
    }
  }, [])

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

  // Filter by status and ALWAYS promote active/in-progress forms to the top automatically
  const visibleTemplates = useMemo(() => {
    const filtered =
      statusFilter === 'all'
        ? stageFiltered
        : stageFiltered.filter((item) => {
            const { isMultiBatch, statusKey } = getCardState(item)
            if (statusFilter === 'multi_batch') return isMultiBatch
            return statusKey === statusFilter
          })

    return [...filtered].sort((a, b) => {
      const sa = getCardState(a)
      const sb = getCardState(b)
      const rankA = sa.statusKey === 'draft' ? 0 : 1
      const rankB = sb.statusKey === 'draft' ? 0 : 1
      if (rankA !== rankB) return rankA - rankB
      if (rankA === 0 && rankB === 0) {
        const ta = sa.act?.updatedAt ? Date.parse(sa.act.updatedAt) : 0
        const tb = sb.act?.updatedAt ? Date.parse(sb.act.updatedAt) : 0
        if (tb !== ta) return tb - ta
      }
      return a.template.formNumber - b.template.formNumber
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

  const activeCountInView = useMemo(
    () => visibleTemplates.filter((item) => getCardState(item).statusKey === 'draft').length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleTemplates, templateActivity],
  )

  return (
    <div className="fc-page">
      {/* Compact Header Card: Mosque Switcher + Progress Pill + Thin Bar + Search */}
      <header className="fc-compact-header">
        <div className="fc-compact-top">
          <div className="fc-project-picker-wrap">
            {projectsList.length > 1 ? (
              <select
                className="fc-project-select"
                aria-label="تبديل المسجد / المشروع"
                value={project.id}
                onChange={(e) => {
                  const targetId = e.target.value
                  if (targetId && targetId !== project.id) {
                    void navigate(`/projects/${encodeURIComponent(targetId)}/forms`)
                  }
                }}
              >
                {projectsList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.mosqueName || p.name}
                  </option>
                ))}
              </select>
            ) : (
              <h1 className="fc-compact-mosque-title">{project.mosqueName || project.name}</h1>
            )}
          </div>

          <div className="fc-compact-progress-pill" aria-label={`نسبة الإنجاز الموزونة ${formatWeightPercent(overview.earnedWeight)}`}>
            <strong>{formatWeightPercent(overview.earnedWeight)}</strong>
            <span>إنجاز</span>
          </div>
        </div>

        <div className="fc-overall-bar fc-overall-bar--compact" aria-hidden="true">
          <div
            className="fc-overall-bar-fill"
            style={{ width: `${Math.min(100, overview.earnedWeight)}%` }}
          />
        </div>

        <div className="fc-compact-search-row">
          <div className="fc-search-box">
            <Icon name="search" className="fc-search-icon" />
            <input
              type="search"
              className="fc-search-input"
              aria-label="ابحث في الاستمارات الهندسية بالاسم أو الرمز"
              placeholder="ابحث بالرمز (F04) أو الاسم…"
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

          {/* Compact Desktop KPI Summary Pills */}
          <div className="fc-desktop-kpis" aria-label="ملخص مؤشرات الاستمارات">
            <span className="fc-kpi-chip fc-kpi-chip--accent">
              مكتملة: <strong>{formatNumber(overview.completedTemplates)}/{formatNumber(overview.totalVisible)}</strong>
            </span>
            <span className="fc-kpi-chip fc-kpi-chip--amber">
              جارية: <strong>{formatNumber(overview.inProgressTemplates)}</strong>
            </span>
            <span className="fc-kpi-chip">
              الأوزان: <strong>{formatWeightPercent(V17_TOTAL_WEIGHT)}</strong>
            </span>
          </div>
        </div>
      </header>

      {/* Horizontal Swipeable Construction Stages Bar (NO vertical stacking on mobile) */}
      <section className="fc-filters-strip" aria-label="تصفية حسب المراحل الإنشائية والحالة">
        <div className="fc-stage-tabs fc-stage-tabs--scroll" role="tablist" aria-label="المراحل الإنشائية الست">
          <button
            type="button"
            role="tab"
            className={`fc-stage-tab${stageFilter === 'all' ? ' is-active' : ''}`}
            aria-selected={stageFilter === 'all'}
            onClick={() => selectStage('all')}
          >
            <span>الكل ({formatNumber(resolvedTemplates.filter((t) => showHidden || !t.template.hiddenInProject).length)})</span>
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
                <span>
                  {formatNumber(st.stage)}. {st.label}
                </span>
                <span className="fc-stage-tab-meta">{formatNumber(stageWeight)}%</span>
              </button>
            )
          })}
        </div>

        <div className="fc-status-pills fc-status-pills--scroll" role="group" aria-label="تصفية حسب الحالة">
          {(
            [
              ['all', 'الكل'],
              ['draft', `جارية (${formatNumber(overview.inProgressTemplates)})`],
              ['completed', `المعتمدة (${formatNumber(overview.completedTemplates)})`],
              ['multi_batch', 'دفعات متعددة'],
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

        {hiddenCount > 0 && (
          <div className="fc-hidden-toggle-row">
            <label className="fc-hidden-checkbox">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)}
              />
              <span>إظهار الاستمارات المخفية سابقًا ({formatNumber(hiddenCount)})</span>
            </label>
          </div>
        )}
      </section>

      {statusFilter === 'all' && activeCountInView > 0 && !query.trim() && (
        <div className="fc-pinned-active-hint" role="note">
          <span className="fc-pinned-dot" aria-hidden="true" />
          <span>
            تظهر الاستمارات الجارية ({formatNumber(activeCountInView)}) في أعلى القائمة تلقائيًا للوصول السريع.
          </span>
        </div>
      )}

      {/* 41 Forms Cards Grid — Full Titles, NO Hide Button, Full-Width Open Button */}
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

            const statusLabel =
              statusKey === 'completed'
                ? 'معتمدة ✓'
                : statusKey === 'draft'
                  ? 'جارية'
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
                : 'استعراض الاستمارة'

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
                    {isMultiBatch && (
                      <span className="fc-multi-chip">
                        <Icon name="layers" className="fc-multi-chip-icon" />
                        <span>
                          {act && act.itemClosed
                            ? `${formatNumber(act.completedBatches)}/${formatNumber(act.totalBatches)} مغلق ✓`
                            : act
                              ? `${formatNumber(act.totalBatches)} دفعات (${formatNumber(act.completedBatches)} مكتملة • ${formatNumber(inProgressBatches)} جارية)`
                              : 'دفعات متعددة'}
                        </span>
                      </span>
                    )}
                    {item.layout === 'zone_matrix' && (
                      <span className="fc-matrix-badge">مصفوفة مناطق</span>
                    )}
                    {act?.rafidTransferredAt && (
                      <span className="fc-rafid-done-badge">✓ رافد</span>
                    )}
                  </div>
                  <span className={`fc-status-badge fc-status-badge--${statusKey}`}>
                    {statusLabel}
                  </span>
                </div>

                {/* Full Form Name — NEVER truncated or ellipsized */}
                <h2 className="fc-card-title">{item.title}</h2>

                {act?.ownerName && (
                  <p className="fc-card-owner">
                    المشرف المستلم: <strong>{act.ownerName}</strong>
                  </p>
                )}

                {/* Live Items Progress Bar */}
                <div className="fc-progress-block">
                  <div className="fc-progress-meta">
                    <span>
                      {isMultiBatch && act && !act.itemClosed ? 'الدفعة النشطة: ' : 'البنود: '}
                      <strong>
                        {formatNumber(doneItems)}/{formatNumber(totalItems)}
                      </strong>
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

                <div className="fc-card-footer fc-card-footer--full">
                  <Link className="fc-open-btn fc-open-btn--full" to={primaryTo}>
                    {primaryLabel}
                  </Link>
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
