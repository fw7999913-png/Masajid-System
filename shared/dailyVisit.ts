// Structured V2 contract for Daily Field Visits & Rafid Preparation Station.
// Stored cleanly inside existing `app.visits.follow_up_actions` (prefixed with DAILY_VISIT_V2_PREFIX)
// using ONLY attachment IDs (never base64) so zero new DB migrations are required.

export const DAILY_VISIT_V2_PREFIX = 'MASAJID_DAILY_V2:'
export const CONTRACTOR_DEFECTS_SECTION_ID = 'contractor_defects'
export const QUICK_SHOTS_SECTION_ID = 'quick_shots'

export type RafidUploadStatus = 'pending' | 'uploaded'
export type CameraZoomLevel = '0.5x' | '1x' | '2x'

export const DEFAULT_VISIT_REASON = 'متابعة دورية'

export const VISIT_REASON_OPTIONS: readonly string[] = [
  'متابعة دورية',
  'استلام بند',
  'فحص ملاحظات',
  'صب خرسانة',
  'اجتماع مع المقاول',
] as const

export interface DailyVisitPhotoMeta {
  zoom?: CameraZoomLevel
  capturedAt?: string
  voiceNote?: string
}

export interface DailyVisitSectionRecord {
  id: string
  label: string
  note: string
  isInternal?: boolean
  isCustom?: boolean
  /** When explicitly set to false, section is excluded from Rafid text & ZIP exports. */
  prepareForRafid?: boolean
}

/**
 * Explicitly structured internal contractor defects block so future
 * "الأخطاء والدروس المستفادة" module can pull it directly without re-parsing.
 */
export interface DailyVisitContractorDefects {
  sectionId: typeof CONTRACTOR_DEFECTS_SECTION_ID
  internalOnly: true
  excludeFromRafid: true
  notes: string
  attachmentIds: string[]
  recordedAt: string
}

export interface DailyVisitV2Payload {
  v: 2
  rafidStatus: RafidUploadStatus
  rafidUploadedAt?: string | null
  /** Optional visit reason (chosen from presets or typed freely by supervisor). */
  visitReason?: string
  internalFollowUpNote: string
  sections: DailyVisitSectionRecord[]
  /**
   * Maps attachmentId -> ordered sectionIds list.
   * Index [0] is the origin section; indices [1..] are additional shared sections.
   */
  photoSections: Record<string, string[]>
  /** Lightweight per-attachment metadata (zoom badge, capture time, optional voice note). */
  photoMeta?: Record<string, DailyVisitPhotoMeta>
  contractorDefects: DailyVisitContractorDefects
}

export interface StickySectionPreset {
  readonly id: string
  readonly label: string
  readonly isInternal?: boolean
  readonly quickPhrases: readonly string[]
}

export const DEFAULT_STICKY_SECTIONS: readonly StickySectionPreset[] = [
  {
    id: 'plastering',
    label: 'اللياسة',
    quickPhrases: [
      'تم استلام البؤج والأوتار',
      'جاري استكمال أعمال اللياسة',
      'تم متابعة الرش مرتين باليوم',
    ],
  },
  {
    id: 'clay_boards',
    label: 'ألواح الطين',
    quickPhrases: [
      'تم تركيب ألواح الطين وفق المخطط',
      'تمت معاينة الأعمال والموقع مطابق',
      'جاري تثبيت وتوزين الألواح',
    ],
  },
  {
    id: 'electrical',
    label: 'أعمال الكهرباء',
    quickPhrases: [
      'تم تمديد المواسير والعلب',
      'تمت معاينة التأسيسات الكهربائية',
      'تم سحب الأسلاك حسب المخطط',
    ],
  },
  {
    id: 'insulation',
    label: 'أعمال العزل',
    quickPhrases: [
      'تم اختبار العزل بالماء',
      'تم تنفيذ طبقة العزل المائي',
      'تمت معاينة الأعمال والموقع مطابق',
    ],
  },
  {
    id: 'curing',
    label: 'أعمال الرش',
    quickPhrases: [
      'تم متابعة الرش مرتين باليوم',
      'تمت التغطية بالخيش والرش المنتظم',
      'الرش صباحًا ومساءً مطابق',
    ],
  },
  {
    id: 'structure',
    label: 'الهيكل والخرسانة',
    quickPhrases: [
      'تم استلام الحديد قبل الصب',
      'تمت أعمال الصب بالهزاز الميكانيكي',
      'تمت معاينة الأعمال والموقع مطابق',
    ],
  },
  {
    id: 'plumbing',
    label: 'السباكة',
    quickPhrases: [
      'تم تمديد مواسير الصرف والتغذية',
      'تم اختبار ضغط المواسير',
      'تمت معاينة الأعمال والموقع مطابق',
    ],
  },
  {
    id: 'finishing',
    label: 'التشطيبات',
    quickPhrases: [
      'تمت معاينة الأعمال والموقع مطابق',
      'جاري استكمال أعمال التشطيب',
      'تم توريد المواد المعتمدة',
    ],
  },
  {
    id: CONTRACTOR_DEFECTS_SECTION_ID,
    label: 'عيوب المقاول (داخلي)',
    isInternal: true,
    quickPhrases: [
      'تم رصد ملاحظة وإبلاغ المقاول بالمعالجة',
      'مخالفة مواصفات — جاري التصحيح قبل الاستلام',
      'تأخر في معالجة عيب سابق بالموقع',
    ],
  },
] as const

export const GENERIC_QUICK_PHRASES: readonly string[] = [
  'تمت معاينة الأعمال والموقع مطابق',
  'تم متابعة الرش مرتين باليوم',
  'جاري استكمال الأعمال وفق الجدول',
] as const
