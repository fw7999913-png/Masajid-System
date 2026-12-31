import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DAILY_VISIT_V2_PREFIX,
  type DailyVisitV2Payload,
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import { buildUtf8ZipBlob, downloadRafidZipBundle } from '../lib/rafidZip'
import {
  buildEmptyContractorDefects,
  buildReadableVisitSummary,
  countDefectPhotos,
  countRafidPhotos,
  generateVisitRafidText,
  getAttachmentsForSection,
  getRafidSections,
  parseVisitToDailyV2,
  serializeDailyVisitPayload,
  sharePhotosWithSections,
  unsharePhotoFromSection,
} from './dailyVisitState'

function makeAtt(id: string, overrides?: Partial<AttachmentRecord>): AttachmentRecord {
  return {
    id,
    projectId: 'proj-1',
    scopeType: 'visit',
    visitId: 'visit-1',
    observationId: null,
    formSubmissionId: null,
    formContextKey: null,
    formFieldKey: null,
    originalFilename: `${id}.jpg`,
    mediaType: 'image/jpeg',
    byteSize: 512,
    caption: '',
    createdBy: 'sup-1',
    createdByName: 'المشرف الأول',
    createdAt: '2026-12-12T08:00:00.000Z',
    canEdit: true,
    ...overrides,
  }
}

function makeVisit(overrides?: Partial<VisitRecord>): VisitRecord {
  return {
    id: 'visit-1',
    projectId: 'proj-1',
    occurredAt: '2026-12-12T08:00:00.000Z',
    notes: '',
    followUpActions: '',
    createdBy: 'sup-1',
    createdByName: 'المشرف الأول',
    createdAt: '2026-12-12T08:05:00.000Z',
    updatedAt: '2026-12-12T08:05:00.000Z',
    canEdit: true,
    attachments: [],
    observations: [],
    ...overrides,
  }
}

function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
    reader.readAsArrayBuffer(blob)
  })
}

interface ParsedZipEntry {
  path: string
  localFlags: number
  centralFlags: number
  crc32: number
  data: Uint8Array
}

function parseZipBinary(bytes: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8')

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0)

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  const entries: ParsedZipEntry[] = []
  let ptr = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(ptr, true)).toBe(0x02014b50) // Central Directory Header signature
    const centralFlags = view.getUint16(ptr + 8, true)
    const crc32 = view.getUint32(ptr + 16, true)
    const size = view.getUint32(ptr + 20, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localOffset = view.getUint32(ptr + 42, true)
    const cdName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen))

    // Verify matching Local File Header (0x04034b50)
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50)
    const localFlags = view.getUint16(localOffset + 6, true)
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLen))
    expect(localName).toBe(cdName)

    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const data = bytes.subarray(dataStart, dataStart + size)

    entries.push({ path: cdName, localFlags, centralFlags, crc32, data })
    ptr += 46 + nameLen + extraLen + commentLen
  }

  return entries
}

describe('Daily Field Visit V2 & Rafid Office Station — Codec, Sharing, Contractor Defects Exclusion & UTF-8 ZIP', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('encodes & decodes MASAJID_DAILY_V2 cleanly with zero base64, enforces <= 10,000 chars with valid JSON, and preserves legacy visits', () => {
    const payload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      internalFollowUpNote: 'متابعة المقاول غدًا صباحًا',
      sections: [
        { id: 'plastering', label: 'اللياسة', note: 'تم استلام البؤج والأوتار' },
        { id: 'electrical', label: 'أعمال الكهرباء', note: 'تم تمديد المواسير data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==' },
        { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'عيوب المقاول (داخلي)', note: 'ميل في الجدار الشرقي', isInternal: true },
      ],
      photoSections: {
        'att-1': ['plastering'],
        'att-def': [CONTRACTOR_DEFECTS_SECTION_ID],
      },
      contractorDefects: buildEmptyContractorDefects('2026-12-12T08:00:00.000Z'),
    }

    const encoded = serializeDailyVisitPayload(payload, '2026-12-12T08:00:00.000Z')
    expect(encoded.startsWith(DAILY_VISIT_V2_PREFIX)).toBe(true)
    expect(encoded.length).toBeLessThanOrEqual(10000)
    expect(encoded).not.toContain('data:image/')
    expect(encoded).not.toContain(';base64,')

    const parsed = parseVisitToDailyV2(
      makeVisit({
        followUpActions: encoded,
        attachments: [makeAtt('att-1'), makeAtt('att-def')],
      }),
    )
    expect(parsed.isLegacy).toBe(false)
    expect(parsed.payload.sections).toHaveLength(3)
    expect(parsed.payload.photoSections['att-1']).toEqual(['plastering'])
    expect(parsed.payload.contractorDefects.internalOnly).toBe(true)
    expect(parsed.payload.contractorDefects.excludeFromRafid).toBe(true)
    expect(parsed.payload.contractorDefects.notes).toBe('ميل في الجدار الشرقي')
    expect(parsed.payload.contractorDefects.attachmentIds).toEqual(['att-def'])

    // Massive payload stress test: 30 sections with 1500-char notes each -> MUST stay <= 10,000 chars AND remain 100% valid JSON
    const hugePayload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      internalFollowUpNote: 'ملاحظة داخلية '.repeat(120),
      sections: Array.from({ length: 30 }, (_, i) => ({
        id: `sec_${i + 1}`,
        label: `قسم متابعة ميدانية رقم ${i + 1}`,
        note: `تفاصيل أعمال الموقع للبند ${i + 1} `.repeat(80),
      })),
      photoSections: {},
      contractorDefects: buildEmptyContractorDefects('2026-12-12T08:00:00.000Z'),
    }
    const hugeEncoded = serializeDailyVisitPayload(hugePayload, '2026-12-12T08:00:00.000Z')
    expect(hugeEncoded.length).toBeLessThanOrEqual(10000)
    expect(hugeEncoded.startsWith(DAILY_VISIT_V2_PREFIX)).toBe(true)
    expect(() => JSON.parse(hugeEncoded.slice(DAILY_VISIT_V2_PREFIX.length))).not.toThrow()
    const parsedHuge = parseVisitToDailyV2(makeVisit({ followUpActions: hugeEncoded }))
    expect(parsedHuge.isLegacy).toBe(false)

    // Backward compatibility with legacy plain-text visits (pre-V2)
    const legacyVisit = makeVisit({
      notes: 'متابعة صب النظافة والميدة',
      followUpActions: 'استكمال رش الخرسانة يوميًا',
      attachments: [makeAtt('legacy-p1')],
      observations: [
        {
          id: 'obs-1',
          projectId: 'proj-1',
          visitId: 'visit-1',
          categoryCode: null,
          categoryLabel: null,
          description: 'فحص منسوب الردم',
          location: 'القاعة',
          status: 'open',
          notes: 'مطلوب دمك إضافي',
          createdBy: 'sup-1',
          createdByName: 'المشرف الأول',
          createdAt: '2026-12-12T08:00:00.000Z',
          updatedAt: '2026-12-12T08:00:00.000Z',
          canEdit: true,
          attachments: [makeAtt('legacy-obs-p2', { scopeType: 'observation', observationId: 'obs-1' })],
        },
      ],
    })
    const legacyParsed = parseVisitToDailyV2(legacyVisit)
    expect(legacyParsed.isLegacy).toBe(true)
    expect(legacyParsed.allAttachments.map((a) => a.id)).toEqual(['legacy-p1', 'legacy-obs-p2'])
    expect(legacyParsed.payload.sections).toHaveLength(1)
    expect(legacyParsed.payload.sections[0]!.note).toContain('متابعة صب النظافة والميدة')
    expect(legacyParsed.payload.sections[0]!.note).toContain('استكمال رش الخرسانة يوميًا')
    expect(legacyParsed.payload.sections[0]!.note).toContain('فحص منسوب الردم')
    expect(legacyParsed.payload.photoSections['legacy-p1']).toEqual(['legacy_general'])
    expect(legacyParsed.payload.photoSections['legacy-obs-p2']).toEqual(['legacy_general'])
  })

  it('shares photos across sections and unshares from additional section without deleting the origin photo', () => {
    const att1 = makeAtt('att-1')
    const att2 = makeAtt('att-2')
    const basePayload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      internalFollowUpNote: '',
      sections: [{ id: 'plastering', label: 'اللياسة', note: 'استلام البؤج' }],
      photoSections: { 'att-1': ['plastering'], 'att-2': ['plastering'] },
      contractorDefects: buildEmptyContractorDefects('2026-12-12T08:00:00.000Z'),
    }

    // Share att-1 with 'clay_boards' (preset auto-added to sections)
    const shared = sharePhotosWithSections(basePayload, ['att-1'], ['clay_boards'])
    expect(shared.sections.some((s) => s.id === 'clay_boards')).toBe(true)
    expect(shared.photoSections['att-1']).toEqual(['plastering', 'clay_boards'])
    expect(shared.photoSections['att-2']).toEqual(['plastering'])

    const plasteringPhotos = getAttachmentsForSection('plastering', [att1, att2], shared.photoSections)
    expect(plasteringPhotos[0]).toMatchObject({ isShared: true, isOriginHere: true })
    expect(plasteringPhotos[1]).toMatchObject({ isShared: false, isOriginHere: true })

    const clayPhotos = getAttachmentsForSection('clay_boards', [att1, att2], shared.photoSections)
    expect(clayPhotos).toHaveLength(1)
    expect(clayPhotos[0]).toMatchObject({ isShared: true, isOriginHere: false })

    // Attempting to unshare from ORIGIN section ('plastering') MUST keep it intact
    const triedOriginUnshare = unsharePhotoFromSection(shared, 'att-1', 'plastering')
    expect(triedOriginUnshare.photoSections['att-1']).toEqual(['plastering', 'clay_boards'])

    // Unsharing from ADDITIONAL section ('clay_boards') removes ONLY from clay_boards while preserving origin
    const afterUnshare = unsharePhotoFromSection(shared, 'att-1', 'clay_boards')
    expect(afterUnshare.photoSections['att-1']).toEqual(['plastering'])
    expect(getAttachmentsForSection('clay_boards', [att1, att2], afterUnshare.photoSections)).toHaveLength(0)
    expect(getAttachmentsForSection('plastering', [att1, att2], afterUnshare.photoSections)).toHaveLength(2)
  })

  it('strictly excludes internal contractor defects section and internal follow-up note from Rafid text and ZIP bundle', async () => {
    const attPlaster = makeAtt('att-plaster', { mediaType: 'image/jpeg' })
    const attDefect = makeAtt('att-defect', { mediaType: 'image/png' })

    const payload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      internalFollowUpNote: 'تنبيه سري للمشرف فقط لا يظهر في رافد',
      sections: [
        { id: 'plastering', label: 'اللياسة', note: 'تم استلام البؤج والأوتار' },
        { id: 'clay_boards', label: 'ألواح الطين', note: 'تم تركيب الألواح' },
        {
          id: CONTRACTOR_DEFECTS_SECTION_ID,
          label: 'عيوب المقاول (داخلي)',
          note: 'عيب جسيم: تعشيش خرساني مخفي من المقاول',
          isInternal: true,
        },
      ],
      photoSections: {
        'att-plaster': ['plastering', 'clay_boards'], // Shared photo across 2 Rafid sections
        'att-defect': [CONTRACTOR_DEFECTS_SECTION_ID], // Internal-only defect photo
      },
      contractorDefects: {
        sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
        internalOnly: true,
        excludeFromRafid: true,
        notes: 'عيب جسيم: تعشيش خرساني مخفي من المقاول',
        attachmentIds: ['att-defect'],
        recordedAt: '2026-12-12T08:00:00.000Z',
      },
    }

    // 1. Photo counts & section filters
    expect(getRafidSections(payload).map((s) => s.id)).toEqual(['plastering', 'clay_boards'])
    expect(countRafidPhotos([attPlaster, attDefect], payload.photoSections)).toBe(1)
    expect(countDefectPhotos([attPlaster, attDefect], payload.photoSections)).toBe(1)

    // 2. Rafid report text (full & single-section) MUST NOT include contractor defects or internal follow-up
    const rafidText = generateVisitRafidText({
      mosqueName: 'مسجد الهدى',
      occurredAtIso: '2026-12-12T08:00:00.000Z',
      supervisorName: 'م. خالد',
      payload,
    })
    expect(rafidText).toContain('اللياسة')
    expect(rafidText).toContain('ألواح الطين')
    expect(rafidText).toContain('2026/12/12')
    expect(rafidText).not.toContain('عيوب المقاول')
    expect(rafidText).not.toContain('تعشيش خرساني')
    expect(rafidText).not.toContain('تنبيه سري للمشرف')

    const readableSummary = buildReadableVisitSummary(payload, '2026-12-12T08:00:00.000Z')
    expect(readableSummary).not.toContain('عيوب المقاول')
    expect(readableSummary).not.toContain('تعشيش خرساني')

    // 3. Verify generated ZIP bundle via downloadRafidZipBundle (capture Blob & inspect raw binary headers!)
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0xff, 0xd9])
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      // Must NEVER even fetch the internal contractor defect attachment!
      expect(url).not.toContain('att-defect')
      return new Response(fakeJpeg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
    })

    let capturedBlob: Blob | null = null
    let capturedFilename = ''
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj) => {
      capturedBlob = obj as Blob
      return 'blob:rafid-test-zip'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      capturedFilename = this.download
    })

    const res = await downloadRafidZipBundle({
      mosqueName: 'مسجد الهدى',
      occurredAtIso: '2026-12-12T08:00:00.000Z',
      supervisorName: 'م. خالد',
      payload,
      allAttachments: [attPlaster, attDefect],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1) // Only att-plaster fetched once!
    expect(res.exportedSections).toBe(2)
    expect(res.exportedPhotos).toBe(2) // Duplicated cleanly into both Rafid section folders
    expect(capturedFilename).toContain('حزمة_رافد_مسجد الهدى_2026-12-12')
    expect(capturedFilename.endsWith('.zip')).toBe(true)
    expect(capturedBlob).not.toBeNull()

    const zipBytes = await blobToUint8Array(capturedBlob!)
    const entries = parseZipBinary(zipBytes)

    // Verify files inside ZIP: text file + duplicated shared photo in both Rafid folders, ZERO contractor defects!
    expect(entries.map((e) => e.path)).toEqual([
      'نصوص_تقارير_رافد.txt',
      'اللياسة/اللياسة_01.jpg',
      'ألواح الطين/ألواح الطين_01.jpg',
    ])
    expect(entries.some((e) => e.path.includes('عيوب'))).toBe(false)

    // Verify UTF-8 flag (0x0800) is set in BOTH Local File Header AND Central Directory Header for EVERY entry!
    for (const entry of entries) {
      expect(entry.localFlags & 0x0800).toBe(0x0800)
      expect(entry.centralFlags & 0x0800).toBe(0x0800)
    }

    // Verify UTF-8 BOM (\uFEFF = 0xEF, 0xBB, 0xBF) at the start of `نصوص_تقارير_رافد.txt`
    const txtEntry = entries[0]!
    expect(Array.from(txtEntry.data.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    const txtContent = new TextDecoder('utf-8', { ignoreBOM: true }).decode(txtEntry.data)
    expect(txtContent.startsWith('\uFEFF')).toBe(true)
    expect(txtContent).toContain('مسجد الهدى')
    expect(txtContent).not.toContain('عيوب المقاول')
    expect(txtContent).not.toContain('تعشيش خرساني')

    // Verify image bytes match intact
    expect(Array.from(entries[1]!.data)).toEqual(Array.from(fakeJpeg))
    expect(Array.from(entries[2]!.data)).toEqual(Array.from(fakeJpeg))
  })

  it('builds a valid UTF-8 ZIP directly with buildUtf8ZipBlob including accurate CRC-32', async () => {
    const encoder = new TextEncoder()
    const payloadBytes = encoder.encode('\uFEFFاختبار عربي')
    const blob = buildUtf8ZipBlob([{ path: 'مجلد عربي/ملف_01.txt', data: payloadBytes }])
    const bytes = await blobToUint8Array(blob)
    const entries = parseZipBinary(bytes)
    expect(entries).toHaveLength(1)
    expect(entries[0]!.path).toBe('مجلد عربي/ملف_01.txt')
    expect(entries[0]!.localFlags).toBe(0x0800)
    expect(entries[0]!.centralFlags).toBe(0x0800)
    expect(entries[0]!.crc32).not.toBe(0)
    expect(Array.from(entries[0]!.data)).toEqual(Array.from(payloadBytes))
  })

  it('round-trips visitReason (preset & free text), photoMeta (zoom/voiceNote), and excludes sections with prepareForRafid=false from Rafid exports', () => {
    const occurredAt = '2027-01-01T08:05:00.000Z'
    const payload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      visitReason: 'اجتماع فني طارئ مع الاستشاري',
      internalFollowUpNote: 'مراجعة جدول الصب القادم',
      sections: [
        { id: 'plastering', label: 'اللياسة', note: 'تم استلام البؤج والأوتار', prepareForRafid: true },
        { id: 'quick_shots', label: 'لقطات سريعة', note: 'صور مجمعة', prepareForRafid: false },
        { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'عيوب المقاول (داخلي)', note: 'ملاحظة داخلية خاصة', isInternal: true },
      ],
      photoSections: {
        'att-plaster': ['plastering'],
        'att-quick': ['quick_shots'],
        'att-int': [CONTRACTOR_DEFECTS_SECTION_ID],
      },
      photoMeta: {
        'att-plaster': {
          zoom: '2x',
          capturedAt: occurredAt,
          voiceNote: 'ملاحظة صوتية على اللياسة',
        },
        'att-quick': {
          zoom: '0.5x',
          capturedAt: occurredAt,
        },
      },
      contractorDefects: buildEmptyContractorDefects(occurredAt),
    }

    const encoded = serializeDailyVisitPayload(payload, occurredAt)
    expect(encoded.startsWith(DAILY_VISIT_V2_PREFIX)).toBe(true)
    expect(encoded.length).toBeLessThanOrEqual(10000)

    const parsed = parseVisitToDailyV2(
      makeVisit({
        occurredAt,
        followUpActions: encoded,
        attachments: [makeAtt('att-plaster'), makeAtt('att-quick'), makeAtt('att-int')],
      }),
    )

    expect(parsed.isLegacy).toBe(false)
    expect(parsed.payload.visitReason).toBe('اجتماع فني طارئ مع الاستشاري')
    expect(parsed.payload.photoMeta?.['att-plaster']).toEqual({
      zoom: '2x',
      capturedAt: occurredAt,
      voiceNote: 'ملاحظة صوتية على اللياسة',
    })
    expect(parsed.payload.photoMeta?.['att-quick']?.zoom).toBe('0.5x')

    const rafidSecs = getRafidSections(parsed.payload)
    expect(rafidSecs.map((s) => s.id)).toEqual(['plastering'])

    const summary = buildReadableVisitSummary(parsed.payload, occurredAt)
    expect(summary).toContain('اجتماع فني طارئ مع الاستشاري')
    expect(summary).toContain('اللياسة')
    expect(summary).not.toContain('لقطات سريعة')
    expect(summary).not.toContain('ملاحظة داخلية خاصة')

    const rafidText = generateVisitRafidText({
      mosqueName: 'مسجد بن باز',
      occurredAtIso: occurredAt,
      supervisorName: 'مدير النظام',
      payload: parsed.payload,
    })
    expect(rafidText).toContain('سبب الزيارة: اجتماع فني طارئ مع الاستشاري')
    expect(rafidText).toContain('اللياسة')
    expect(rafidText).not.toContain('لقطات سريعة')
    expect(rafidText).not.toContain('ملاحظة داخلية خاصة')
  })
})
