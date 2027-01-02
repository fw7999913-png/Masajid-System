// Offline / Masajid-Preview.html demo dataset & in-memory state for the unified approvals engine.
import type {
  ApprovalCommitteeMember,
  ApprovalCommitteeRecord,
  ApprovalListFilter,
  ApprovalRequestDetail,
  ApprovalRequestSummary,
  ApprovalRoutingMode,
  ApprovalSignerCandidate,
  ApprovalTemplateRecord,
} from '../../../../shared/approvals'
import type { ModuleKey } from '../../../../shared/projects'

export const DEMO_SIGNERS: readonly ApprovalSignerCandidate[] = [
  {
    id: 'sup-demo-1',
    name: 'م. عبدالله القحطاني',
    jobTitle: 'المشرف الميداني',
    isAdmin: false,
    canApplyOfficialStamp: false,
    moduleAccess: { projects: 'supervisor', inventory: 'hidden', management: 'hidden' },
  },
  {
    id: 'mgr-demo-2',
    name: 'م. فهد السبيعي',
    jobTitle: 'مدير المشاريع',
    isAdmin: false,
    canApplyOfficialStamp: false,
    moduleAccess: { projects: 'dept_manager', inventory: 'viewer', management: 'viewer' },
  },
  {
    id: 'fin-demo-3',
    name: 'أ. خالد العتيبي',
    jobTitle: 'المدير المالي',
    isAdmin: false,
    canApplyOfficialStamp: false,
    moduleAccess: { projects: 'hidden', inventory: 'dept_manager', management: 'dept_manager' },
  },
  {
    id: 'exec-demo-4',
    name: 'أ. سعد الدوسري',
    jobTitle: 'المدير التنفيذي',
    isAdmin: true,
    canApplyOfficialStamp: true,
    moduleAccess: { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' },
  },
]

const DEMO_DOC_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="980" viewBox="0 0 720 980">
    <rect width="720" height="980" fill="#ffffff"/>
    <rect x="24" y="24" width="672" height="932" rx="12" fill="none" stroke="#d5e5df" stroke-width="2"/>
    <rect x="48" y="48" width="624" height="86" rx="10" fill="#f2f8f5"/>
    <text x="648" y="88" font-family="sans-serif" font-size="22" font-weight="700" fill="#0f766e" text-anchor="end">جمعية عمارة بيوت الله</text>
    <text x="648" y="116" font-family="sans-serif" font-size="14" fill="#46655d" text-anchor="end">نموذج وثيقة رسمية — معاينة محرك الاعتمادات المباشر</text>
    <line x1="48" y1="158" x2="672" y2="158" stroke="#0f766e" stroke-width="2"/>
    <text x="648" y="200" font-family="sans-serif" font-size="18" font-weight="700" fill="#102a24" text-anchor="end">بيانات الوثيقة والمستخلص</text>
    <rect x="48" y="220" width="624" height="190" rx="8" fill="#fafcfb" stroke="#dce8e3"/>
    <line x1="48" y1="268" x2="672" y2="268" stroke="#e4eeea"/>
    <line x1="48" y1="316" x2="672" y2="316" stroke="#e4eeea"/>
    <line x1="48" y1="364" x2="672" y2="364" stroke="#e4eeea"/>
    <text x="648" y="250" font-family="sans-serif" font-size="14" fill="#2c4942" text-anchor="end">المشروع: جامع الرحمة — حي الياسمين</text>
    <text x="648" y="298" font-family="sans-serif" font-size="14" fill="#2c4942" text-anchor="end">المرحلة: أعمال التكييف والكهرباء (الدفعة الثالثة)</text>
    <text x="648" y="346" font-family="sans-serif" font-size="14" fill="#2c4942" text-anchor="end">تاريخ الرفع: 2026/12/30</text>
    <text x="648" y="394" font-family="sans-serif" font-size="14" fill="#2c4942" text-anchor="end">الحالة: بانتظار استكمال التوقيعات</text>
    <rect x="48" y="444" width="624" height="170" rx="8" fill="#ffffff" stroke="#e4eeea"/>
    <text x="648" y="482" font-family="sans-serif" font-size="14" fill="#35554d" text-anchor="end">تُختم التوقيعات الإلكترونية كحبر شفاف عالي الدقة مباشرة فوق هذه الورقة الأصلية</text>
    <text x="648" y="514" font-family="sans-serif" font-size="14" fill="#35554d" text-anchor="end">دون تغيير الترويسة أو تنسيق الجداول، وتُقفل نهائيًا بعد اكتمال جميع التوقيعات.</text>
    <line x1="48" y1="680" x2="672" y2="680" stroke="#cde0d9" stroke-dasharray="6 4"/>
    <text x="648" y="712" font-family="sans-serif" font-size="15" font-weight="700" fill="#0f766e" text-anchor="end">منطقة التوقيعات والاعتمادات</text>
  </svg>`,
)

export const DEMO_DOCUMENT_IMAGE_URL = `data:image/svg+xml;charset=utf-8,${DEMO_DOC_SVG}`

const INITIAL_DEMO_REQUESTS: ApprovalRequestDetail[] = [
  {
    id: 'demo-appr-1',
    moduleKey: 'projects',
    projectId: 'proj-1',
    projectName: 'جامع الرحمة — حي الياسمين',
    title: 'اعتماد مستخلص أعمال التكييف رقم 3',
    description: 'مستخلص الدفعة الثالثة لأعمال التكييف المركزي بعد مطابقة الكميات ميدانيًا.',
    status: 'pending',
    routingMode: 'parallel',
    sourceMediaType: 'image/png',
    sourceFilename: 'مستخلص-التكييف-3.pdf',
    sourceByteSize: 412000,
    pageCount: 1,
    hasStampedFile: true,
    appendSignaturePage: false,
    verificationCode: null,
    lockedAt: null,
    returnReason: null,
    rejectionReason: null,
    cycleNumber: 1,
    createdBy: 'mgr-demo-2',
    createdByName: 'م. فهد السبيعي',
    createdAt: '2026-12-29T08:30:00.000Z',
    updatedAt: '2026-12-30T09:15:00.000Z',
    totalSteps: 3,
    approvedSteps: 1,
    currentStepOrder: 2,
    currentSignerId: 'sup-demo-1',
    currentSignerName: 'م. عبدالله القحطاني',
    activeSignerIds: ['sup-demo-1', 'exec-demo-4'],
    remainingSignerNames: ['م. عبدالله القحطاني', 'أ. سعد الدوسري'],
    isMyTurn: true,
    steps: [
      {
        id: 'step-1-1',
        requestId: 'demo-appr-1',
        cycleNumber: 1,
        stepOrder: 1,
        signerUserId: 'mgr-demo-2',
        signerName: 'م. فهد السبيعي',
        signerRoleLabel: 'مدير المشاريع',
        status: 'approved',
        coordPage: 1,
        coordXPct: 66,
        coordYPct: 74,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: 'saved',
        actionNote: null,
        actedAt: '2026-12-29T10:00:00.000Z',
      },
      {
        id: 'step-1-2',
        requestId: 'demo-appr-1',
        cycleNumber: 1,
        stepOrder: 2,
        signerUserId: 'sup-demo-1',
        signerName: 'م. عبدالله القحطاني',
        signerRoleLabel: 'المشرف الميداني',
        status: 'active',
        coordPage: 1,
        coordXPct: 36,
        coordYPct: 74,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: null,
        actionNote: null,
        actedAt: null,
      },
      {
        id: 'step-1-3',
        requestId: 'demo-appr-1',
        cycleNumber: 1,
        stepOrder: 3,
        signerUserId: 'exec-demo-4',
        signerName: 'أ. سعد الدوسري',
        signerRoleLabel: 'المدير التنفيذي',
        status: 'active',
        coordPage: 1,
        coordXPct: 6,
        coordYPct: 74,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: null,
        actionNote: null,
        actedAt: null,
      },
    ],
    previousCycleSteps: [],
    canSignNow: true,
    canEdit: false,
    canResubmit: false,
    canArchive: false,
  },
  {
    id: 'demo-appr-2',
    moduleKey: 'projects',
    projectId: 'proj-2',
    projectName: 'مسجد الهدى — حي النرجس',
    title: 'محضر استلام ابتدائي لأعمال الدهانات',
    description: 'محضر الاستلام الابتدائي بعد معالجة جميع ملاحظات قائمة العيوب.',
    status: 'approved',
    routingMode: 'sequential',
    sourceMediaType: 'image/png',
    sourceFilename: 'محضر-استلام-دهانات.pdf',
    sourceByteSize: 298000,
    pageCount: 1,
    hasStampedFile: true,
    appendSignaturePage: true,
    verificationCode: 'MSJ-20261228-A4F9C210',
    lockedAt: '2026-12-28T13:20:00.000Z',
    returnReason: null,
    rejectionReason: null,
    cycleNumber: 1,
    createdBy: 'sup-demo-1',
    createdByName: 'م. عبدالله القحطاني',
    createdAt: '2026-12-27T07:00:00.000Z',
    updatedAt: '2026-12-28T13:20:00.000Z',
    totalSteps: 2,
    approvedSteps: 2,
    currentStepOrder: null,
    currentSignerId: null,
    currentSignerName: null,
    activeSignerIds: [],
    remainingSignerNames: [],
    isMyTurn: false,
    steps: [
      {
        id: 'step-2-1',
        requestId: 'demo-appr-2',
        cycleNumber: 1,
        stepOrder: 1,
        signerUserId: 'sup-demo-1',
        signerName: 'م. عبدالله القحطاني',
        signerRoleLabel: 'المشرف الميداني',
        status: 'approved',
        coordPage: 1,
        coordXPct: 62,
        coordYPct: 75,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: 'saved',
        actionNote: null,
        actedAt: '2026-12-27T11:30:00.000Z',
      },
      {
        id: 'step-2-2',
        requestId: 'demo-appr-2',
        cycleNumber: 1,
        stepOrder: 2,
        signerUserId: 'mgr-demo-2',
        signerName: 'م. فهد السبيعي',
        signerRoleLabel: 'مدير المشاريع',
        status: 'approved',
        coordPage: 1,
        coordXPct: 14,
        coordYPct: 75,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: 'saved',
        actionNote: null,
        actedAt: '2026-12-28T13:20:00.000Z',
      },
    ],
    previousCycleSteps: [],
    canSignNow: false,
    canEdit: false,
    canResubmit: false,
    canArchive: false,
  },
  {
    id: 'demo-appr-3',
    moduleKey: 'projects',
    projectId: 'proj-3',
    projectName: 'مسجد الإحسان — حي العارض',
    title: 'أمر تغيير توريد سجاد المحراب',
    description: 'طلب اعتماد فرق الكمية لسجاد الصف الأول والمحراب.',
    status: 'returned',
    routingMode: 'sequential',
    sourceMediaType: 'image/png',
    sourceFilename: 'أمر-تغيير-سجاد.pdf',
    sourceByteSize: 185000,
    pageCount: 1,
    hasStampedFile: false,
    appendSignaturePage: false,
    verificationCode: null,
    lockedAt: null,
    returnReason: 'يرجى إرفاق عرض السعر المحدّث ومطابقة المساحة بالمتر المربع.',
    rejectionReason: null,
    cycleNumber: 1,
    createdBy: 'sup-demo-1',
    createdByName: 'م. عبدالله القحطاني',
    createdAt: '2026-12-26T09:00:00.000Z',
    updatedAt: '2026-12-27T14:40:00.000Z',
    totalSteps: 2,
    approvedSteps: 0,
    currentStepOrder: null,
    currentSignerId: null,
    currentSignerName: null,
    activeSignerIds: [],
    remainingSignerNames: [],
    isMyTurn: false,
    steps: [
      {
        id: 'step-3-1',
        requestId: 'demo-appr-3',
        cycleNumber: 1,
        stepOrder: 1,
        signerUserId: 'mgr-demo-2',
        signerName: 'م. فهد السبيعي',
        signerRoleLabel: 'مدير المشاريع',
        status: 'invalidated',
        coordPage: 1,
        coordXPct: 62,
        coordYPct: 74,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: 'saved',
        actionNote: null,
        actedAt: '2026-12-26T12:00:00.000Z',
      },
      {
        id: 'step-3-2',
        requestId: 'demo-appr-3',
        cycleNumber: 1,
        stepOrder: 2,
        signerUserId: 'fin-demo-3',
        signerName: 'أ. خالد العتيبي',
        signerRoleLabel: 'المدير المالي',
        status: 'returned',
        coordPage: 1,
        coordXPct: 14,
        coordYPct: 74,
        boxWPct: 26,
        boxHPct: 12,
        signatureSource: null,
        actionNote: 'يرجى إرفاق عرض السعر المحدّث ومطابقة المساحة بالمتر المربع.',
        actedAt: '2026-12-27T14:40:00.000Z',
      },
    ],
    previousCycleSteps: [],
    canSignNow: false,
    canEdit: true,
    canResubmit: true,
    canArchive: true,
  },
]

const demoStore: ApprovalRequestDetail[] = INITIAL_DEMO_REQUESTS.map((r) => structuredClone(r))

const demoTemplates: ApprovalTemplateRecord[] = [
  {
    id: 'demo-tpl-1',
    moduleKey: 'projects',
    name: 'قالب المستخلصات (مشرف + مدير مشاريع + تنفيذي)',
    appendSignaturePage: false,
    slots: [
      { stepOrder: 1, signerUserId: 'sup-demo-1', signerRoleLabel: 'المشرف الميداني', coordPage: 1, coordXPct: 68, coordYPct: 74, boxWPct: 25, boxHPct: 12 },
      { stepOrder: 2, signerUserId: 'mgr-demo-2', signerRoleLabel: 'مدير المشاريع', coordPage: 1, coordXPct: 38, coordYPct: 74, boxWPct: 25, boxHPct: 12 },
      { stepOrder: 3, signerUserId: 'exec-demo-4', signerRoleLabel: 'المدير التنفيذي', coordPage: 1, coordXPct: 8, coordYPct: 74, boxWPct: 25, boxHPct: 12 },
    ],
    createdBy: 'sup-demo-1',
    createdByName: 'م. عبدالله القحطاني',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
  },
]

const demoCommittees: ApprovalCommitteeRecord[] = [
  {
    id: 'demo-comm-1',
    moduleKey: 'projects',
    name: 'لجنة اعتماد المستخلصات',
    routingMode: 'parallel',
    members: [
      { signerUserId: 'mgr-demo-2', signerRoleLabel: 'مدير المشاريع' },
      { signerUserId: 'fin-demo-3', signerRoleLabel: 'المدير المالي' },
      { signerUserId: 'exec-demo-4', signerRoleLabel: 'المدير التنفيذي' },
    ],
    createdBy: 'sup-demo-1',
    createdByName: 'م. عبدالله القحطاني',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
  },
]

export function demoListApprovals(
  moduleKey?: ModuleKey,
  filter: ApprovalListFilter = 'all',
  query = '',
): ApprovalRequestSummary[] {
  const q = query.trim().toLowerCase()
  return demoStore
    .filter((item) => (!moduleKey ? true : item.moduleKey === moduleKey))
    .filter((item) => {
      if (filter === 'mine') return item.isMyTurn
      if (filter === 'pending') return item.status === 'pending'
      if (filter === 'approved') return item.status === 'approved'
      if (filter === 'returned') return item.status === 'returned' || item.status === 'rejected'
      return true
    })
    .filter((item) =>
      !q
        ? true
        : item.title.toLowerCase().includes(q) ||
          item.createdByName.toLowerCase().includes(q) ||
          (item.projectName?.toLowerCase().includes(q) ?? false) ||
          (item.remainingSignerNames?.some((n) => n.toLowerCase().includes(q)) ?? false),
    )
    .map((item) => ({ ...item }))
}

export function demoGetApproval(id: string): ApprovalRequestDetail | undefined {
  const found = demoStore.find((r) => r.id === id)
  return found ? structuredClone(found) : undefined
}

export function demoArchiveApproval(id: string): boolean {
  const idx = demoStore.findIndex((r) => r.id === id)
  if (idx < 0) return false
  demoStore.splice(idx, 1)
  return true
}

export function demoListTemplates(moduleKey?: ModuleKey): ApprovalTemplateRecord[] {
  return demoTemplates
    .filter((t) => (!moduleKey ? true : t.moduleKey === moduleKey))
    .map((t) => structuredClone(t))
}

export function demoListCommittees(moduleKey?: ModuleKey): ApprovalCommitteeRecord[] {
  return demoCommittees
    .filter((c) => (!moduleKey ? true : c.moduleKey === moduleKey))
    .map((c) => structuredClone(c))
}

export function demoCreateCommittee(
  moduleKey: ModuleKey,
  name: string,
  routingMode: ApprovalRoutingMode,
  members: ApprovalCommitteeMember[],
): ApprovalCommitteeRecord {
  const now = new Date().toISOString()
  const rec: ApprovalCommitteeRecord = {
    id: `demo-comm-${Date.now()}`,
    moduleKey,
    name,
    routingMode,
    members: members.map((m) => ({ ...m })),
    createdBy: 'sup-demo-1',
    createdByName: 'م. عبدالله القحطاني',
    createdAt: now,
    updatedAt: now,
  }
  demoCommittees.unshift(rec)
  return structuredClone(rec)
}

export function demoArchiveCommittee(id: string): void {
  const idx = demoCommittees.findIndex((c) => c.id === id)
  if (idx >= 0) demoCommittees.splice(idx, 1)
}

export function demoSignCurrent(id: string): ApprovalRequestDetail | undefined {
  const target = demoStore.find((r) => r.id === id)
  if (!target || target.status !== 'pending') return undefined
  const activeIdx = target.steps.findIndex((s) => s.status === 'active')
  if (activeIdx < 0) return undefined
  const now = new Date().toISOString()
  target.steps[activeIdx]!.status = 'approved'
  target.steps[activeIdx]!.signatureSource = 'saved'
  target.steps[activeIdx]!.actedAt = now
  target.approvedSteps += 1
  target.hasStampedFile = true
  target.updatedAt = now

  const remaining = target.steps.filter((s) => s.status === 'active' || s.status === 'waiting')
  if (remaining.length > 0) {
    if (target.routingMode === 'sequential') {
      const next = target.steps.find((s) => s.status === 'waiting')
      if (next) next.status = 'active'
    }
    const nextActive = target.steps.find((s) => s.status === 'active') ?? null
    target.currentStepOrder = nextActive?.stepOrder ?? null
    target.currentSignerId = nextActive?.signerUserId ?? null
    target.currentSignerName = nextActive?.signerName ?? null
    target.remainingSignerNames = remaining.map((s) => s.signerName)
    target.activeSignerIds = target.steps.filter((s) => s.status === 'active').map((s) => s.signerUserId)
    target.isMyTurn = false
    target.canSignNow = false
  } else {
    target.status = 'approved'
    target.lockedAt = now
    target.verificationCode = 'MSJ-DEMO-20261230'
    target.currentStepOrder = null
    target.currentSignerId = null
    target.currentSignerName = null
    target.remainingSignerNames = []
    target.activeSignerIds = []
    target.isMyTurn = false
    target.canSignNow = false
  }
  return structuredClone(target)
}

export function demoReturnCurrent(id: string, reason: string): ApprovalRequestDetail | undefined {
  const target = demoStore.find((r) => r.id === id)
  if (!target || target.status !== 'pending') return undefined
  const activeIdx = target.steps.findIndex((s) => s.status === 'active')
  if (activeIdx < 0) return undefined
  const now = new Date().toISOString()
  for (let i = 0; i < target.steps.length; i += 1) {
    if (i === activeIdx) {
      target.steps[i]!.status = 'returned'
      target.steps[i]!.actionNote = reason
      target.steps[i]!.actedAt = now
    } else {
      target.steps[i]!.status = 'invalidated'
    }
  }
  target.status = 'returned'
  target.returnReason = reason
  target.hasStampedFile = false
  target.approvedSteps = 0
  target.currentStepOrder = null
  target.currentSignerId = null
  target.currentSignerName = null
  target.remainingSignerNames = []
  target.activeSignerIds = []
  target.isMyTurn = false
  target.canSignNow = false
  target.canEdit = true
  target.canResubmit = true
  target.canArchive = true
  target.updatedAt = now
  return structuredClone(target)
}
