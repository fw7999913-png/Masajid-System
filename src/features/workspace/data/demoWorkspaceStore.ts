// Demo/Offline interactive store for Masajid-Preview.html so all new screens
// (Project Dashboard, Notebook, Documents Vault, Project Issues, Lessons Bank)
// work smoothly on mobile (375px-390px) without a backend server.
import type {
  AllowedDocumentMediaType,
  DocumentCategory,
  IssueDiscipline,
  IssueStatus,
  LessonLearnedRecord,
  NotebookAttachmentRecord,
  NotebookNoteRecord,
  ProjectDocumentRecord,
  ProjectIssueRecord,
  ProjectWorkspaceSummary,
} from '../../../../shared/workspace'
import { isImageMediaType } from '../../../../shared/workspace'

const DEMO_STORAGE_KEY = 'masajid:demo-workspace:v1'

interface DemoWorkspaceState {
  notes: NotebookNoteRecord[]
  documents: ProjectDocumentRecord[]
  issues: ProjectIssueRecord[]
  lessons: LessonLearnedRecord[]
}

const DEMO_SVG_PHOTO_1 =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">' +
      '<rect width="640" height="420" fill="#ecfdf5"/>' +
      '<rect x="28" y="28" width="584" height="364" rx="20" fill="#ffffff" stroke="#a7f3d0" stroke-width="3"/>' +
      '<text x="320" y="195" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#065f46">صورة ميدانية تجريبية</text>' +
      '<text x="320" y="238" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#475569">توثيق عيب لياسة — معاينة محلية</text>' +
      '</svg>',
  )

const DEMO_SVG_PHOTO_2 =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">' +
      '<rect width="640" height="420" fill="#fef2f2"/>' +
      '<rect x="28" y="28" width="584" height="364" rx="20" fill="#ffffff" stroke="#fecaca" stroke-width="3"/>' +
      '<text x="320" y="195" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#991b1b">عيب مقاول — عزل السطح</text>' +
      '<text x="320" y="238" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#64748b">مسحوب تلقائيًا من المتابعة اليومية</text>' +
      '</svg>',
  )

function createInitialState(): DemoWorkspaceState {
  const now = new Date()
  const isoAgo = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString()

  return {
    notes: [
      {
        id: 'demo-note-1',
        projectId: 'demo-project-01',
        title: 'توصية مورد السيراميك',
        body: 'التأكيد على توريد بلاط مضاد للانزلاق لمواضئ الرجال قبل يوم الخميس، مع مطابقة رقم التشغيلة في جميع الكراتين.',
        pinned: true,
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(26),
        updatedAt: isoAgo(5),
        canEdit: true,
        attachments: [
          {
            id: 'demo-natt-1',
            noteId: 'demo-note-1',
            projectId: 'demo-project-01',
            mediaType: 'image/jpeg',
            byteSize: 245760,
            originalFilename: 'عينة-بلاط-المواضئ.jpg',
            isImage: true,
            createdBy: 'demo-supervisor-1',
            createdAt: isoAgo(25),
            canEdit: true,
            previewUrl: DEMO_SVG_PHOTO_1,
          },
        ],
      },
      {
        id: 'demo-note-2',
        projectId: 'demo-project-01',
        title: 'ملاحظة سريعة مع الإمام',
        body: 'تم التنسيق مع إمام المسجد لإغلاق دورة المياه الشرقية خلال فترة اختبار الضغط لمدة 24 ساعة.',
        pinned: false,
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(12),
        updatedAt: isoAgo(12),
        canEdit: true,
        attachments: [],
      },
      {
        id: 'demo-note-general-1',
        projectId: null,
        title: 'قائمة فحص قبل تسليم المساجد للجمعية',
        body: '1. اختبار ضغط السباكة 24 ساعة.\n2. التأكد من لوحة القواطع وترقيم الدوائر.\n3. استلام الضمانات الأصلية للعزل والتكييف.',
        pinned: true,
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(48),
        updatedAt: isoAgo(18),
        canEdit: true,
        attachments: [],
      },
    ],
    documents: [
      {
        id: 'demo-doc-1',
        projectId: 'demo-project-01',
        title: 'عقد صيانة مرافق الوضوء المعتمد',
        category: 'contract',
        notes: 'النسخة الموقّعة شاملة جدول الدفعات ومدة التنفيذ 45 يومًا.',
        pinned: true,
        mediaType: 'application/pdf',
        byteSize: 1_450_000,
        originalFilename: 'عقد-صيانة-مرافق-الوضوء.pdf',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(96),
        updatedAt: isoAgo(48),
        canEdit: true,
      },
      {
        id: 'demo-doc-2',
        projectId: 'demo-project-01',
        title: 'مخطط السباكة والصرف المعتمد',
        category: 'plans',
        notes: 'يشمل ميول الصفايات وخطوط التغذية الساخنة والباردة.',
        pinned: false,
        mediaType: 'application/pdf',
        byteSize: 3_200_000,
        originalFilename: 'مخطط-السباكة-المعتمد.pdf',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(72),
        updatedAt: isoAgo(72),
        canEdit: true,
      },
      {
        id: 'demo-doc-3',
        projectId: 'demo-project-01',
        title: 'جدول الكميات والمواصفات (BOQ)',
        category: 'boq',
        notes: 'ملف إكسل مرجعي للبنود والكميات المعتمدة.',
        pinned: false,
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        byteSize: 420_000,
        originalFilename: 'جدول-الكميات-مرافق-الوضوء.xlsx',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(60),
        updatedAt: isoAgo(60),
        canEdit: true,
      },
    ],
    issues: [
      {
        id: 'visit:demo-visit-01',
        projectId: 'demo-project-01',
        sourceType: 'daily_visit',
        sourceVisitId: 'demo-visit-01',
        sourceVisitOccurredAt: isoAgo(30),
        discipline: 'insulation',
        title: 'عدم استكمال ركوب العزل عند زوايا الصفايات',
        description:
          'لوحظ أثناء المتابعة اليومية عدم رفع العزل المائي 20 سم على الرقبة المحيطة بالصفاية الشمالية، وتم إبلاغ المقاول لإعادة المعالجة قبل اختبار الغمر.',
        status: 'open',
        resolutionNotes: '',
        resolvedAt: null,
        resolvedByName: null,
        photos: [
          {
            id: 'demo-vphoto-1',
            url: DEMO_SVG_PHOTO_2,
            originalFilename: 'عيب-عزل-الصفاية.jpg',
            caption: 'عيب مقاول — عزل السطح',
          },
        ],
        lessonId: null,
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(30),
        updatedAt: isoAgo(30),
        canEdit: true,
      },
      {
        id: 'demo-issue-manual-1',
        projectId: 'demo-project-01',
        sourceType: 'manual',
        sourceVisitId: null,
        sourceVisitOccurredAt: null,
        discipline: 'plastering',
        title: 'تطبيل في لياسة الجدار الغربي للميضأة',
        description: 'عند فحص الطرطشة واللياسة وُجد فراغ بمساحة 1.5م² خلف الجدار الغربي ويحتاج تكسير وإعادة طرطشة مسمارية.',
        status: 'open',
        resolutionNotes: '',
        resolvedAt: null,
        resolvedByName: null,
        photos: [
          {
            id: 'demo-iphoto-1',
            url: DEMO_SVG_PHOTO_1,
            originalFilename: 'تطبيل-اللياسة.jpg',
            caption: null,
          },
        ],
        lessonId: 'demo-lesson-1',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(52),
        updatedAt: isoAgo(52),
        canEdit: true,
      },
      {
        id: 'demo-issue-manual-2',
        projectId: 'demo-project-01',
        sourceType: 'manual',
        sourceVisitId: null,
        sourceVisitOccurredAt: null,
        discipline: 'plumbing',
        title: 'تهريب بسيط في محبس الزاوية رقم 4',
        description: 'تسريب عند وصلة السن الداخلي أثناء اختبار الضغط.',
        status: 'resolved',
        resolutionNotes: 'تم استبدال المحبس وإعادة اختبار الضغط على 6 بار دون نزول.',
        resolvedAt: isoAgo(8),
        resolvedByName: 'المشرف الأول',
        photos: [],
        lessonId: null,
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(70),
        updatedAt: isoAgo(8),
        canEdit: true,
      },
    ],
    lessons: [
      {
        id: 'demo-lesson-1',
        sourceProjectId: 'demo-project-01',
        sourceProjectName: 'صيانة مرافق الوضوء',
        sourceMosqueName: 'مسجد النور التجريبي',
        sourceIssueId: 'demo-issue-manual-1',
        discipline: 'plastering',
        title: 'استلام الطرطشة المسمارية قبل السماح باللياسة',
        mistakeSummary: 'ظهر تطبيل في لياسة جدار الميضأة بسبب بدء المقاول اللياسة قبل رش الطرطشة بالماء لمدة 3 أيام.',
        preventionTip: 'عدم السماح بتركيب البؤج أو اللياسة إلا بعد توثيق استلام الطرطشة الخشنة ورشها بالماء صباحًا ومساءً لمدة 3 أيام كاملة.',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(44),
        updatedAt: isoAgo(44),
        canEdit: true,
      },
      {
        id: 'demo-lesson-2',
        sourceProjectId: 'demo-project-02',
        sourceProjectName: 'ترميم قاعة الصلاة',
        sourceMosqueName: 'مسجد السلام التجريبي',
        sourceIssueId: null,
        discipline: 'insulation',
        title: 'اختبار غمر العزل 48 ساعة قبل طبقة الحماية',
        mistakeSummary: 'ظهور رطوبة حول مواسير الصرف لعدم عمل رقبة مائلة ومعالجة الفواصل حول الفتحات.',
        preventionTip: 'تنفيذ وزرة إسمنتية مائلة (فليتو) حول جميع الصفايات والجدران وإجراء اختبار غمر موثّق بالصور لمدة 48 ساعة قبل اللياسة أو البلاط.',
        createdBy: 'demo-supervisor-2',
        createdByName: 'المشرف الثاني',
        createdAt: isoAgo(120),
        updatedAt: isoAgo(120),
        canEdit: true,
      },
      {
        id: 'demo-lesson-3',
        sourceProjectId: 'demo-project-04',
        sourceProjectName: 'صيانة الإنارة الداخلية',
        sourceMosqueName: 'مسجد النور التجريبي',
        sourceIssueId: null,
        discipline: 'electrical',
        title: 'فصل قواطع الإنارة عن التكييف مع ترقيم واضح',
        mistakeSummary: 'تداخل بعض دوائر الكشافات مع مآخذ الخدمة مما صعّب الصيانة الدورية.',
        preventionTip: 'إلزام المقاول بمخطط أحادي محدث وملصقات مطبوعة داخل لوحة التوزيع لكل قاطع قبل الاستلام الابتدائي.',
        createdBy: 'demo-supervisor-1',
        createdByName: 'المشرف الأول',
        createdAt: isoAgo(200),
        updatedAt: isoAgo(200),
        canEdit: true,
      },
    ],
  }
}

let memoryState: DemoWorkspaceState | null = null

function readState(): DemoWorkspaceState {
  if (memoryState) return memoryState
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DEMO_STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw) as DemoWorkspaceState
      if (parsed && Array.isArray(parsed.notes) && Array.isArray(parsed.documents)) {
        memoryState = parsed
        return memoryState
      }
    }
  } catch {
    // file:// storage restriction fallback
  }
  memoryState = createInitialState()
  return memoryState
}

function writeState(next: DemoWorkspaceState): void {
  memoryState = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore storage quota or file:// restrictions
  }
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

export function getDemoProjectDashboardStats(projectId: string): {
  visitsCount: number
  rafidPendingCount: number
  completedFormsCount: number
  weightedPercent: number
  summary: ProjectWorkspaceSummary
} {
  const st = readState()
  const notebookCount = st.notes.filter((n) => n.projectId === projectId).length
  const documentsCount = st.documents.filter((d) => d.projectId === projectId).length
  const openIssuesCount = st.issues.filter((i) => i.projectId === projectId && i.status === 'open').length
  if (projectId === 'demo-project-01') {
    return {
      visitsCount: 6,
      rafidPendingCount: 2,
      completedFormsCount: 18,
      weightedPercent: 44,
      summary: { notebookCount, documentsCount, openIssuesCount },
    }
  }
  return {
    visitsCount: 3,
    rafidPendingCount: 1,
    completedFormsCount: 11,
    weightedPercent: 27,
    summary: { notebookCount, documentsCount, openIssuesCount },
  }
}

export function demoListNotes(projectId: string | null): NotebookNoteRecord[] {
  const st = readState()
  return st.notes
    .filter((n) => n.projectId === projectId)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
}

export function demoCreateNote(
  projectId: string | null,
  input: { title: string; body: string; pinned?: boolean },
): NotebookNoteRecord {
  const st = readState()
  const now = new Date().toISOString()
  const note: NotebookNoteRecord = {
    id: uid('demo-note'),
    projectId,
    title: input.title.trim(),
    body: input.body.trim(),
    pinned: input.pinned === true,
    createdBy: 'demo-supervisor-1',
    createdByName: 'المشرف الأول',
    createdAt: now,
    updatedAt: now,
    canEdit: true,
    attachments: [],
  }
  writeState({ ...st, notes: [note, ...st.notes] })
  return note
}

export function demoUpdateNote(
  noteId: string,
  patch: { title?: string; body?: string; pinned?: boolean },
): NotebookNoteRecord | null {
  const st = readState()
  let updated: NotebookNoteRecord | null = null
  const notes = st.notes.map((n) => {
    if (n.id !== noteId) return n
    updated = {
      ...n,
      title: patch.title !== undefined ? patch.title.trim() : n.title,
      body: patch.body !== undefined ? patch.body.trim() : n.body,
      pinned: patch.pinned !== undefined ? patch.pinned : n.pinned,
      updatedAt: new Date().toISOString(),
    }
    return updated
  })
  writeState({ ...st, notes })
  return updated
}

export function demoArchiveNote(noteId: string): void {
  const st = readState()
  writeState({ ...st, notes: st.notes.filter((n) => n.id !== noteId) })
}

export function demoAddNoteAttachment(
  noteId: string,
  file: { mediaType: AllowedDocumentMediaType; byteSize: number; originalFilename: string; previewUrl?: string },
): NotebookAttachmentRecord | null {
  const st = readState()
  let created: NotebookAttachmentRecord | null = null
  const notes = st.notes.map((n) => {
    if (n.id !== noteId) return n
    created = {
      id: uid('demo-natt'),
      noteId,
      projectId: n.projectId,
      mediaType: file.mediaType,
      byteSize: file.byteSize,
      originalFilename: file.originalFilename,
      isImage: isImageMediaType(file.mediaType),
      createdBy: 'demo-supervisor-1',
      createdAt: new Date().toISOString(),
      canEdit: true,
      previewUrl: file.previewUrl,
    }
    return { ...n, attachments: [...n.attachments, created], updatedAt: new Date().toISOString() }
  })
  writeState({ ...st, notes })
  return created
}

export function demoArchiveNoteAttachment(noteId: string, attachmentId: string): void {
  const st = readState()
  const notes = st.notes.map((n) =>
    n.id === noteId ? { ...n, attachments: n.attachments.filter((a) => a.id !== attachmentId) } : n,
  )
  writeState({ ...st, notes })
}

export function demoListDocuments(projectId: string): ProjectDocumentRecord[] {
  const st = readState()
  return st.documents
    .filter((d) => d.projectId === projectId)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
}

export function demoCreateDocument(
  projectId: string,
  input: {
    title: string
    category: DocumentCategory
    notes: string
    pinned: boolean
    mediaType: AllowedDocumentMediaType
    byteSize: number
    originalFilename: string
    previewUrl?: string
  },
): ProjectDocumentRecord {
  const st = readState()
  const now = new Date().toISOString()
  const doc: ProjectDocumentRecord = {
    id: uid('demo-doc'),
    projectId,
    title: input.title.trim(),
    category: input.category,
    notes: input.notes.trim(),
    pinned: input.pinned,
    mediaType: input.mediaType,
    byteSize: input.byteSize,
    originalFilename: input.originalFilename,
    createdBy: 'demo-supervisor-1',
    createdByName: 'المشرف الأول',
    createdAt: now,
    updatedAt: now,
    canEdit: true,
    previewUrl: input.previewUrl,
  }
  writeState({ ...st, documents: [doc, ...st.documents] })
  return doc
}

export function demoUpdateDocument(
  docId: string,
  patch: { title?: string; category?: DocumentCategory; notes?: string; pinned?: boolean },
): void {
  const st = readState()
  const documents = st.documents.map((d) =>
    d.id === docId
      ? {
          ...d,
          title: patch.title !== undefined ? patch.title.trim() : d.title,
          category: patch.category !== undefined ? patch.category : d.category,
          notes: patch.notes !== undefined ? patch.notes.trim() : d.notes,
          pinned: patch.pinned !== undefined ? patch.pinned : d.pinned,
          updatedAt: new Date().toISOString(),
        }
      : d,
  )
  writeState({ ...st, documents })
}

export function demoArchiveDocument(docId: string): void {
  const st = readState()
  writeState({ ...st, documents: st.documents.filter((d) => d.id !== docId) })
}

export function demoListIssues(projectId: string): ProjectIssueRecord[] {
  const st = readState()
  return st.issues
    .filter((i) => i.projectId === projectId)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'open' ? -1 : 1
      return b.updatedAt.localeCompare(a.updatedAt)
    })
}

export function demoCreateIssue(
  projectId: string,
  input: { title: string; description: string; discipline: IssueDiscipline; photoUrl?: string; photoName?: string },
): ProjectIssueRecord {
  const st = readState()
  const now = new Date().toISOString()
  const id = uid('demo-issue')
  const issue: ProjectIssueRecord = {
    id,
    projectId,
    sourceType: 'manual',
    sourceVisitId: null,
    sourceVisitOccurredAt: null,
    discipline: input.discipline,
    title: input.title.trim(),
    description: input.description.trim(),
    status: 'open',
    resolutionNotes: '',
    resolvedAt: null,
    resolvedByName: null,
    photos: input.photoUrl
      ? [{ id: `${id}-p`, url: input.photoUrl, originalFilename: input.photoName ?? 'photo.jpg', caption: null }]
      : [],
    lessonId: null,
    createdBy: 'demo-supervisor-1',
    createdByName: 'المشرف الأول',
    createdAt: now,
    updatedAt: now,
    canEdit: true,
  }
  writeState({ ...st, issues: [issue, ...st.issues] })
  return issue
}

export function demoUpdateIssue(
  issueId: string,
  patch: {
    status?: IssueStatus
    resolutionNotes?: string
    discipline?: IssueDiscipline
    title?: string
    description?: string
    lessonId?: string | null
  },
): void {
  const st = readState()
  const now = new Date().toISOString()
  const issues = st.issues.map((item) => {
    if (item.id !== issueId) return item
    const nextStatus = patch.status ?? item.status
    return {
      ...item,
      status: nextStatus,
      resolutionNotes: patch.resolutionNotes !== undefined ? patch.resolutionNotes.trim() : item.resolutionNotes,
      discipline: patch.discipline ?? item.discipline,
      title: patch.title !== undefined ? patch.title.trim() : item.title,
      description: patch.description !== undefined ? patch.description.trim() : item.description,
      lessonId: patch.lessonId !== undefined ? patch.lessonId : item.lessonId,
      resolvedAt: nextStatus === 'resolved' ? now : null,
      resolvedByName: nextStatus === 'resolved' ? 'المشرف الأول' : null,
      updatedAt: now,
    }
  })
  writeState({ ...st, issues })
}

export function demoArchiveIssue(issueId: string): void {
  const st = readState()
  writeState({ ...st, issues: st.issues.filter((i) => i.id !== issueId) })
}

export function demoListLessons(): LessonLearnedRecord[] {
  const st = readState()
  return [...st.lessons].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function demoCreateLesson(input: {
  sourceProjectId: string | null
  sourceProjectName: string
  sourceMosqueName: string
  sourceIssueId: string | null
  discipline: IssueDiscipline
  categoryId?: string
  categoryLabel?: string
  title: string
  mistakeSummary: string
  preventionTip: string
}): LessonLearnedRecord {
  const st = readState()
  const now = new Date().toISOString()
  const lesson: LessonLearnedRecord = {
    id: uid('demo-lesson'),
    ...input,
    categoryId: input.categoryId ?? input.discipline,
    categoryLabel: input.categoryLabel,
    title: input.title.trim(),
    mistakeSummary: input.mistakeSummary.trim(),
    preventionTip: input.preventionTip.trim(),
    createdBy: 'demo-supervisor-1',
    createdByName: 'المشرف الأول',
    createdAt: now,
    updatedAt: now,
    canEdit: true,
  }
  const issues = input.sourceIssueId
    ? st.issues.map((i) => (i.id === input.sourceIssueId ? { ...i, lessonId: lesson.id } : i))
    : st.issues
  writeState({ ...st, lessons: [lesson, ...st.lessons], issues })
  return lesson
}

export function demoUpdateLesson(
  lessonId: string,
  patch: {
    discipline?: IssueDiscipline
    categoryId?: string
    categoryLabel?: string
    title?: string
    mistakeSummary?: string
    preventionTip?: string
  },
): void {
  const st = readState()
  const lessons = st.lessons.map((l) =>
    l.id === lessonId
      ? {
          ...l,
          discipline: patch.discipline ?? l.discipline,
          categoryId: patch.categoryId !== undefined ? patch.categoryId : l.categoryId,
          categoryLabel: patch.categoryLabel !== undefined ? patch.categoryLabel : l.categoryLabel,
          title: patch.title !== undefined ? patch.title.trim() : l.title,
          mistakeSummary: patch.mistakeSummary !== undefined ? patch.mistakeSummary.trim() : l.mistakeSummary,
          preventionTip: patch.preventionTip !== undefined ? patch.preventionTip.trim() : l.preventionTip,
          updatedAt: new Date().toISOString(),
        }
      : l,
  )
  writeState({ ...st, lessons })
}

export function demoArchiveLesson(lessonId: string): void {
  const st = readState()
  writeState({ ...st, lessons: st.lessons.filter((l) => l.id !== lessonId) })
}

export function demoRestoreFromTrash(entityType: string, snapshot: unknown): void {
  if (!snapshot || typeof snapshot !== 'object') return
  const st = readState()
  if (entityType === 'document') {
    const doc = snapshot as ProjectDocumentRecord
    if (!st.documents.some((d) => d.id === doc.id)) {
      writeState({ ...st, documents: [doc, ...st.documents] })
    }
  } else if (entityType === 'issue') {
    const issue = snapshot as ProjectIssueRecord
    if (!st.issues.some((i) => i.id === issue.id)) {
      writeState({ ...st, issues: [issue, ...st.issues] })
    }
  } else if (entityType === 'lesson') {
    const lesson = snapshot as LessonLearnedRecord
    if (!st.lessons.some((l) => l.id === lesson.id)) {
      writeState({ ...st, lessons: [lesson, ...st.lessons] })
    }
  } else if (entityType === 'notebook_note') {
    const note = snapshot as NotebookNoteRecord
    if (!st.notes.some((n) => n.id === note.id)) {
      writeState({ ...st, notes: [note, ...st.notes] })
    }
  } else if (entityType === 'notebook_attachment') {
    const att = snapshot as NotebookAttachmentRecord
    const notes = st.notes.map((n) =>
      n.id === att.noteId && !n.attachments.some((a) => a.id === att.id)
        ? { ...n, attachments: [...n.attachments, att] }
        : n,
    )
    writeState({ ...st, notes })
  }
}
