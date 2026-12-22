// Redesigned lightweight Mobile-First Project Dashboard ("رئيسية المشروع"):
// - Zero MosqueZonesMap and zero duplicate Engineering Forms card
// - Top 2 primary thumb-friendly hero cards (Daily Follow-Up & Rafid, 41 Engineering Forms with weighted % + progress bar)
// - 3-card single-row quick tools bar even on 375px-390px mobile (Notebook, Quantities, Calculator)
// - 2 collapsed-by-default bottom accordions:
//   1. "الدفعات، الملفات، الأخطاء والتقارير" (4 items: Payments placeholder, Project Documents Vault, Issues & Lessons, Reports/PDF)
//   2. "السجلات وإدارة المشروع" (2 items: Records & Archive, Project Management & Supervision Team)
// Works seamlessly in both Connected mode (/api) and Offline Preview (Masajid-Preview.html).
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { VisitRecord } from '../../../../shared/field'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'
import type { ProjectWorkspaceSummary } from '../../../../shared/workspace'
import type { Project } from '../../projects/domain/project'
import {
  calculateHybridCompletion,
  TOTAL_ENGINEERING_FORMS,
} from '../../projects/domain/projectPortal'
import { parseVisitToDailyV2 } from '../domain/dailyVisitState'
import { QuickMosqueCardModal } from '../../projects/components/QuickMosqueCardModal'
import { getDemoProjectDashboardStats } from '../../workspace/data/demoWorkspaceStore'
import { Icon } from '../../../shared/components/Icon'
import { ReadOnlyBanner } from '../../../shared/components/ReadOnlyBanner'
import { api } from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'

interface LiveDashboardData {
  projectId: string
  loaded: boolean
  visits: VisitRecord[]
  forms: ProjectFormsCatalogResponse | null
  summary: ProjectWorkspaceSummary | null
}

export function ProjectDashboard({
  project,
  connected = true,
  managementSection,
}: {
  project: Project
  connected?: boolean
  managementSection?: ReactNode
}) {
  const [liveState, setLiveState] = useState<LiveDashboardData>({
    projectId: '',
    loaded: !connected,
    visits: [],
    forms: null,
    summary: null,
  })
  const live: LiveDashboardData =
    liveState.projectId === project.id
      ? liveState
      : { projectId: project.id, loaded: !connected, visits: [], forms: null, summary: null }

  const [quickCardOpen, setQuickCardOpen] = useState(false)
  const [moreAccordionOpen, setMoreAccordionOpen] = useState(false)
  const [recordsManageOpen, setRecordsManageOpen] = useState(false)

  const mosqueTitle = project.mosqueName.trim() || project.name
  const base = `/projects/${encodeURIComponent(project.id)}`

  useEffect(() => {
    document.title = `${mosqueTitle} — رئيسية المشروع | نظام مساجد`
  }, [mosqueTitle])

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    const pid = encodeURIComponent(project.id)

    Promise.all([
      api<VisitRecord[]>(`projects/${pid}/visits`, 'GET', undefined, controller.signal).catch(() => [] as VisitRecord[]),
      api<ProjectFormsCatalogResponse>(`projects/${pid}/forms`, 'GET', undefined, controller.signal).catch(() => null),
      api<ProjectWorkspaceSummary>(`projects/${pid}/workspace-summary`, 'GET', undefined, controller.signal).catch(() => null),
    ]).then(([visits, forms, summary]) => {
      if (controller.signal.aborted) return
      setLiveState({ projectId: project.id, loaded: true, visits, forms, summary })
    })

    return () => controller.abort()
  }, [project.id, connected])

  const demoStats = useMemo(
    () => (connected ? null : getDemoProjectDashboardStats(project.id)),
    [connected, project.id],
  )

  // Daily follow-up & Rafid quick metrics
  const dailyMetrics = useMemo(() => {
    if (!connected && demoStats) {
      return {
        totalVisits: demoStats.visitsCount,
        pendingRafid: demoStats.rafidPendingCount,
      }
    }
    let pendingRafid = 0
    for (const visit of live.visits) {
      const parsed = parseVisitToDailyV2(visit)
      if (parsed.payload.rafidStatus !== 'uploaded') {
        pendingRafid += 1
      }
    }
    return {
      totalVisits: live.visits.length,
      pendingRafid,
    }
  }, [connected, demoStats, live.visits])

  // Weighted Engineering Forms completion respecting `itemClosed`
  const formsMetrics = useMemo(() => {
    if (!connected && demoStats) {
      return {
        percent: demoStats.weightedPercent,
        completedCount: demoStats.completedFormsCount,
      }
    }
    const hybrid = calculateHybridCompletion({
      status: project.status,
      templates: live.forms?.templates,
      submissions: live.forms?.submissions,
      completedTemplatesCount: project.metrics?.completedTemplatesCount,
      draftTemplatesCount: project.metrics?.draftTemplatesCount,
    })

    let completedCount = project.metrics?.completedTemplatesCount ?? 0
    if (live.forms) {
      const closedTemplateIds = new Set<string>()
      for (const sub of live.forms.submissions) {
        const isClosed = typeof sub.itemClosed === 'boolean' ? sub.itemClosed : sub.status === 'completed'
        if (isClosed) closedTemplateIds.add(sub.templateId)
      }
      completedCount = closedTemplateIds.size
    }

    return {
      percent: hybrid.percent,
      completedCount,
    }
  }, [
    connected,
    demoStats,
    project.status,
    project.metrics?.completedTemplatesCount,
    project.metrics?.draftTemplatesCount,
    live.forms,
  ])

  // Workspace counters (Notebook, Project Documents, Open Issues)
  const counters = useMemo<ProjectWorkspaceSummary>(() => {
    if (!connected && demoStats) return demoStats.summary
    return {
      notebookCount: live.summary?.notebookCount ?? 0,
      documentsCount: live.summary?.documentsCount ?? 0,
      openIssuesCount: live.summary?.openIssuesCount ?? project.metrics?.openObservationsCount ?? 0,
    }
  }, [connected, demoStats, live.summary, project.metrics?.openObservationsCount])

  return (
    <div className="ph-page ph-page--compact" data-loaded={live.loaded ? 'true' : 'false'}>
      {/* Compact Header Strip */}
      <section className="portal-header-strip" aria-labelledby="ph-mosque-title">
        <div className="portal-header-inner">
          <div className="portal-header-titles">
            <nav className="portal-breadcrumb" aria-label="مسار التنقل">
              <Link to="/">المشاريع</Link>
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
            <span>بطاقة المسجد</span>
          </button>
        </div>
      </section>

      <div className="portal-body-container ph-compact-body">
        {connected && <ReadOnlyBanner project={project} />}

        {/* 1. Top Two Primary Hero Cards (Clean, Thumb-Friendly, Zero Wordy Subtitles) */}
        <section className="ph-primary-grid" aria-label="الأقسام الرئيسية للمشروع">
          {/* Primary Card 1: Daily Follow-Up & Rafid */}
          <article className="ph-hero-card ph-hero-card--daily">
            <div className="ph-hero-head">
              <div className="ph-hero-title-group">
                <span className="ph-hero-icon ph-hero-icon--daily" aria-hidden="true">
                  <Icon name="clipboard" />
                </span>
                <h2>المتابعة اليومية وتجهيز رافد</h2>
              </div>
            </div>

            <div className="ph-hero-metrics">
              <span className="ph-hero-pill ph-hero-pill--light">
                {live.loaded
                  ? `${formatNumber(dailyMetrics.totalVisits)} زيارة`
                  : 'جارٍ القراءة…'}
              </span>
              {live.loaded && (
                <span className="ph-hero-pill ph-hero-pill--amber">
                  {dailyMetrics.pendingRafid > 0
                    ? `${formatNumber(dailyMetrics.pendingRafid)} بانتظار الرفع لرافد`
                    : 'جميع الزيارات جاهزة'}
                </span>
              )}
            </div>

            <Link className="ph-hero-btn ph-hero-btn--white" to={`${base}/daily-followup`}>
              <span>فتح المتابعة اليومية</span>
              <span aria-hidden="true">←</span>
            </Link>
          </article>

          {/* Primary Card 2: 41 Engineering Forms */}
          <article className="ph-hero-card ph-hero-card--forms">
            <div className="ph-hero-head">
              <div className="ph-hero-title-group">
                <span className="ph-hero-icon ph-hero-icon--forms" aria-hidden="true">
                  <Icon name="layers" />
                </span>
                <h2>الاستمارات الهندسية الـ {formatNumber(TOTAL_ENGINEERING_FORMS)}</h2>
              </div>
              <strong className="ph-forms-pct">{formatNumber(formsMetrics.percent)}%</strong>
            </div>

            <div className="ph-forms-progress-wrap">
              <div
                className="ph-forms-progress-track"
                role="progressbar"
                aria-valuenow={formsMetrics.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`نسبة إنجاز الاستمارات ${formatNumber(formsMetrics.percent)} بالمئة`}
              >
                <span
                  className="ph-forms-progress-fill"
                  style={{ width: `${Math.min(100, Math.max(0, formsMetrics.percent))}%` }}
                />
              </div>
              <div className="ph-forms-progress-meta">
                <span>
                  المكتمل: <strong>{formatNumber(formsMetrics.completedCount)}</strong> من{' '}
                  {formatNumber(TOTAL_ENGINEERING_FORMS)}
                </span>
              </div>
            </div>

            <Link className="ph-hero-btn ph-hero-btn--emerald" to={`${base}/forms`}>
              <span>فتح الاستمارات الهندسية</span>
              <span aria-hidden="true">←</span>
            </Link>
          </article>
        </section>

        {/* 2. Quick Tools Row — Strictly 3 Cards in ONE Row even on 375px-390px Mobile */}
        <section className="ph-quick-row-section" aria-label="الأدوات السريعة">
          <div className="ph-quick-row">
            <Link className="ph-quick-tile" to={`${base}/notebook`}>
              <span className="ph-quick-emoji" aria-hidden="true">📝</span>
              <strong className="ph-quick-label">الكشكول</strong>
              <span className="ph-quick-badge">{formatNumber(counters.notebookCount)}</span>
            </Link>

            <Link className="ph-quick-tile" to={`${base}/quantities`}>
              <span className="ph-quick-emoji" aria-hidden="true">📐</span>
              <strong className="ph-quick-label">المقاسات والكميات</strong>
            </Link>

            <Link className="ph-quick-tile" to={`/calculator?projectId=${encodeURIComponent(project.id)}`}>
              <span className="ph-quick-emoji" aria-hidden="true">🧮</span>
              <strong className="ph-quick-label">الحاسبة الهندسية</strong>
            </Link>
          </div>
        </section>

        {/* 3. Accordion 1 (Collapsed by default): Payments, Files, Issues & Reports (4 items) */}
        <section className="ph-fold-card" aria-label="الدفعات، الملفات، الأخطاء والتقارير">
          <button
            type="button"
            className="ph-fold-trigger"
            aria-expanded={moreAccordionOpen}
            aria-controls="ph-fold-panel-1"
            onClick={() => setMoreAccordionOpen((o) => !o)}
          >
            <span className="ph-fold-title">
              <Icon name="folder" />
              <span>الدفعات، الملفات، الأخطاء والتقارير</span>
            </span>
            <span className="ph-fold-meta">
              <span className="ph-fold-count">4 أقسام</span>
              <Icon name="chevronDown" className={`ph-accordion-caret${moreAccordionOpen ? ' is-open' : ''}`} />
            </span>
          </button>

          {moreAccordionOpen && (
            <div id="ph-fold-panel-1" className="ph-fold-body">
              <div className="ph-fold-grid">
                {/* 1. Payments placeholder */}
                <div className="ph-fold-item ph-fold-item--reserved" aria-disabled="true">
                  <span className="ph-fold-item-emoji" aria-hidden="true">💰</span>
                  <div className="ph-fold-item-text">
                    <strong>حساب الدفعات</strong>
                    <span className="ph-soon-badge">قريبًا — بانتظار تفاصيل جدول الدفعات</span>
                  </div>
                </div>

                {/* 2. Project Documents & Contracts Vault */}
                <Link className="ph-fold-item" to={`${base}/documents`}>
                  <span className="ph-fold-item-emoji" aria-hidden="true">📁</span>
                  <div className="ph-fold-item-text">
                    <strong>ملفات وعقود المشروع</strong>
                    <span className="ph-fold-sub">{formatNumber(counters.documentsCount)} ملف محفوظ</span>
                  </div>
                  <span className="ph-fold-arrow" aria-hidden="true">←</span>
                </Link>

                {/* 3. Project Issues & Lessons Learned */}
                <Link className="ph-fold-item" to={`${base}/issues`}>
                  <span className="ph-fold-item-emoji" aria-hidden="true">⚠️</span>
                  <div className="ph-fold-item-text">
                    <strong>الأخطاء والدروس المستفادة</strong>
                    <span className={`ph-fold-sub${counters.openIssuesCount > 0 ? ' is-warn' : ''}`}>
                      {counters.openIssuesCount > 0
                        ? `${formatNumber(counters.openIssuesCount)} مفتوحة للمتابعة`
                        : 'لا توجد أخطاء مفتوحة'}
                    </span>
                  </div>
                  <span className="ph-fold-arrow" aria-hidden="true">←</span>
                </Link>

                {/* 4. Reports & PDF */}
                <Link className="ph-fold-item" to={`${base}/reports`}>
                  <span className="ph-fold-item-emoji" aria-hidden="true">📄</span>
                  <div className="ph-fold-item-text">
                    <strong>التقارير وPDF</strong>
                    <span className="ph-fold-sub">تصدير PDF وExcel</span>
                  </div>
                  <span className="ph-fold-arrow" aria-hidden="true">←</span>
                </Link>
              </div>
            </div>
          )}
        </section>

        {/* 4. Accordion 2 (Collapsed by default): Records & Project Management (2 items) */}
        <section className="ph-fold-card" aria-label="السجلات وإدارة المشروع">
          <button
            type="button"
            className="ph-fold-trigger"
            aria-expanded={recordsManageOpen}
            aria-controls="ph-fold-panel-2"
            onClick={() => setRecordsManageOpen((o) => !o)}
          >
            <span className="ph-fold-title">
              <Icon name="settings" />
              <span>السجلات وإدارة المشروع</span>
            </span>
            <span className="ph-fold-meta">
              <span className="ph-fold-count">2 أقسام</span>
              <Icon name="chevronDown" className={`ph-accordion-caret${recordsManageOpen ? ' is-open' : ''}`} />
            </span>
          </button>

          {recordsManageOpen && (
            <div id="ph-fold-panel-2" className="ph-fold-body ph-fold-stack">
              {/* Sub-section 1: Records & Archive */}
              <div className="ph-subpanel">
                <h3 className="ph-subpanel-title">
                  <Icon name="archive" />
                  <span>السجلات والأرشيف</span>
                </h3>
                <div className="ph-fold-grid">
                  <Link className="ph-fold-item ph-fold-item--slim" to={`${base}/visits`}>
                    <Icon name="calendar" />
                    <span>سجل الزيارات</span>
                    <span className="ph-fold-arrow" aria-hidden="true">←</span>
                  </Link>
                  <Link className="ph-fold-item ph-fold-item--slim" to={`${base}/observations`}>
                    <Icon name="photo" />
                    <span>الملاحظات والصور</span>
                    <span className="ph-fold-arrow" aria-hidden="true">←</span>
                  </Link>
                  <Link className="ph-fold-item ph-fold-item--slim" to={`${base}/defects`}>
                    <Icon name="alert" />
                    <span>العيوب المفتوحة</span>
                    <span className="ph-fold-arrow" aria-hidden="true">←</span>
                  </Link>
                  <Link className="ph-fold-item ph-fold-item--slim" to={`${base}/archive`}>
                    <Icon name="download" />
                    <span>الأرشفة والمزامنة</span>
                    <span className="ph-fold-arrow" aria-hidden="true">←</span>
                  </Link>
                </div>
              </div>

              {/* Sub-section 2: Project Management & Supervision Team */}
              <div className="ph-subpanel">
                <h3 className="ph-subpanel-title">
                  <Icon name="people" />
                  <span>إدارة بيانات المشروع وفريق الإشراف</span>
                </h3>
                {managementSection ? (
                  <div className="ph-manage-embed">{managementSection}</div>
                ) : (
                  <p className="ph-team-readonly">
                    فريق الإشراف: {project.supervisors.map((s) => s.name).join('، ')}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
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
