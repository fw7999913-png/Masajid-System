import {
  formatInvDateTime,
  formatInvNumber,
  INV_FORM_TEMPLATES,
  type InvItemDto,
  type InvOperationDto,
} from './contracts'
import { INV_ESIGN_DEFAULT_SIGNER_ROLE } from './esignSchema'
import {
  INV_SURVEY_INITIATIVES,
  INV_SURVEY_OPTIONS,
  INV_SURVEY_QUESTIONS,
  type InvSurveyDto,
  type InvSurveyOptionKey,
  type InvSurveyQuestionKey,
} from './surveySchema'

/**
 * Official letterhead & fixed dark-green footer constants for
 * Jam'iyat Emarat Buyut Allah (جمعية عمارة بيوت الله بالمدينة المنورة).
 * All numbers strictly use English digits (0-9).
 */
export const INV_OFFICIAL_LETTERHEAD = {
  organizationNameAr: 'جمعية عمارة بيوت الله بالمدينة المنورة',
  organizationSubAr: 'نظام المخزون والجرد السنوي والاعتماد',
  footerAddressAr: 'المدينة المنورة طريق الملك عبد العزيز',
  footerPhone: '0148480300',
  footerMobile: '0506262888',
  footerEmail: 'info@emaratmadina.org',
  footerWebsite: 'www.emaratmadina.org',
} as const

export type InvHandoverFormKey =
  | 'ho_mnt'
  | 'ho_care'
  | 'ho_cab'
  | 'ho_aro_dev'
  | 'ho_aro_refill'
  | 'ho_bid'
  | 'ho_carpet'
  | 'ho_spray'
  | 'ho_audio'

export type InvOfficialFormKey = 'inventory12' | InvHandoverFormKey

export type InvCanonicalCategoryCode = 'quran' | 'maintenance' | 'care' | 'fragrance' | 'shattaf' | 'assets'

export interface InvOfficialFormMeta {
  readonly key: InvOfficialFormKey
  readonly labelAr: string
  readonly shortLabelAr: string
  readonly pages: number
  readonly categoryCode: InvCanonicalCategoryCode | null
}

/**
 * Exact 10 Official Forms in mandatory reference order matching `inventory_preview.html`:
 * 1. Full Annual Inventory (12 pages)
 * 2–10. The 9 Official Handover Forms + Beneficiary Satisfaction Survey (2 pages each)
 */
export const INV_OFFICIAL_FORMS: readonly InvOfficialFormMeta[] = [
  {
    key: 'inventory12',
    labelAr: 'ملف الجرد السنوي الكامل (12 صفحة)',
    shortLabelAr: 'الجرد الكامل (12 ص)',
    pages: 12,
    categoryCode: null,
  },
  {
    key: 'ho_mnt',
    labelAr: 'محضر تسليم أدوات الصيانة + استبانة الرضى',
    shortLabelAr: 'محضر الصيانة',
    pages: 2,
    categoryCode: 'maintenance',
  },
  {
    key: 'ho_care',
    labelAr: 'محضر تسليم أدوات العناية + استبانة الرضى',
    shortLabelAr: 'محضر العناية',
    pages: 2,
    categoryCode: 'care',
  },
  {
    key: 'ho_cab',
    labelAr: 'محضر تسليم المصاحف والدواليب + استبانة الرضى',
    shortLabelAr: 'محضر المصاحف',
    pages: 2,
    categoryCode: 'quran',
  },
  {
    key: 'ho_aro_dev',
    labelAr: 'محضر تسليم جهاز تعطير أروماتك AF3000 + استبانة الرضى',
    shortLabelAr: 'جهاز التعطير',
    pages: 2,
    categoryCode: 'fragrance',
  },
  {
    key: 'ho_aro_refill',
    labelAr: 'محضر تسليم عبوة عطر أروماتك AF3000 + استبانة الرضى',
    shortLabelAr: 'عبوة العطر',
    pages: 2,
    categoryCode: 'fragrance',
  },
  {
    key: 'ho_bid',
    labelAr: 'محضر تسليم الشطافات الحلزونية + استبانة الرضى',
    shortLabelAr: 'محضر الشطافات',
    pages: 2,
    categoryCode: 'shattaf',
  },
  {
    key: 'ho_carpet',
    labelAr: 'محضر تسليم سجاد للمساجد (مدات) + استبانة الرضى',
    shortLabelAr: 'محضر السجاد',
    pages: 2,
    categoryCode: 'care',
  },
  {
    key: 'ho_spray',
    labelAr: 'محضر تسليم معطر سجاد للمساجد + استبانة الرضى',
    shortLabelAr: 'معطر السجاد',
    pages: 2,
    categoryCode: 'care',
  },
  {
    key: 'ho_audio',
    labelAr: 'استلام أجهزة صوتيات للمساجد + استبانة الرضى',
    shortLabelAr: 'محضر الصوتيات',
    pages: 2,
    categoryCode: 'maintenance',
  },
] as const

export const INV_HANDOVER_FORMS: readonly InvOfficialFormMeta[] = INV_OFFICIAL_FORMS.filter(
  (f) => f.key !== 'inventory12',
)

/** Maps all 9 `INV_FORM_TEMPLATES` keys from `contracts.ts` to the exact official handover key. */
export const CONTRACT_TEMPLATE_TO_OFFICIAL_FORM: Record<string, InvHandoverFormKey> = {
  quran_delivery: 'ho_cab',
  maintenance_delivery: 'ho_mnt',
  care_delivery: 'ho_care',
  fragrance_delivery: 'ho_aro_dev',
  shattaf_delivery: 'ho_bid',
  assets_custody: 'ho_audio',
  general_dispense: 'ho_carpet',
  external_dispense: 'ho_care',
  supply_receipt: 'ho_cab',
}

export interface InvCommitteeConfig {
  chairman: string
  members: string[]
  ceo: string
  decisionText: string
}

export const DEFAULT_INV_COMMITTEE: InvCommitteeConfig = {
  chairman: 'مشعل هديبان السهلي',
  members: ['احمد عبدالعزيز الرحيلي', 'فيصل عبدالله الحازمي', 'خالد هلال العلوي'],
  ceo: 'عبدالرحمن سليمان الدويش',
  decisionText:
    'لقرب انتهاء العام الحالي {YEAR}م لقد تقرر تشكيل لجنة لجرد جميع المواد وجميع موجودات الجمعية',
}

export interface InvAnnualTableHeaders {
  item: string
  opening: string
  inQty: string
  total: string
  outQty: string
  diff: string
  deficit: string
  surplus: string
  carry: string
  astQty: string
  astCond: string
  astLoc: string
}

export const DEFAULT_ANNUAL_TABLE_HEADERS: InvAnnualTableHeaders = {
  item: 'الصنف',
  opening: 'الرصيد أول الفترة',
  inQty: 'المواد الموردة خلال الفترة',
  total: 'الإجمالي',
  outQty: 'المواد المصروفة خلال الفترة',
  diff: 'فرق الجرد',
  deficit: 'العجز',
  surplus: 'الزيادة',
  carry: 'الرصيد المرحل لعام',
  astQty: 'عدد',
  astCond: 'حالة الصنف',
  astLoc: 'مكان الصنف',
}

export interface InvAnnualSectionDef {
  readonly categoryCode: InvCanonicalCategoryCode
  readonly labelAr: string
  readonly fullTitleAr: string
  readonly page1: number
  readonly page2?: number
}

export const INV_ANNUAL_SECTIONS: readonly InvAnnualSectionDef[] = [
  {
    categoryCode: 'quran',
    labelAr: 'المصاحف والدواليب',
    fullTitleAr: 'بيان بنوعية وكمية المواد الموردة لمشروع توزيع المصاحف والدواليب',
    page1: 2,
    page2: 3,
  },
  {
    categoryCode: 'maintenance',
    labelAr: 'أدوات الصيانة',
    fullTitleAr: 'بيان بنوعية وكمية المواد الموردة لمشروع الصيانة',
    page1: 4,
    page2: 5,
  },
  {
    categoryCode: 'care',
    labelAr: 'أدوات العناية',
    fullTitleAr: 'بيان بنوعية وكمية المواد الموردة لمشروع العناية',
    page1: 6,
    page2: 7,
  },
  {
    categoryCode: 'fragrance',
    labelAr: 'مواد التعطير',
    fullTitleAr: 'بيان بنوعية وكمية المواد الموردة لمشروع أجهزة التعطير (أروماتك)',
    page1: 8,
    page2: 9,
  },
  {
    categoryCode: 'shattaf',
    labelAr: 'الشطافات الحلزونية',
    fullTitleAr: 'بيان بنوعية وكمية المواد الموردة لمشروع الشطافات الحلزونية',
    page1: 10,
    page2: 11,
  },
  {
    categoryCode: 'assets',
    labelAr: 'موجودات الجمعية',
    fullTitleAr: 'استمارة جرد موجودات الجمعية',
    page1: 12,
  },
] as const

export interface InvAnnualQuickJump {
  readonly sheetNumber: number
  readonly labelAr: string
}

export const INV_ANNUAL_QUICK_JUMPS: readonly InvAnnualQuickJump[] = [
  { sheetNumber: 1, labelAr: '1. القرار' },
  { sheetNumber: 2, labelAr: '2-3. المصاحف' },
  { sheetNumber: 4, labelAr: '4-5. الصيانة' },
  { sheetNumber: 6, labelAr: '6-7. العناية' },
  { sheetNumber: 8, labelAr: '8-9. التعطير' },
  { sheetNumber: 10, labelAr: '10-11. الشطافات' },
  { sheetNumber: 12, labelAr: '12. الموجودات' },
] as const

export interface InvDualMaintenanceRow {
  id: string
  elec: string
  elecQty: string
  plumb: string
  plumbQty: string
  note: string
}

export interface InvStandardHandoverRow {
  id: string
  item: string
  qty: string
  unit: string
  note: string
}

export interface InvHandoverEsignBlock {
  hasElectronicSignature: boolean
  signatureData: string | null
  signerName: string
  signerRole: string
  signerPhone: string
  signedAtFormatted: string
}

export interface InvHandoverSurveyData {
  initiatives: string[]
  answers: Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>>
  suggestions: string
  adminMessage: string
  newsChannel: string
  respondentName: string
  respondentPhone: string
}

export interface InvHandoverDocumentData {
  key: InvHandoverFormKey
  layoutType: 'mnt_dual' | 'standard'
  yearNumber: number
  isLinkedToOperation: boolean
  sourceOperationId: string | null
  operationCode: string
  operationStatus: string | null
  title: string
  mosqueBannerTemplate: string
  intro: string
  delivererTitle: string
  receiverTitle: string
  mosque: string
  district: string
  deliverer: string
  receiver: string
  date: string
  mobile: string
  idNum: string
  regNum: string
  dualRows: InvDualMaintenanceRow[]
  standardRows: InvStandardHandoverRow[]
  esign: InvHandoverEsignBlock
  survey: InvHandoverSurveyData
}

interface HandoverTemplateSeed {
  readonly layoutType: 'mnt_dual' | 'standard'
  readonly title: string
  readonly mosqueBanner: string
  readonly intro: string
  readonly delivererTitle: string
  readonly receiverTitle: string
  readonly regCode: string
  readonly dualRows?: readonly { elec: string; plumb: string }[]
  readonly standardRows?: readonly { item: string; unit: string }[]
}

const HANDOVER_TEMPLATE_SEEDS: Record<InvHandoverFormKey, HandoverTemplateSeed> = {
  ho_mnt: {
    layoutType: 'mnt_dual',
    title: 'محضر تسليم أدوات الصيانة للمساجد',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع الصيانة في ({MOSQUE})',
    intro:
      'ضمن مبادرات ومشروع جمعية عمارة بيوت الله بالمدينة المنورة تم تنفيذ هذا المشروع المبارك للعام {YEAR}م والمسجل في الجمعية برقم 860000329 حيث تم تزويد المسجد الموضح أدناه بالأدوات حسب البيان.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم : أتعهد بتركيب جميع الأدوات',
    regCode: '860000329',
    dualRows: [
      { elec: 'قاعدة قلم كبير مفرد', plumb: 'شفاط مقاس كبير' },
      { elec: 'قاعدة قلم كبير مزدوج', plumb: 'شفاط مقاس وسط' },
      { elec: 'قلم لد طويل', plumb: 'محبس زاوية' },
      { elec: 'قاعدة قلم صغير مفرد', plumb: 'كباس إيطالي' },
      { elec: 'قلم لد صغير', plumb: 'رأس شطاف' },
      { elec: 'كوع لد 30 واط أبيض', plumb: 'شطاف كامل' },
      { elec: 'مفتاح مكيف 7*7', plumb: 'سيفون عربي' },
      { elec: 'مفتاح مكيف 7*14', plumb: 'سيفون إفرنجي تعبئة جانبية' },
      { elec: 'لمبة رمش', plumb: 'لي سخان 60 سم' },
      { elec: 'مفتاح ثلاثي 7*7', plumb: 'لي سخان 80 سم' },
      { elec: 'مفتاح ثنائي 7*7', plumb: 'شطرطون سباكة' },
      { elec: 'فيش كهرباء ثلاثي 7*7', plumb: 'خلاط مغسلة' },
      { elec: 'كوع لد 12 واط أبيض', plumb: 'هراب مغسلة' },
      { elec: '', plumb: 'كالون باب' },
    ],
  },
  ho_care: {
    layoutType: 'standard',
    title: 'محضر تسليم أدوات العناية للمساجد',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع العناية في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع العناية للعام {YEAR}م والمسجل بالجمعية برقم 530000294 بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '530000294',
    standardRows: [
      { item: 'جالون كلور (كلوركس) عبوة 30 لتر', unit: 'جالون' },
      { item: 'جالون مطهر عبوة 30 لتر', unit: 'جالون' },
      { item: 'جالون صابون أيدي عبوة 30 لتر', unit: 'جالون' },
      { item: 'منظف زجاج عبوة 4 لتر', unit: 'عبوة' },
      { item: 'منظف زجاج بخاخ سعة 600 مل', unit: 'عبوة' },
      { item: 'عبوة صابون أيدي 500 مل', unit: 'عبوة' },
    ],
  },
  ho_cab: {
    layoutType: 'standard',
    title: 'استلام مصاحف ودواليب',
    mosqueBanner: 'بيان بالاستلام — المواد الموردة لمشروع المصاحف والدواليب في ({MOSQUE})',
    intro:
      'ضمن مبادرات ومشاريع جمعية عمارة بيوت الله بالمدينة المنورة تم تنفيذ هذا المشروع المبارك للعام {YEAR}م والمسجل في الجمعية برقم 350001531 حيث تم تزويد المسجد بالمصاحف والدواليب حسب البيان أدناه:',
    delivererTitle: 'أمين المستودع / المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '350001531',
    standardRows: [
      { item: 'كرتون مصاحف', unit: 'كرتون' },
      { item: 'كرتون مصحف كبير', unit: 'كرتون' },
      { item: 'دولاب حفظ المصاحف', unit: 'حبة' },
    ],
  },
  ho_aro_dev: {
    layoutType: 'standard',
    title: 'محضر تسليم جهاز تعطير أروماتك AF3000',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع أجهزة التعطير في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع توفير أجهزة تعطير أروماتك AF3000 والمسجل بالجمعية برقم 8100530 للعام {YEAR}م ـ بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '8100530',
    standardRows: [{ item: 'جهاز تعطير أروماتك AF3000', unit: 'جهاز' }],
  },
  ho_aro_refill: {
    layoutType: 'standard',
    title: 'محضر تسليم عبوة عطر جهاز تعطير أروماتك AF3000',
    mosqueBanner:
      'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع توفير معطر أجهزة التعطير في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع توفير معطر أجهزة تعطير أروماتك AF3000 والمسجل بالجمعية برقم 8100530 للعام {YEAR}م ـ بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '8100530',
    standardRows: [{ item: 'عبوة معطر 500 مل', unit: 'عبوة' }],
  },
  ho_bid: {
    layoutType: 'standard',
    title: 'محضر تسليم شطافات حلزونية للمساجد',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع الشطافات الحلزونية في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع توفير الشطافات الحلزونية للعام {YEAR}م والمسجل بالجمعية برقم 570036638 بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '570036638',
    standardRows: [
      { item: 'شطاف حلزوني', unit: 'حبة' },
      { item: 'لي شطاف حلزوني', unit: 'حبة' },
    ],
  },
  ho_carpet: {
    layoutType: 'standard',
    title: 'محضر تسليم سجاد للمساجد (مدات)',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع سجاد الصلاة في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع العناية بمرحلته برقم 530000294 للعام {YEAR}م بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة - سجاد الصلاة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '530000294',
    standardRows: [{ item: 'سجاد صلاة (مدات)', unit: 'مدة' }],
  },
  ho_spray: {
    layoutType: 'standard',
    title: 'محضر تسليم معطر سجاد للمساجد',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع معطر السجاد في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع العناية للعام {YEAR}م والمسجل بالجمعية برقم 530000294 بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '530000294',
    standardRows: [{ item: 'معطر سجاد سعة 1000 مل', unit: 'عبوة' }],
  },
  ho_audio: {
    layoutType: 'standard',
    title: 'استلام أجهزة صوتيات للمساجد',
    mosqueBanner: 'بيان بالأعمال وبنوعية وكمية المواد الموردة لمشروع الصوتيات في ({MOSQUE})',
    intro:
      'نظراً لقيام جمعية عمارة بيوت الله بالمدينة المنورة بتنفيذ مشروع الصوتيات للعام {YEAR}م والمسجل بالجمعية برقم 530000294 بالتنسيق مع فرع وزارة الشؤون الإسلامية والدعوة والإرشاد بمنطقة المدينة المنورة.',
    delivererTitle: 'المسلِّم',
    receiverTitle: 'المستلم',
    regCode: '530000294',
    standardRows: [{ item: 'أجهزة صوتيات للمساجد', unit: 'طقم' }],
  },
}

const OFFICIAL_FORM_BY_KEY = new Map<string, InvOfficialFormMeta>(
  INV_OFFICIAL_FORMS.map((f) => [f.key, f]),
)

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

/** Converts any Arabic-Indic or Persian digits strictly to English ASCII digits (0-9). */
export function toInvEnglishDigits(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EASTERN_ARABIC_DIGITS.indexOf(d)))
}

/** Normalizes both DB category codes (`quran`, `maintenance`, ...) and shorthand codes (`cab`, `mnt`, ...). */
export function normalizeInvCategoryCode(raw: string | null | undefined): InvCanonicalCategoryCode | null {
  const c = (raw ?? '').trim().toLowerCase()
  if (c === 'quran' || c === 'cab' || c === 'mushaf') return 'quran'
  if (c === 'maintenance' || c === 'mnt') return 'maintenance'
  if (c === 'care' || c === 'cleaning') return 'care'
  if (c === 'fragrance' || c === 'aro' || c === 'aromatic') return 'fragrance'
  if (c === 'shattaf' || c === 'bid' || c === 'bidet') return 'shattaf'
  if (c === 'assets' || c === 'ast' || c === 'custody') return 'assets'
  return null
}

/** Formats a date or ISO timestamp strictly as English YYYY-MM-DD. */
export function formatInvFormDate(value: string | null | undefined): string {
  if (!value) return ''
  const clean = toInvEnglishDigits(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(clean)
  if (isoMatch?.[1]) return isoMatch[1]
  const parsed = new Date(clean)
  if (Number.isNaN(parsed.getTime())) return clean
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Formats an ISO timestamp strictly as English YYYY-MM-DD HH:mm. */
export function formatInvFormDateTime(value: string | null | undefined): string {
  if (!value) return ''
  const formatted = formatInvDateTime(value)
  if (formatted === '—') return ''
  return toInvEnglishDigits(formatted)
}

export function isOfficialFormKey(key: string | null | undefined): key is InvOfficialFormKey {
  return typeof key === 'string' && OFFICIAL_FORM_BY_KEY.has(key)
}

export function isHandoverFormKey(key: string | null | undefined): key is InvHandoverFormKey {
  return typeof key === 'string' && key !== 'inventory12' && OFFICIAL_FORM_BY_KEY.has(key)
}

export function getOfficialFormMeta(key: string | null | undefined): InvOfficialFormMeta {
  if (key && OFFICIAL_FORM_BY_KEY.has(key)) {
    return OFFICIAL_FORM_BY_KEY.get(key)!
  }
  return INV_OFFICIAL_FORMS[0]!
}

/**
 * Resolves any template key (either official `ho_*` key OR `contracts.ts` key like `quran_delivery`)
 * into a valid `InvOfficialFormKey`.
 */
export function coerceOfficialFormKey(rawKey: string | null | undefined): InvOfficialFormKey | null {
  if (!rawKey) return null
  if (isOfficialFormKey(rawKey)) return rawKey
  const mapped = CONTRACT_TEMPLATE_TO_OFFICIAL_FORM[rawKey]
  return mapped ?? null
}

/**
 * Picks the exact handover form key for an operation based on its `formTemplateKey`
 * or its items' category/name.
 */
export function resolveOfficialFormKeyForOperation(
  operation: Pick<InvOperationDto, 'formTemplateKey' | 'opType' | 'dispenseScope' | 'items'>,
): InvHandoverFormKey {
  if (isHandoverFormKey(operation.formTemplateKey)) {
    return operation.formTemplateKey
  }
  if (operation.formTemplateKey === 'fragrance_delivery') {
    const firstName = operation.items[0]?.itemNameAr ?? ''
    return firstName.includes('عبوة') || firstName.includes('معطر') ? 'ho_aro_refill' : 'ho_aro_dev'
  }
  if (operation.formTemplateKey && CONTRACT_TEMPLATE_TO_OFFICIAL_FORM[operation.formTemplateKey]) {
    return CONTRACT_TEMPLATE_TO_OFFICIAL_FORM[operation.formTemplateKey]!
  }

  const firstItem = operation.items[0]
  const cat = normalizeInvCategoryCode(firstItem?.categoryCode)
  if (cat === 'quran') return 'ho_cab'
  if (cat === 'maintenance') return 'ho_mnt'
  if (cat === 'care') {
    const name = firstItem?.itemNameAr ?? ''
    if (name.includes('سجاد') && name.includes('معطر')) return 'ho_spray'
    if (name.includes('سجاد')) return 'ho_carpet'
    return 'ho_care'
  }
  if (cat === 'fragrance') {
    const name = firstItem?.itemNameAr ?? ''
    return name.includes('عبوة') || name.includes('معطر') ? 'ho_aro_refill' : 'ho_aro_dev'
  }
  if (cat === 'shattaf') return 'ho_bid'
  if (cat === 'assets') return 'ho_audio'

  return 'ho_mnt'
}

export interface InvAnnualComputedItem {
  id: string
  nameAr: string
  opening: number
  supplied: number
  total: number
  dispensed: number
  deficit: number
  surplus: number
  carry: number
  condition: string
  location: string
}

/** Computes exact annual inventory sheet columns from an `InvItemDto`. */
export function computeAnnualItemRow(item: InvItemDto): InvAnnualComputedItem {
  const opening = Number.isFinite(item.openingBalance) ? item.openingBalance : 0
  const supplied = Number.isFinite(item.suppliedQty) ? item.suppliedQty : 0
  const total = Number.isFinite(item.totalQty) ? item.totalQty : opening + supplied
  const dispensed = Number.isFinite(item.dispensedQty) ? item.dispensedQty : 0
  const adj = Number.isFinite(item.adjustmentQty) ? item.adjustmentQty : 0
  const deficit = adj < 0 ? Math.abs(adj) : 0
  const surplus = adj > 0 ? adj : 0
  const carry = Number.isFinite(item.remainingQty) ? item.remainingQty : Math.max(0, total - dispensed + adj)

  return {
    id: item.id,
    nameAr: toInvEnglishDigits(item.nameAr),
    opening,
    supplied,
    total,
    dispensed,
    deficit,
    surplus,
    carry,
    condition: toInvEnglishDigits(item.notes?.trim() || 'جيد'),
    location: toInvEnglishDigits(item.subGroup?.trim() || 'مقر الجمعية'),
  }
}

export function formatHandoverMosqueBanner(
  template: string,
  mosque: string,
  district: string,
  forceBlank = false,
): string {
  if (forceBlank) {
    return toInvEnglishDigits(template.replace(/\{MOSQUE\}/g, '....................'))
  }
  const cleanMosque = toInvEnglishDigits(mosque).trim()
  const cleanDistrict = toInvEnglishDigits(district).trim()
  const label = cleanMosque
    ? cleanDistrict
      ? `${cleanMosque} — حي ${cleanDistrict}`
      : cleanMosque
    : 'اسم المسجد'
  return toInvEnglishDigits(template.replace(/\{MOSQUE\}/g, label))
}

function buildSurveyBlock(
  survey: InvSurveyDto | null | undefined,
  operation: InvOperationDto | null | undefined,
): InvHandoverSurveyData {
  if (!survey) {
    return {
      initiatives: [],
      answers: {},
      suggestions: '',
      adminMessage: '',
      newsChannel: '',
      respondentName: toInvEnglishDigits(
        operation?.imamName || operation?.receiverName || '',
      ).trim(),
      respondentPhone: toInvEnglishDigits(operation?.imamPhone || '').trim(),
    }
  }

  const answers: Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>> = {}
  for (const q of INV_SURVEY_QUESTIONS) {
    const entry = survey.answers[q.key]
    if (entry?.optionKey) {
      answers[q.key] = entry.optionKey
    }
  }

  return {
    initiatives: Array.isArray(survey.initiatives) ? [...survey.initiatives] : [],
    answers,
    suggestions: toInvEnglishDigits(survey.suggestions ?? ''),
    adminMessage: toInvEnglishDigits(survey.adminMessage ?? ''),
    newsChannel: toInvEnglishDigits(survey.newsChannel ?? ''),
    respondentName: toInvEnglishDigits(
      survey.respondentName || operation?.imamName || operation?.receiverName || '',
    ),
    respondentPhone: toInvEnglishDigits(survey.respondentPhone || operation?.imamPhone || ''),
  }
}

/**
 * Builds the 2-page handover document data for any of the 9 handover forms,
 * either blank/manual or auto-filled from an `InvOperationDto` (including embedded e-signature + survey).
 */
export function buildHandoverDocumentData(params: {
  formKey: InvHandoverFormKey
  yearNumber: number
  operation?: InvOperationDto | null
  survey?: InvSurveyDto | null
}): InvHandoverDocumentData {
  const seed = HANDOVER_TEMPLATE_SEEDS[params.formKey] ?? HANDOVER_TEMPLATE_SEEDS.ho_care
  const yearNumber =
    Number.isInteger(params.yearNumber) && params.yearNumber >= 2000 && params.yearNumber <= 2200
      ? params.yearNumber
      : 2026
  const op = params.operation ?? null

  const intro = toInvEnglishDigits(seed.intro.replace(/\{YEAR\}/g, String(yearNumber)))

  const blankDualRows: InvDualMaintenanceRow[] = (seed.dualRows ?? []).map((row, idx) => ({
    id: `dual-${idx + 1}`,
    elec: toInvEnglishDigits(row.elec),
    elecQty: '',
    plumb: toInvEnglishDigits(row.plumb),
    plumbQty: '',
    note: '',
  }))

  const blankStandardRows: InvStandardHandoverRow[] = (seed.standardRows ?? []).map((row, idx) => ({
    id: `std-${idx + 1}`,
    item: toInvEnglishDigits(row.item),
    qty: '',
    unit: toInvEnglishDigits(row.unit),
    note: '',
  }))

  if (!op) {
    return {
      key: params.formKey,
      layoutType: seed.layoutType,
      yearNumber,
      isLinkedToOperation: false,
      sourceOperationId: null,
      operationCode: '',
      operationStatus: null,
      title: seed.title,
      mosqueBannerTemplate: seed.mosqueBanner,
      intro,
      delivererTitle: seed.delivererTitle,
      receiverTitle: seed.receiverTitle,
      mosque: '',
      district: '',
      deliverer: '',
      receiver: '',
      date: '',
      mobile: '',
      idNum: '',
      regNum: '',
      dualRows: blankDualRows,
      standardRows: blankStandardRows,
      esign: {
        hasElectronicSignature: false,
        signatureData: null,
        signerName: '',
        signerRole: '',
        signerPhone: '',
        signedAtFormatted: '',
      },
      survey: buildSurveyBlock(null, null),
    }
  }

  const opNote = op.status === 'completed' ? '' : toInvEnglishDigits(op.notes ?? '')
  let dualRows = blankDualRows
  let standardRows = blankStandardRows

  if (seed.layoutType === 'mnt_dual') {
    dualRows = blankDualRows.map((r) => ({ ...r, elecQty: '0', plumbQty: '0', note: '' }))
    for (const line of op.items) {
      const name = toInvEnglishDigits(line.itemNameAr || line.customItemName || '').trim()
      const qtyStr = formatInvNumber(line.quantity)
      const lineNote = toInvEnglishDigits(line.notes ?? '') || opNote
      const matchElec = dualRows.find((r) => r.elec && r.elec.trim() === name)
      if (matchElec) {
        matchElec.elecQty = qtyStr
        matchElec.note = lineNote
        continue
      }
      const matchPlumb = dualRows.find((r) => r.plumb && r.plumb.trim() === name)
      if (matchPlumb) {
        matchPlumb.plumbQty = qtyStr
        matchPlumb.note = lineNote
        continue
      }
      dualRows.push({
        id: `dual-extra-${line.id}`,
        elec: name,
        elecQty: qtyStr,
        plumb: '',
        plumbQty: '0',
        note: lineNote,
      })
    }
  } else if (op.items.length > 0) {
    standardRows = op.items.map((line, idx) => ({
      id: line.id || `op-line-${idx + 1}`,
      item: toInvEnglishDigits(line.itemNameAr || line.customItemName || ''),
      qty: formatInvNumber(line.quantity),
      unit: toInvEnglishDigits(line.unit || 'حبة'),
      note: toInvEnglishDigits(line.notes ?? '') || opNote,
    }))
  }

  const rawSig =
    typeof op.esign?.signatureData === 'string' && op.esign.signatureData.trim().length > 0
      ? op.esign.signatureData.trim()
      : null
  const hasElectronicSignature = rawSig !== null

  return {
    key: params.formKey,
    layoutType: seed.layoutType,
    yearNumber,
    isLinkedToOperation: true,
    sourceOperationId: op.id,
    operationCode: toInvEnglishDigits(op.operationCode),
    operationStatus: op.status,
    title: seed.title,
    mosqueBannerTemplate: seed.mosqueBanner,
    intro,
    delivererTitle: seed.delivererTitle,
    receiverTitle: seed.receiverTitle,
    mosque: toInvEnglishDigits(op.mosqueName ?? '').trim(),
    district: toInvEnglishDigits(op.district ?? '').trim(),
    deliverer: toInvEnglishDigits(op.delivererName ?? '').trim(),
    receiver: toInvEnglishDigits(op.receiverName || op.imamName || '').trim(),
    date: formatInvFormDate(op.operationDate ?? op.createdAt),
    mobile: toInvEnglishDigits(op.esign?.signerPhone || op.imamPhone || '').trim(),
    idNum: toInvEnglishDigits(op.receiverIdNumber ?? '').trim(),
    regNum: toInvEnglishDigits(op.registryNumber || seed.regCode).trim(),
    dualRows,
    standardRows,
    esign: {
      hasElectronicSignature,
      signatureData: rawSig,
      signerName: toInvEnglishDigits(
        op.esign?.signerName || op.imamName || op.receiverName || '',
      ).trim(),
      signerRole: toInvEnglishDigits(
        op.esign?.signerRole || (hasElectronicSignature ? INV_ESIGN_DEFAULT_SIGNER_ROLE : ''),
      ).trim(),
      signerPhone: toInvEnglishDigits(op.esign?.signerPhone || op.imamPhone || '').trim(),
      signedAtFormatted: formatInvFormDateTime(op.esign?.signedAt ?? null),
    },
    survey: buildSurveyBlock(params.survey, op),
  }
}

export function getContractFormTemplateKeys(): string[] {
  return INV_FORM_TEMPLATES.map((t) => t.key)
}

export { INV_SURVEY_INITIATIVES, INV_SURVEY_OPTIONS, INV_SURVEY_QUESTIONS }
