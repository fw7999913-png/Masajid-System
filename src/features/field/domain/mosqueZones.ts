import type { ProjectDefectRecord } from '../../../../shared/defects'
import type { ObservationRecord, VisitRecord } from '../../../../shared/field'
import type { ProjectFormsCatalogResponse } from '../../../../shared/forms'

export type MosqueZoneId =
  | 'foundations'
  | 'mihrab'
  | 'prayer_hall'
  | 'ablution'
  | 'minaret'
  | 'roof_ac'
  | 'courtyard'

export type MosqueZoneStatus = 'healthy' | 'in_progress' | 'defect' | 'not_started'

export interface MosqueZoneDefinition {
  readonly id: MosqueZoneId
  readonly name: string
  readonly shortHint: string
  readonly icon: 'layers' | 'home' | 'mosque' | 'pin' | 'alert' | 'sliders' | 'grid'
  readonly keywords: readonly string[]
}

export interface MosqueZoneState {
  readonly id: MosqueZoneId
  readonly name: string
  readonly shortHint: string
  readonly icon: MosqueZoneDefinition['icon']
  readonly status: MosqueZoneStatus
  readonly statusLabel: string
  readonly photosCount: number
  readonly openDefectsCount: number
  readonly recordsCount: number
  readonly latestNote: string | null
  readonly latestUpdatedAt: string | null
  readonly latestSourceLabel: string | null
}

export const ZONE_STATUS_LABELS: Record<MosqueZoneStatus, string> = {
  healthy: 'سليم',
  in_progress: 'قيد العمل',
  defect: 'عيب مفتوح',
  not_started: 'لم يبدأ بعد',
}

export const MOSQUE_ZONE_DEFINITIONS: readonly MosqueZoneDefinition[] = [
  {
    id: 'foundations',
    name: 'الموقع العام والأساسات والبيارات',
    shortHint: 'مخصصة لأعمال الحفر والقواعد والميد والبيارات',
    icon: 'layers',
    keywords: [
      'الأساسات', 'اساسات', 'أساس', 'اساس', 'حفر', 'الحفر', 'ردم', 'الردم',
      'بيار', 'البيار', 'خزان', 'الخزان', 'قواعد', 'القواعد', 'ميدة', 'الميدة',
      'الميد', 'صبة النظافة', 'الموقع العام', 'البنية التحتية', 'رقاب',
    ],
  },
  {
    id: 'mihrab',
    name: 'المحراب والمنبر',
    shortHint: 'منطقة القبلة والمحراب والمنبر',
    icon: 'pin',
    keywords: ['محراب', 'المحراب', 'منبر', 'المنبر', 'القبلة', 'قبلة'],
  },
  {
    id: 'prayer_hall',
    name: 'قاعة الصلاة الرئيسية',
    shortHint: 'الكتلة المركزية للمصلى الرئيسي',
    icon: 'mosque',
    keywords: [
      'قاعة الصلاة', 'المصلى', 'مصلى', 'سجاد', 'السجاد', 'فرش', 'الفرش',
      'أعمدة', 'الاعمدة', 'الأعمدة', 'صوتيات', 'الصوتيات', 'اللياسة', 'لياسة',
      'الدهان', 'دهان', 'أرضيات المسجد', 'بلاط', 'رخام', 'الأبواب', 'ابواب', 'جبس',
    ],
  },
  {
    id: 'ablution',
    name: 'دورات المياه والمواضئ',
    shortHint: 'المرافق الصحية والمواضئ',
    icon: 'sliders',
    keywords: [
      'دورات المياه', 'دورة المياه', 'دورة مياه', 'مواضئ', 'المواضئ', 'مواضي',
      'المواضي', 'حمام', 'الحمام', 'صحية', 'الصحية', 'سباكة', 'مغاسل', 'وضوء', 'الوضوء',
    ],
  },
  {
    id: 'minaret',
    name: 'المنارة والقباب',
    shortHint: 'بدن المنارة والقبة والهلال',
    icon: 'home',
    keywords: ['منارة', 'المنارة', 'مئذنة', 'المئذنة', 'قبة', 'القبة', 'قباب', 'القباب', 'هلال', 'صواعق'],
  },
  {
    id: 'roof_ac',
    name: 'السطح ووحدات التكييف',
    shortHint: 'عزل الأسطح ومنظومة التكييف والتهوية',
    icon: 'grid',
    keywords: [
      'سطح', 'السطح', 'أسطح', 'الأسطح', 'تكييف', 'التكييف', 'مكيف', 'المكيف',
      'تهوية', 'التهوية', 'عزل', 'العزل', 'طبانة', 'الطبانة', 'سترة', 'السترة', 'مزاريب', 'كاسيت',
    ],
  },
  {
    id: 'courtyard',
    name: 'الساحة الخارجية والمداخل',
    shortHint: 'المداخل والأرصفة والمظلات والواجهات',
    icon: 'grid',
    keywords: [
      'ساحة', 'الساحة', 'مدخل', 'المدخل', 'مداخل', 'المداخل', 'مظل', 'المظل',
      'أرصفة', 'الأرصفة', 'إنترلوك', 'انترلوك', 'واجهة', 'الواجهات', 'سور', 'السور',
      'بوابة', 'مواقف', 'خارجي', 'الخارجي', 'لوحة المشروع', 'اللوحات',
    ],
  },
] as const

function normalizeArabicText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .trim()
}

function matchesZone(text: string, zone: MosqueZoneDefinition): boolean {
  if (!text) return false
  const normalized = normalizeArabicText(text)
  if (!normalized) return false
  if (normalized.includes(normalizeArabicText(zone.name))) return true
  return zone.keywords.some((kw) => normalized.includes(normalizeArabicText(kw)))
}

interface MatchedItem {
  note: string | null
  updatedAt: string
  sourceLabel: string
}

/**
 * Derives the live visual status of all 7 construction/renovation mosque zones from real project data.
 * Golden rule: any zone with zero matched visits, observations, defects, or form submissions is strictly `not_started`.
 */
export function deriveMosqueZonesState(input: {
  visits: readonly VisitRecord[]
  defects: readonly ProjectDefectRecord[]
  forms: ProjectFormsCatalogResponse | null
}): MosqueZoneState[] {
  const allObservations: ObservationRecord[] = []
  for (const visit of input.visits) {
    for (const obs of visit.observations) {
      allObservations.push(obs)
    }
  }

  const submissions = input.forms?.submissions ?? []

  return MOSQUE_ZONE_DEFINITIONS.map((zone) => {
    const matchedDefects = input.defects.filter((d) => {
      const hay = [d.location ?? '', d.title, d.notes, d.formTemplateTitle ?? '', d.formContextLabel ?? ''].join(' ')
      return matchesZone(hay, zone)
    })

    const matchedObs = allObservations.filter((obs) => {
      const hay = [obs.location ?? '', obs.description, obs.notes, obs.categoryLabel ?? ''].join(' ')
      return matchesZone(hay, zone)
    })

    const matchedSubs = submissions.filter((sub) => {
      const hay = [sub.title, sub.templateTitle, sub.stageName].join(' ')
      return matchesZone(hay, zone)
    })

    const matchedVisits = input.visits.filter((visit) => {
      const hay = [visit.notes, visit.followUpActions].join(' ')
      return matchesZone(hay, zone)
    })

    // Deduplicate photo IDs across matched observations & defects so we never double-count
    const photoIds = new Set<string>()
    for (const obs of matchedObs) {
      for (const att of obs.attachments) photoIds.add(att.id)
    }
    for (const def of matchedDefects) {
      for (const att of def.beforePhotos) photoIds.add(att.id)
      for (const att of def.afterPhotos) photoIds.add(att.id)
    }
    const submissionPhotos = matchedSubs.reduce((sum, s) => sum + (s.attachmentCount ?? 0), 0)
    const photosCount = photoIds.size + submissionPhotos

    const openDefectsCount = matchedDefects.filter((d) => d.status === 'open').length
    const openOrInProgressObsCount = matchedObs.filter((o) => o.status === 'open' || o.status === 'in_progress').length
    const resolvedObsCount = matchedObs.filter((o) => o.status === 'resolved').length
    const completedSubsCount = matchedSubs.filter((s) => s.status === 'completed').length
    const draftSubsCount = matchedSubs.filter((s) => s.status === 'draft').length
    const resolvedDefectsCount = matchedDefects.filter((d) => d.status === 'resolved').length

    const recordsCount = matchedDefects.length + matchedObs.length + matchedSubs.length + matchedVisits.length

    let status: MosqueZoneStatus
    if (recordsCount === 0) {
      // Golden rule for construction phase: untouched zones are strictly "not_started"
      status = 'not_started'
    } else if (openDefectsCount > 0) {
      status = 'defect'
    } else if (openOrInProgressObsCount > 0 || draftSubsCount > 0) {
      status = 'in_progress'
    } else if (completedSubsCount > 0 || resolvedObsCount > 0 || resolvedDefectsCount > 0 || matchedVisits.length > 0) {
      status = 'healthy'
    } else {
      status = 'not_started'
    }

    // Pick latest real note & timestamp
    const timeline: MatchedItem[] = []
    for (const d of matchedDefects) {
      timeline.push({
        note: d.notes.trim() || d.title.trim() || null,
        updatedAt: d.resolvedAt ?? d.createdAt,
        sourceLabel: d.formTemplateTitle ? `استمارة ${d.formTemplateTitle}` : 'ملاحظة / عيب ميداني',
      })
    }
    for (const o of matchedObs) {
      timeline.push({
        note: o.description.trim() || o.notes.trim() || null,
        updatedAt: o.updatedAt || o.createdAt,
        sourceLabel: o.categoryLabel ? `متابعة · ${o.categoryLabel}` : 'متابعة يومية',
      })
    }
    for (const s of matchedSubs) {
      timeline.push({
        note: s.title.trim() || s.templateTitle.trim() || null,
        updatedAt: s.updatedAt || s.createdAt,
        sourceLabel: `استمارة ${s.templateTitle}`,
      })
    }
    for (const v of matchedVisits) {
      timeline.push({
        note: v.notes.trim() || v.followUpActions.trim() || null,
        updatedAt: v.occurredAt || v.updatedAt,
        sourceLabel: 'زيارة ميدانية',
      })
    }

    timeline.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    const latest = timeline[0] ?? null

    return {
      id: zone.id,
      name: zone.name,
      shortHint: zone.shortHint,
      icon: zone.icon,
      status,
      statusLabel: ZONE_STATUS_LABELS[status],
      photosCount,
      openDefectsCount,
      recordsCount,
      latestNote: latest?.note ?? null,
      latestUpdatedAt: latest?.updatedAt ?? null,
      latestSourceLabel: latest?.sourceLabel ?? null,
    }
  })
}
