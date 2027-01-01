import { describe, expect, it } from 'vitest'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DAILY_VISIT_V2_PREFIX,
  QUICK_SHOTS_SECTION_ID,
  type DailyVisitV2Payload,
} from '../../../../shared/dailyVisit'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import {
  buildContractorWhatsappMessage,
  buildRafidBasketPlan,
  buildUtf8ZipBytes,
  computeUpdatedPhotoSorting,
  mergeDeduplicatedNotes,
  resolveVisitSortingSummary,
} from '../../../../shared/rafidSorting'

function makeAtt(id: string, overrides?: Partial<AttachmentRecord>): AttachmentRecord {
  return {
    id,
    projectId: 'proj-1',
    scopeType: 'visit',
    visitId: 'visit-1',
    observationId: null,
    originalFilename: `${id}.jpg`,
    mediaType: 'image/jpeg',
    byteSize: 256,
    caption: '',
    createdBy: 'sup-1',
    createdByName: 'م. أحمد',
    createdAt: '2027-01-01T08:00:00.000Z',
    canEdit: true,
    ...overrides,
  }
}

function makeVisit(
  id: string,
  occurredAt: string,
  payload: Partial<DailyVisitV2Payload>,
  attachments: AttachmentRecord[],
  overrides?: Partial<VisitRecord>,
): VisitRecord {
  const fullPayload: DailyVisitV2Payload = {
    v: 2,
    rafidStatus: 'pending',
    rafidUploadedAt: null,
    visitReason: 'متابعة دورية',
    internalFollowUpNote: '',
    sections: [],
    photoSections: {},
    contractorDefects: {
      sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
      internalOnly: true,
      excludeFromRafid: true,
      notes: '',
      attachmentIds: [],
      recordedAt: occurredAt,
    },
    ...payload,
  }
  return {
    id,
    projectId: 'proj-1',
    occurredAt,
    notes: '',
    followUpActions: `${DAILY_VISIT_V2_PREFIX}${JSON.stringify(fullPayload)}`,
    createdBy: 'sup-1',
    createdByName: 'م. أحمد',
    createdAt: occurredAt,
    updatedAt: occurredAt,
    canEdit: true,
    attachments,
    observations: [],
    ...overrides,
  }
}

function parseZipPaths(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8')
  let eocdOffset = -1
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0)
  const total = view.getUint16(eocdOffset + 10, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)
  const paths: string[] = []
  let ptr = cdOffset
  for (let i = 0; i < total; i++) {
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    paths.push(decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)))
    ptr += 46 + nameLen + extraLen + commentLen
  }
  return paths
}

describe('Rafid Sorting Station — Multi-section, Cumulative Bulk, Deduplication, ZIP & PDF Exclusion', () => {
  it('supports multi-section assignment, primarySection validation, and cumulative bulk updates without erasing existing sections', () => {
    // 1. Photo starts in quick_shots (pending) -> adding plastering strips quick_shots and marks sorted
    const afterFirst = computeUpdatedPhotoSorting(
      {
        sections: [QUICK_SHOTS_SECTION_ID],
        primarySection: QUICK_SHOTS_SECTION_ID,
        isStarred: false,
        isExcluded: false,
        sortStatus: 'pending',
        internalStatus: 'open',
      },
      { addSections: ['plastering'] },
    )
    expect(afterFirst.sections).toEqual(['plastering'])
    expect(afterFirst.primarySection).toBe('plastering')
    expect(afterFirst.sortStatus).toBe('sorted')

    // 2. Cumulative bulk update adds electrical + plumbing WITHOUT removing plastering
    const afterBulk = computeUpdatedPhotoSorting(afterFirst, {
      addSections: ['electrical', 'plumbing'],
      isStarred: true,
    })
    expect(afterBulk.sections).toEqual(['plastering', 'electrical', 'plumbing'])
    expect(afterBulk.primarySection).toBe('plastering')
    expect(afterBulk.isStarred).toBe(true)

    // 3. Explicit primary section change validates membership
    const changedPrimary = computeUpdatedPhotoSorting(afterBulk, {
      primarySection: 'electrical',
    })
    expect(changedPrimary.primarySection).toBe('electrical')

    // 4. Removing the current primary falls back cleanly to another concrete section
    const removedPrimary = computeUpdatedPhotoSorting(changedPrimary, {
      removeSections: ['electrical'],
    })
    expect(removedPrimary.sections).toEqual(['plastering', 'plumbing'])
    expect(removedPrimary.primarySection).toBe('plastering')
  })

  it('maintains 100% backward compatibility with legacy single-section photos and flags quick_shots as pending', () => {
    const legacyVisit = makeVisit(
      'v-legacy',
      '2026-12-20T09:00:00.000Z',
      {
        sections: [{ id: 'plastering', label: 'اللياسة', note: 'تم استلام البؤج والأوتار' }],
        photoSections: {
          'att-old-plaster': ['plastering'],
          'att-quick': [QUICK_SHOTS_SECTION_ID],
        },
      },
      [
        makeAtt('att-old-plaster', { visitId: 'v-legacy' }),
        makeAtt('att-quick', { visitId: 'v-legacy' }),
      ],
    )

    const summary = resolveVisitSortingSummary(legacyVisit)
    expect(summary.pendingCount).toBe(1)
    expect(summary.readyForRafidCount).toBe(1)
    const oldPhoto = summary.photos.find((p) => p.attachment.id === 'att-old-plaster')!
    const quickPhoto = summary.photos.find((p) => p.attachment.id === 'att-quick')!
    expect(oldPhoto.sections).toEqual(['plastering'])
    expect(oldPhoto.primarySection).toBe('plastering')
    expect(oldPhoto.sortStatus).toBe('sorted')
    expect(quickPhoto.sortStatus).toBe('pending')
  })

  it('deduplicates repeated notes across visits into clean count summaries', () => {
    const merged = mergeDeduplicatedNotes([
      'تم متابعة الرش مرتين باليوم\nتم استلام البؤج والأوتار',
      'تم متابعة الرش مرتين باليوم',
      'تم متابعة الرش مرتين باليوم',
      'تم متابعة الرش مرتين باليوم',
    ])
    expect(merged).toEqual([
      'تم متابعة الرش مرتين باليوم (4 زيارات)',
      'تم استلام البؤج والأوتار',
    ])
  })

  it('produces exact ZIP differences between duplicate vs primary_only modes and excludes داخلي & isExcluded 100%', () => {
    const sharedPhoto = makeAtt('att-shared', {
      visitId: 'v-1',
      sections: ['plastering', 'electrical'],
      primarySection: 'plastering',
      isStarred: true,
      sortStatus: 'sorted',
    })
    const internalPhoto = makeAtt('att-internal', {
      visitId: 'v-1',
      sections: [CONTRACTOR_DEFECTS_SECTION_ID],
      primarySection: CONTRACTOR_DEFECTS_SECTION_ID,
      sortStatus: 'sorted',
    })
    const excludedPhoto = makeAtt('att-excluded', {
      visitId: 'v-1',
      sections: ['plastering'],
      primarySection: 'plastering',
      isExcluded: true,
      sortStatus: 'sorted',
    })

    const v1 = makeVisit(
      'v-1',
      '2027-01-01T08:00:00.000Z',
      {
        sections: [
          { id: 'plastering', label: 'اللياسة', note: 'تم متابعة الرش' },
          { id: 'electrical', label: 'أعمال الكهرباء', note: 'تم تمديد المواسير' },
          { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'عيوب المقاول (داخلي)', note: 'شرخ سري بالمقاول', isInternal: true },
        ],
        photoSections: {
          'att-shared': ['plastering', 'electrical'],
          'att-internal': [CONTRACTOR_DEFECTS_SECTION_ID],
          'att-excluded': ['plastering'],
        },
      },
      [sharedPhoto, internalPhoto, excludedPhoto],
    )
    const v2 = makeVisit(
      'v-2',
      '2027-01-02T08:00:00.000Z',
      {
        sections: [{ id: 'plastering', label: 'اللياسة', note: 'تم متابعة الرش' }],
        photoSections: {},
      },
      [],
    )

    const summaries = [resolveVisitSortingSummary(v1), resolveVisitSortingSummary(v2)]

    // Mode A: duplicate in every section folder
    const dupPlan = buildRafidBasketPlan({
      mosqueName: 'مسجد بن باز',
      visitSummaries: summaries,
      selectedVisitIds: ['v-1', 'v-2'],
      sharedMode: 'duplicate',
    })
    expect(dupPlan.internalExcludedCount).toBe(1)
    expect(dupPlan.manualExcludedCount).toBe(1)
    expect(dupPlan.totalExportFiles).toBe(2) // shared photo copied to BOTH plastering & electrical
    expect(dupPlan.mergedSummaryText).toContain('تم متابعة الرش (2 زيارات)')
    expect(dupPlan.mergedSummaryText).not.toContain('شرخ سري')
    expect(dupPlan.mergedSummaryText).not.toContain('داخلي')

    const dummyJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    const dupZip = buildUtf8ZipBytes([
      { path: 'نصوص_تقارير_رافد.txt', data: new TextEncoder().encode(`\uFEFF${dupPlan.mergedSummaryText}`) },
      ...dupPlan.folders.flatMap((f) =>
        f.photos.map((p) => ({ path: `${f.folderName}/${p.fileName}`, data: dummyJpg })),
      ),
    ])
    const dupPaths = parseZipPaths(dupZip)
    expect(dupPaths).toEqual([
      'نصوص_تقارير_رافد.txt',
      '01_اللياسة/2027-01-01_اللياسة_01.jpg',
      '02_أعمال_الكهرباء/2027-01-01_أعمال_الكهرباء_01.jpg',
    ])

    // Mode B: primary_only (once in primary section folder only!)
    const primaryPlan = buildRafidBasketPlan({
      mosqueName: 'مسجد بن باز',
      visitSummaries: summaries,
      selectedVisitIds: ['v-1', 'v-2'],
      sharedMode: 'primary_only',
    })
    expect(primaryPlan.totalExportFiles).toBe(1) // ONLY in plastering (primarySection)
    const primaryZip = buildUtf8ZipBytes([
      { path: 'نصوص_تقارير_رافد.txt', data: new TextEncoder().encode(`\uFEFF${primaryPlan.mergedSummaryText}`) },
      ...primaryPlan.folders.flatMap((f) =>
        f.photos.map((p) => ({ path: `${f.folderName}/${p.fileName}`, data: dummyJpg })),
      ),
    ])
    const primaryPaths = parseZipPaths(primaryZip)
    expect(primaryPaths).toEqual([
      'نصوص_تقارير_رافد.txt',
      '01_اللياسة/2027-01-01_اللياسة_01.jpg',
    ])

    // Contractor WhatsApp message
    const wa = buildContractorWhatsappMessage({
      mosqueName: 'مسجد بن باز',
      items: [{ dateYmd: '2027-01-01', note: 'معالجة ميل الجدار الشرقي', photoCount: 2 }],
    })
    expect(wa).toContain('مسجد بن باز')
    expect(wa).toContain('معالجة ميل الجدار الشرقي')
    expect(wa).toContain('2 صور')
  })
})
