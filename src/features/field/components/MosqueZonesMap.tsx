import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import type { ConstructionStageDefinition } from '../../projects/domain/projectPortal'
import {
  ZONE_STATUS_LABELS,
  type MosqueZoneId,
  type MosqueZoneState,
  type MosqueZoneStatus,
} from '../domain/mosqueZones'
import { Icon } from '../../../shared/components/Icon'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'

function zoneSubline(zone: MosqueZoneState): string {
  if (zone.status === 'not_started') return 'لم يبدأ بعد'
  if (zone.status === 'defect') {
    return zone.openDefectsCount === 1
      ? 'عيب مفتوح واحد'
      : `${formatNumber(zone.openDefectsCount)} عيوب مفتوحة`
  }
  const photosPart = zone.photosCount > 0 ? ` — ${formatNumber(zone.photosCount)} صور` : ''
  return `${zone.statusLabel}${photosPart}`
}

const LEGEND_STATUSES: readonly MosqueZoneStatus[] = ['healthy', 'in_progress', 'defect', 'not_started']

export function MosqueZonesMap({
  project,
  zones,
  activeStage,
  loaded,
}: {
  project: ProjectRecord
  zones: readonly MosqueZoneState[]
  activeStage: ConstructionStageDefinition
  loaded: boolean
}) {
  const [collapsed, setCollapsed] = useState(false)

  // Default selection: first zone with an open defect, else first active/healthy zone, else foundations
  const initialSelectedId = useMemo<MosqueZoneId>(() => {
    const withDefect = zones.find((z) => z.status === 'defect')
    if (withDefect) return withDefect.id
    const active = zones.find((z) => z.status === 'in_progress' || z.status === 'healthy')
    if (active) return active.id
    return 'foundations'
  }, [zones])

  const [selectedId, setSelectedId] = useState<MosqueZoneId | null>(null)
  const effectiveSelectedId = selectedId ?? initialSelectedId
  const selectedZone = zones.find((z) => z.id === effectiveSelectedId) ?? zones[0]!

  const byId = useMemo(() => {
    const map = new Map<MosqueZoneId, MosqueZoneState>()
    for (const z of zones) map.set(z.id, z)
    return map
  }, [zones])

  const base = `/projects/${encodeURIComponent(project.id)}`
  const foundations = byId.get('foundations')!
  const mihrab = byId.get('mihrab')!
  const prayerHall = byId.get('prayer_hall')!
  const ablution = byId.get('ablution')!
  const minaret = byId.get('minaret')!
  const roofAc = byId.get('roof_ac')!
  const courtyard = byId.get('courtyard')!

  function renderZoneButton(zone: MosqueZoneState, extraClass: string) {
    const isSelected = zone.id === selectedZone.id
    return (
      <button
        type="button"
        className={`mzm-zone mzm-zone--${zone.status} ${extraClass}${isSelected ? ' is-selected' : ''}`}
        aria-pressed={isSelected}
        onClick={() => setSelectedId(zone.id)}
      >
        {zone.openDefectsCount > 0 && (
          <span
            className="mzm-zone-defect-badge"
            aria-label={`${formatNumber(zone.openDefectsCount)} عيوب مفتوحة`}
          >
            {formatNumber(zone.openDefectsCount)}
          </span>
        )}
        <span className="mzm-zone-title">{zone.name}</span>
        <span className="mzm-zone-sub">{loaded ? zoneSubline(zone) : 'جارٍ التحميل…'}</span>
      </button>
    )
  }

  return (
    <section className="mzm-card" aria-labelledby="mosque-zones-title">
      <div className="mzm-header">
        <div className="mzm-header-titles">
          <h2 id="mosque-zones-title">خريطة مناطق المسجد البصرية</h2>
          <p>اضغط على أي منطقة لمعاينة حالتها وملاحظاتها — المناطق التي لم تبدأ تظهر باللون الرمادي المتقطّع</p>
        </div>

        <div className="mzm-header-controls">
          <div className="mzm-legend" aria-label="دليل حالات المناطق">
            {LEGEND_STATUSES.map((st) => (
              <span key={st} className="mzm-legend-item">
                <span className={`mzm-legend-dot mzm-legend-dot--${st}`} aria-hidden="true" />
                <span>{ZONE_STATUS_LABELS[st]}</span>
              </span>
            ))}
          </div>

          <button
            type="button"
            className="mzm-collapse-btn"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            <span>{collapsed ? 'إظهار الخريطة' : 'طي الخريطة'}</span>
            <Icon name="chevronDown" className={`mzm-collapse-caret${collapsed ? '' : ' is-open'}`} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mzm-body">
          {/* Right: Interactive 7-Zone Construction-Phase Floorplan */}
          <div className="mzm-floorplan" role="group" aria-label="مخطط مناطق المسجد">
            <div className="mzm-floorplan-bar">
              <span className="mzm-qibla-pill">↑ اتجاه القبلة</span>
              <span className="mzm-stage-pill">
                المرحلة {formatNumber(activeStage.index)}: {activeStage.label}
              </span>
            </div>

            {/* 1. Top Wide Foundations & Infrastructure Strip */}
            <div className="mzm-foundations-block">
              <div className="mzm-foundations-caption">
                <span>البنية التحتية والأساسات</span>
                <span>مخصصة لأعمال الحفر والقواعد والميد والبيارات</span>
              </div>
              {renderZoneButton(foundations, 'mzm-zone--strip')}
            </div>

            {/* 2. Mihrab Alcove */}
            <div className="mzm-mihrab-row">
              {renderZoneButton(mihrab, 'mzm-zone--mihrab')}
            </div>

            {/* 3. Main Architectural Grid: Minaret + Roof/AC | Prayer Hall | Ablution */}
            <div className="mzm-middle-grid">
              <div className="mzm-side-stack">
                {renderZoneButton(minaret, 'mzm-zone--circle')}
                {renderZoneButton(roofAc, 'mzm-zone--box')}
              </div>

              {renderZoneButton(prayerHall, 'mzm-zone--main')}

              {renderZoneButton(ablution, 'mzm-zone--tall')}
            </div>

            {/* 4. Bottom Wide Courtyard & Entrances Strip */}
            <div className="mzm-courtyard-row">
              {renderZoneButton(courtyard, 'mzm-zone--strip')}
            </div>
          </div>

          {/* Left: Selected Zone Live Details Panel */}
          <aside className="mzm-detail-panel" aria-live="polite" aria-label={`تفاصيل منطقة ${selectedZone.name}`}>
            <div className="mzm-detail-head">
              <div className="mzm-detail-title-wrap">
                <span className={`mzm-detail-icon mzm-detail-icon--${selectedZone.status}`} aria-hidden="true">
                  <Icon name={selectedZone.icon} />
                </span>
                <div>
                  <span className="mzm-detail-eyebrow">المنطقة المحددة</span>
                  <h3>{selectedZone.name}</h3>
                </div>
              </div>

              <span className={`mzm-status-pill mzm-status-pill--${selectedZone.status}`}>
                <span className={`mzm-legend-dot mzm-legend-dot--${selectedZone.status}`} aria-hidden="true" />
                <span>{selectedZone.statusLabel}</span>
              </span>
            </div>

            <div className="mzm-detail-note-box">
              {selectedZone.status === 'not_started' ? (
                <p className="mzm-detail-empty">لم تُسجّل أعمال على هذه المنطقة بعد</p>
              ) : selectedZone.latestNote ? (
                <p className="mzm-detail-note">{selectedZone.latestNote}</p>
              ) : (
                <p className="mzm-detail-empty">لا توجد ملاحظات نصية مسجلة على هذه المنطقة بعد</p>
              )}
            </div>

            <div className="mzm-detail-metrics">
              <div className="mzm-detail-metric">
                <span className="mzm-detail-metric-label">الصور الموثقة</span>
                <strong className="mzm-detail-metric-val">
                  <Icon name="camera" />
                  <span>{formatNumber(selectedZone.photosCount)}</span>
                </strong>
              </div>

              <div className={`mzm-detail-metric${selectedZone.openDefectsCount > 0 ? ' is-alert' : ''}`}>
                <span className="mzm-detail-metric-label">العيوب المفتوحة</span>
                <strong className="mzm-detail-metric-val">
                  <span>{formatNumber(selectedZone.openDefectsCount)}</span>
                </strong>
              </div>
            </div>

            {selectedZone.latestUpdatedAt && (
              <div className="mzm-detail-updated">
                <Icon name="clock" />
                <span>
                  آخر تحديث: {formatSaudiDateTime(selectedZone.latestUpdatedAt)}
                  {selectedZone.latestSourceLabel ? ` · ${selectedZone.latestSourceLabel}` : ''}
                </span>
              </div>
            )}

            <div className="mzm-detail-actions">
              {project.assigned && (
                <Link
                  className="mzm-primary-btn"
                  to={`${base}/daily-followup?zone=${encodeURIComponent(selectedZone.name)}`}
                  state={{ zoneName: selectedZone.name }}
                >
                  <Icon name="plus" />
                  <span>فتح متابعة لهذه المنطقة</span>
                </Link>
              )}

              <Link
                className={`mzm-secondary-btn${selectedZone.openDefectsCount > 0 ? ' is-alert' : ''}`}
                to={`${base}/defects`}
              >
                <span>
                  عرض العيوب
                  {selectedZone.openDefectsCount > 0 ? ` (${formatNumber(selectedZone.openDefectsCount)})` : ''}
                </span>
              </Link>
            </div>
          </aside>
        </div>
      )}
    </section>
  )
}
