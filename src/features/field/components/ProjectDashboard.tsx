import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { ProjectDefectsResponse } from '../../../../shared/defects'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import {
  calculateHybridCompletion,
  CONSTRUCTION_STAGES,
  getStageDefinition,
  resolveConstructionStageFromForms,
  TOTAL_ENGINEERING_FORMS,
  type ConstructionStageIndex,
} from '../../projects/domain/projectPortal'
import {
  clearManualProgress,
  loadManualProgress,
  saveManualProgress,
} from '../../projects/data/projectProgressStore'
import { QuickMosqueCardModal } from '../../projects/components/QuickMosqueCardModal'
import { deriveMosqueZonesState } from '../domain/mosqueZones'
import { MosqueZonesMap } from './MosqueZonesMap'
import { FieldShortcuts } from './FieldShortcuts'
import { Icon } from '../../../shared/components/Icon'
import { ReadOnlyBanner } from '../../../shared/components/ReadOnlyBanner'
import { api } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'

interface LiveProjectData {
  projectId: string
  loaded: boolean
  fetchedAt: number
  visits: VisitRecord[]
  defects: ProjectDefectsResponse | null
  forms: ProjectFormsCatalogResponse | null
}

const OVERDUE_MS = 7 * 24 * 60 * 60 * 1000

export function ProjectDashboard({
  project,
  managementSection,
}: {
  project: ProjectRecord
  managementSection?: ReactNode
}) {
  const [liveState, setLiveState] = useState<LiveProjectData>({
    projectId: '',
    loaded: false,
    fetchedAt: 0,
    visits: [],
    defects: null,
    forms: null,
  })
  const live: LiveProjectData =
    liveState.projectId === project.id
      ? liveState
      : { projectId: project.id, loaded: false, fetchedAt: liveState.fetchedAt, visits: [], defects: null, forms: null }

  const [quickCardOpen, setQuickCardOpen] = useState(false)
  const [manualOverrideState, setManualOverrideState] = useState<{ projectId: string; percent: number | null }>(() => ({
    projectId: project.id,
    percent: loadManualProgress(project.id)?.percent ?? null,
  }))
  const manualOverride =
    manualOverrideState.projectId === project.id
      ? manualOverrideState.percent
      : (loadManualProgress(project.id)?.percent ?? null)

  const [editingState, setEditingState] = useState<{ projectId: string; open: boolean }>({
    projectId: project.id,
    open: false,
  })
  const editingProgress = editingState.projectId === project.id && editingState.open
  const setEditingProgress = (open: boolean) => setEditingState({ projectId: project.id, open })

  const [progressInput, setProgressInput] = useState('')
  const [manageOpen, setManageOpen] = useState(false)

  useEffect(() => {
    const mosqueTitle = project.mosqueName.trim() || project.name
    document.title = `${mosqueTitle} — رئيسية المشروع | نظام مساجد`
  }, [project.mosqueName, project.name])

  useEffect(() => {
    const controller = new AbortController()
    const pid = encodeURIComponent(project.id)

    Promise.all([
      api<VisitRecord[]>(`projects/${pid}/visits`, 'GET', undefined, controller.signal).catch(() => [] as VisitRecord[]),
      api<ProjectDefectsResponse>(`projects/${pid}/defects`, 'GET', undefined, controller.signal).catch(() => null),
      api<ProjectFormsCatalogResponse>(`projects/${pid}/forms`, 'GET', undefined, controller.signal).catch(() => null),
    ]).then(([visits, defects, forms]) => {
      if (controller.signal.aborted) return
      setLiveState({ projectId: project.id, loaded: true, fetchedAt: Date.now(), visits, defects, forms })
    })

    return () => controller.abort()
  }, [project.id])

  const base = `/projects/${encodeURIComponent(project.id)}`
  const mosqueTitle = project.mosqueName.trim() || project.name
  const isCompletedProject = project.status === 'completed' || project.status === 'archived'

  // 1. Auto-advancing 6-stage construction stepper synced with projectPortal.ts
  const activeStageIndex: ConstructionStageIndex = useMemo(() => {
    if (live.loaded && live.forms) {
      return resolveConstructionStageFromForms(
        project.status,
        live.forms.templates,
        live.forms.submissions,
      )
    }
    if (isCompletedProject) return 6
    const fromMetrics = project.metrics?.highestStageIndex
    if (typeof fromMetrics === 'number' && fromMetrics >= 1 && fromMetrics <= 6) {
      return Math.round(fromMetrics) as ConstructionStageIndex
    }
    return 1
  }, [live.loaded, live.forms, project.status, project.metrics?.highestStageIndex, isCompletedProject])

  const activeStageDef = getStageDefinition(activeStageIndex)

  // 2. Hybrid Completion % (auto weighted by form weight=1 default OR manual override)
  const completion = useMemo(() => {
    return calculateHybridCompletion({
      status: project.status,
      manualPercent: manualOverride,
      templates: live.forms?.templates,
      submissions: live.forms?.submissions,
      completedTemplatesCount: project.metrics?.completedTemplatesCount,
      draftTemplatesCount: project.metrics?.draftTemplatesCount,
    })
  }, [
    project.status,
    manualOverride,
    live.forms?.templates,
    live.forms?.submissions,
    project.metrics?.completedTemplatesCount,
    project.metrics?.draftTemplatesCount,
  ])

  // 3. Real visit, forms, and open/overdue defects metrics
  const latestVisit = useMemo(() => {
    if (live.visits.length === 0) return null
    const sorted = [...live.visits].sort(
      (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
    )
    const v = sorted[0]!
    const obsPhotos = v.observations.reduce((sum, o) => sum + o.attachments.length, 0)
    return {
      occurredAt: v.occurredAt,
      photosCount: v.attachments.length + obsPhotos,
    }
  }, [live.visits])

  const formsStats = useMemo(() => {
    if (!live.forms) {
      return {
        completedTemplates: project.metrics?.completedTemplatesCount ?? 0,
        draftSubmissions: project.metrics?.draftTemplatesCount ?? 0,
      }
    }
    const completedIds = new Set<string>()
    let draftSubmissions = 0
    for (const sub of live.forms.submissions) {
      const isClosed = typeof sub.itemClosed === 'boolean' ? sub.itemClosed : sub.status === 'completed'
      if (isClosed) completedIds.add(sub.templateId)
      else draftSubmissions += 1
    }
    return {
      completedTemplates: completedIds.size,
      draftSubmissions,
    }
  }, [live.forms, project.metrics?.completedTemplatesCount, project.metrics?.draftTemplatesCount])

  const defectsStats = useMemo(() => {
    if (!live.defects) {
      return {
        openCount: project.metrics?.openObservationsCount ?? 0,
        overdueCount: project.metrics?.overdueObservationsCount ?? 0,
      }
    }
    const now = live.fetchedAt
    let overdueCount = 0
    for (const item of live.defects.items) {
      if (item.status === 'open' && now > 0 && now - new Date(item.createdAt).getTime() > OVERDUE_MS) {
        overdueCount += 1
      }
    }
    return {
      openCount: live.defects.openCount,
      overdueCount,
    }
  }, [live.defects, live.fetchedAt, project.metrics?.openObservationsCount, project.metrics?.overdueObservationsCount])

  // 4. Visual Mosque Zones state derived strictly from real records
  const zones = useMemo(
    () =>
      deriveMosqueZonesState({
        visits: live.visits,
        defects: live.defects?.items ?? [],
        forms: live.forms,
      }),
    [live.visits, live.defects, live.forms],
  )

  function openProgressEditor() {
    setProgressInput(String(completion.percent))
    setEditingProgress(true)
  }

  function handleSaveManualProgress(event: FormEvent) {
    event.preventDefault()
    const num = Number(progressInput)
    if (Number.isNaN(num)) return
    const saved = saveManualProgress(project.id, num)
    setManualOverrideState({ projectId: project.id, percent: saved.percent })
    setEditingProgress(false)
  }

  function handleResetAutoProgress() {
    clearManualProgress(project.id)
    setManualOverrideState({ projectId: project.id, percent: null })
    setEditingProgress(false)
  }

  // SVG ring geometry
  const ringR = 26
  const ringC = 2 * Math.PI * ringR
  const completionOffset = ringC * (1 - completion.percent / 100)
  const formsRatio = Math.min(1, formsStats.completedTemplates / TOTAL_ENGINEERING_FORMS)
  const formsOffset = ringC * (1 - formsRatio)

  return (
    <div className="ph-page" data-loaded={live.loaded ? 'true' : 'false'}>
      {/* 1. Compact Header Strip matching Association Portal identity */}
      <section className="portal-header-strip" aria-labelledby="ph-mosque-title">
        <div className="portal-header-inner">
          <div className="portal-header-titles">
            <nav className="portal-breadcrumb" aria-label="مسار التنقل">
              <Link to="/">المشاريع</Link>
              <span aria-hidden="true">/</span>
              <span>{mosqueTitle}</span>
              <span aria-hidden="true">/</span>
              <span aria-current="page">رئيسية المشروع</span>
            </nav>
            <div className="ph-title-line">
              <h1 id="ph-mosque-title">{mosqueTitle}</h1>
              {project.area.trim() && (
                <span className="ph-area-tag">
                  <Icon name="pin" />
                  <span>{project.area}</span>
                </span>
              )}
            </div>
            {project.mosqueName.trim() && project.name.trim() !== project.mosqueName.trim() && (
              <p className="ph-project-sub">{project.name}</p>
            )}
          </div>

          <button
            type="button"
            className="portal-quick-card-btn"
            onClick={() => setQuickCardOpen(true)}
            aria-label={`بطاقة المسجد السريعة لمشروع ${mosqueTitle}`}
          >
            <Icon name="info" />
            <span>بطاقة المسجد السريعة</span>
          </button>
        </div>
      </section>

      <div className="portal-body-container">
        <ReadOnlyBanner project={project} />

        {/* 2. Automatic 6-Stage Construction Stepper */}
        <section className="ph-stepper-card" aria-label="تقدم المراحل الإنشائية الست">
          <div className="ph-stepper-head">
            <p className="ph-stepper-caption">
              <strong>{mosqueTitle}{project.area.trim() ? ` — ${project.area}` : ''}</strong>
              <span aria-hidden="true"> • </span>
              <span className="ph-stepper-caption-accent">تقدم المراحل الإنشائية (تلقائي حسب آخر استمارة)</span>
            </p>
            <span className="ph-stepper-counter">
              المرحلة {formatNumber(activeStageIndex)} من {formatNumber(CONSTRUCTION_STAGES.length)}
            </span>
          </div>

          <ol className="ph-stepper-list">
            {CONSTRUCTION_STAGES.map((stage, idx) => {
              const isDone = isCompletedProject || stage.index < activeStageIndex
              const isCurrent = !isCompletedProject && stage.index === activeStageIndex
              const stateCls = isDone ? 'is-done' : isCurrent ? 'is-current' : 'is-upcoming'
              const lineDone = isCompletedProject || stage.index < activeStageIndex
              const formsCategory =
                stage.index === 1
                  ? 'prep_foundations'
                  : stage.index === 2
                    ? 'structure_masonry'
                    : stage.index === 3
                      ? 'mep_insulation'
                      : 'finishing'
              return (
                <li
                  key={stage.key}
                  className={`ph-step ${stateCls}`}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <Link
                    className="ph-step-node-row ph-step-link"
                    to={`${base}/forms?category=${formsCategory}&stage=${stage.index}`}
                    title={`استعراض استمارات مرحلة ${stage.label}`}
                  >
                    <span className="ph-step-circle" aria-hidden="true">
                      {isDone ? <Icon name="check" /> : formatNumber(stage.index)}
                    </span>
                    <div className="ph-step-text">
                      <span className="ph-step-label">
                        {formatNumber(stage.index)}. {stage.label}
                      </span>
                      {isCurrent && <span className="ph-step-active-tag">نشط الآن</span>}
                    </div>
                  </Link>
                  {idx < CONSTRUCTION_STAGES.length - 1 && (
                    <span
                      className={`ph-step-connector${lineDone ? ' is-done' : ''}`}
                      aria-hidden="true"
                    />
                  )}
                </li>
              )
            })}
          </ol>
        </section>

        {/* 3. Top 4 Cards Row: Daily Follow-Up Hero + Hybrid Progress + Engineering Forms + Open Defects */}
        <section className="ph-top-grid" aria-label="ملخص المشروع والإجراء اليومي">
          {/* Card 1: Daily Follow-Up Hero (Emerald Gradient) */}
          <article className="ph-daily-hero">
            <div className="ph-daily-hero-top">
              <div>
                <span className="ph-daily-badge">الإجراء الميداني اليومي</span>
                <h2>المتابعة اليومية</h2>
              </div>
              <span className="ph-daily-icon" aria-hidden="true">
                <Icon name="clipboard" />
              </span>
            </div>

            <p className="ph-daily-meta">
              {!live.loaded
                ? 'جارٍ قراءة سجل الزيارات…'
                : latestVisit
                  ? `آخر زيارة: ${formatSaudiDateTime(latestVisit.occurredAt)} · ${formatNumber(latestVisit.photosCount)} صور`
                  : 'لا توجد زيارات مسجلة بعد'}
            </p>

            {project.assigned && (
              <Link className="ph-daily-cta" to={`${base}/daily-followup`}>
                <Icon name="plus" />
                <span>تسجيل متابعة اليوم</span>
              </Link>
            )}
          </article>

          {/* Card 2: Hybrid Overall Progress Card (SVG Ring + Optional Manual Override) */}
          <article className="ph-metric-card">
            <div className="ph-metric-card-top">
              <span className="ph-metric-kicker">
                {completion.mode === 'manual' ? 'تقدير يدوي' : 'تلقائي حسب الاستمارات'}
              </span>
              {project.assigned && !editingProgress && (
                <button
                  type="button"
                  className="ph-inline-edit-btn"
                  aria-label="تعديل نسبة الإنجاز يدويًا"
                  title="تعديل نسبة الإنجاز"
                  onClick={openProgressEditor}
                >
                  <Icon name="pen" />
                </button>
              )}
            </div>

            {editingProgress ? (
              <form className="ph-progress-editor" onSubmit={handleSaveManualProgress}>
                <label htmlFor="ph-manual-pct">نسبة الإنجاز اليدوية (%)</label>
                <div className="ph-progress-editor-row">
                  <input
                    id="ph-manual-pct"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    dir="ltr"
                    value={progressInput}
                    onChange={(e) => setProgressInput(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="ph-progress-save-btn">حفظ</button>
                </div>
                <div className="ph-progress-editor-links">
                  {completion.mode === 'manual' && (
                    <button
                      type="button"
                      className="ph-progress-reset-btn"
                      onClick={handleResetAutoProgress}
                    >
                      الرجوع للتلقائي
                    </button>
                  )}
                  <button
                    type="button"
                    className="ph-progress-cancel-btn"
                    onClick={() => setEditingProgress(false)}
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            ) : (
              <div className="ph-ring-card-body">
                <div
                  className="ph-ring-wrap"
                  role="img"
                  aria-label={`الإنجاز العام ${formatNumber(completion.percent)} بالمئة`}
                >
                  <svg viewBox="0 0 64 64" width="68" height="68" className="ph-ring-svg">
                    <circle cx="32" cy="32" r={ringR} className="ph-ring-track" />
                    <circle
                      cx="32"
                      cy="32"
                      r={ringR}
                      className="ph-ring-fill"
                      strokeDasharray={ringC}
                      strokeDashoffset={completionOffset}
                    />
                  </svg>
                  <span className="ph-ring-value">{formatNumber(completion.percent)}%</span>
                </div>
                <h3>الإنجاز العام</h3>
                <p className="ph-metric-sub">
                  {completion.mode === 'manual' ? 'معدّل يدويًا بواسطة المشرف' : 'محسوب تلقائيًا من الاستمارات'}
                </p>
              </div>
            )}
          </article>

          {/* Card 3: Engineering Forms (N / 41 SVG Ring) */}
          <Link className="ph-metric-card ph-metric-card--link" to={`${base}/forms`}>
            <div className="ph-metric-card-top">
              <span className="ph-metric-kicker">الاستمارات الميدانية</span>
              <span className="ph-metric-arrow" aria-hidden="true">←</span>
            </div>
            <div className="ph-ring-card-body">
              <div
                className="ph-ring-wrap"
                role="img"
                aria-label={`مكتمل ${formatNumber(formsStats.completedTemplates)} من ${formatNumber(TOTAL_ENGINEERING_FORMS)} استمارة`}
              >
                <svg viewBox="0 0 64 64" width="68" height="68" className="ph-ring-svg">
                  <circle cx="32" cy="32" r={ringR} className="ph-ring-track" />
                  <circle
                    cx="32"
                    cy="32"
                    r={ringR}
                    className="ph-ring-fill ph-ring-fill--accent"
                    strokeDasharray={ringC}
                    strokeDashoffset={formsOffset}
                  />
                </svg>
                <span className="ph-ring-value ph-ring-value--frac">
                  {formatNumber(formsStats.completedTemplates)}/{formatNumber(TOTAL_ENGINEERING_FORMS)}
                </span>
              </div>
              <h3>الاستمارات الهندسية</h3>
              <p className="ph-metric-sub">
                {!live.loaded
                  ? 'جارٍ القراءة…'
                  : formsStats.draftSubmissions > 0
                    ? `${formatNumber(formsStats.draftSubmissions)} مسودة نشطة`
                    : 'لا توجد مسودات نشطة'}
              </p>
            </div>
          </Link>

          {/* Card 4: Open Observations & Defects (Replaces Budget Status) */}
          <Link
            className={`ph-metric-card ph-metric-card--link${defectsStats.openCount > 0 ? ' ph-metric-card--alert' : ' ph-metric-card--clear'}`}
            to={`${base}/defects`}
          >
            <div className="ph-metric-card-top">
              <span className={`ph-metric-kicker${defectsStats.openCount > 0 ? ' is-alert' : ''}`}>
                المتابعة والتصحيح
              </span>
              <span
                className={`ph-defects-icon${defectsStats.openCount > 0 ? ' is-alert' : ''}`}
                aria-hidden="true"
              >
                <Icon name={defectsStats.openCount > 0 ? 'alert' : 'check'} />
              </span>
            </div>

            <div className="ph-defects-body">
              <strong className={`ph-defects-count${defectsStats.openCount > 0 ? ' is-alert' : ''}`}>
                {live.loaded ? formatNumber(defectsStats.openCount) : '…'}
              </strong>
              <h3>الملاحظات والعيوب المفتوحة</h3>
              <span className={`ph-defects-pill${defectsStats.openCount > 0 ? ' is-alert' : ''}`}>
                {!live.loaded
                  ? 'جارٍ التحقق…'
                  : defectsStats.openCount === 0
                    ? 'سليم · لا عيوب مفتوحة'
                    : defectsStats.overdueCount > 0
                      ? `${formatNumber(defectsStats.overdueCount)} ملاحظات متأخرة`
                      : 'تحتاج متابعة ومعالجة'}
              </span>
            </div>
          </Link>
        </section>

        {/* 4. Visual Construction-Phase Mosque Zones Map */}
        <MosqueZonesMap
          project={project}
          zones={zones}
          activeStage={activeStageDef}
          loaded={live.loaded}
        />

        {/* 5. Bottom 4 Tool Cards (no Costs) + Collapsed Records & Archive */}
        <FieldShortcuts
          project={project}
          completedFormsCount={formsStats.completedTemplates}
        />

        {/* 6. Optional Collapsed Project Management & Team Details (only when available) */}
        {managementSection && (
          <section className="ph-manage-accordion" aria-label="إدارة بيانات المشروع والفريق">
            <button
              type="button"
              className="ph-accordion-toggle"
              aria-expanded={manageOpen}
              onClick={() => setManageOpen((o) => !o)}
            >
              <span className="ph-accordion-title">
                <Icon name="settings" />
                <span>إدارة بيانات المشروع وفريق الإشراف</span>
              </span>
              <span className="ph-accordion-meta">
                <span>{project.supervisors.map((s) => s.name).join('، ')}</span>
                <Icon name="chevronDown" className={`ph-accordion-caret${manageOpen ? ' is-open' : ''}`} />
              </span>
            </button>
            {manageOpen && <div className="ph-accordion-body">{managementSection}</div>}
          </section>
        )}
      </div>

      {quickCardOpen && (
        <QuickMosqueCardModal
          project={project}
          onClose={() => setQuickCardOpen(false)}
        />
      )}
    </div>
  )
}
