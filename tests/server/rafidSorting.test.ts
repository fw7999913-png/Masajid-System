import { describe, expect, it } from 'vitest'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  DAILY_VISIT_V2_PREFIX,
  type DailyVisitV2Payload,
} from '../../shared/dailyVisit.ts'
import type { AttachmentRecord, VisitRecord } from '../../shared/field.ts'
import {
  buildRafidBasketPlan,
  resolveVisitSortingSummary,
} from '../../shared/rafidSorting.ts'
import {
  buildRafidPictorialPdfHtml,
  parseRafidExportRequest,
} from '../../server/services/rafidExport.ts'

describe('Server Rafid Export Service (PDF HTML & request validation)', () => {
  it('generates A4 pictorial HTML with 4 photos per page per section and excludes داخلي 100%', () => {
    const photos: AttachmentRecord[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `att-${idx + 1}`,
      projectId: 'proj-1',
      scopeType: 'visit',
      visitId: 'visit-1',
      observationId: null,
      originalFilename: `p${idx + 1}.jpg`,
      mediaType: 'image/jpeg',
      byteSize: 256,
      caption: '',
      sections: ['plastering'],
      primarySection: 'plastering',
      sortStatus: 'sorted',
      createdBy: 'sup-1',
      createdByName: 'م. أحمد',
      createdAt: '2027-01-01T08:00:00.000Z',
      canEdit: true,
    }))
    photos.push({
      id: 'att-secret',
      projectId: 'proj-1',
      scopeType: 'visit',
      visitId: 'visit-1',
      observationId: null,
      originalFilename: 'secret.jpg',
      mediaType: 'image/jpeg',
      byteSize: 256,
      caption: '',
      sections: [CONTRACTOR_DEFECTS_SECTION_ID],
      primarySection: CONTRACTOR_DEFECTS_SECTION_ID,
      sortStatus: 'sorted',
      createdBy: 'sup-1',
      createdByName: 'م. أحمد',
      createdAt: '2027-01-01T08:00:00.000Z',
      canEdit: true,
    })

    const payload: DailyVisitV2Payload = {
      v: 2,
      rafidStatus: 'pending',
      rafidUploadedAt: null,
      visitReason: 'متابعة دورية',
      internalFollowUpNote: 'ملاحظة داخلية خاصة',
      sections: [
        { id: 'plastering', label: 'اللياسة', note: 'تم استلام البؤج والأوتار' },
        { id: CONTRACTOR_DEFECTS_SECTION_ID, label: 'عيوب المقاول (داخلي)', note: 'شرخ سري للمقاول', isInternal: true },
      ],
      photoSections: {},
      contractorDefects: {
        sectionId: CONTRACTOR_DEFECTS_SECTION_ID,
        internalOnly: true,
        excludeFromRafid: true,
        notes: 'شرخ سري للمقاول',
        attachmentIds: ['att-secret'],
        recordedAt: '2027-01-01T08:00:00.000Z',
      },
    }

    const visit: VisitRecord = {
      id: 'visit-1',
      projectId: 'proj-1',
      occurredAt: '2027-01-01T08:00:00.000Z',
      notes: '',
      followUpActions: `${DAILY_VISIT_V2_PREFIX}${JSON.stringify(payload)}`,
      createdBy: 'sup-1',
      createdByName: 'م. أحمد',
      createdAt: '2027-01-01T08:00:00.000Z',
      updatedAt: '2027-01-01T08:00:00.000Z',
      canEdit: true,
      attachments: photos,
      observations: [],
    }

    const plan = buildRafidBasketPlan({
      mosqueName: 'مسجد بن باز',
      visitSummaries: [resolveVisitSortingSummary(visit)],
      selectedVisitIds: ['visit-1'],
      sharedMode: 'duplicate',
    })

    expect(plan.internalExcludedCount).toBe(1)
    expect(plan.totalExportFiles).toBe(5)

    const html = buildRafidPictorialPdfHtml({
      mosqueName: 'مسجد بن باز',
      projectName: 'مشروع مسجد بن باز',
      generatedByName: 'مدير النظام',
      generatedAtIso: '2027-01-01T10:00:00.000Z',
      plan,
      photoDataUris: new Map(
        photos.slice(0, 5).map((p) => [p.id, 'data:image/jpeg;base64,/9j/']),
      ),
    })

    // 5 photos in one section -> 2 A4 pages (4 photos + 1 photo)
    expect(html.match(/<section class="rpt-page">/g)?.length).toBe(2)
    expect(html).toContain('جمعية عمارة بيوت الله')
    expect(html).toContain('مسجد بن باز')
    expect(html).toContain('اللياسة')
    expect(html).toContain('الجزء 1 من 2')
    expect(html).toContain('الجزء 2 من 2')
    expect(html).not.toContain('شرخ سري')
    expect(html).not.toContain('عيوب المقاول')
  })

  it('validates parseRafidExportRequest inputs strictly', () => {
    const valid = parseRafidExportRequest({
      visitIds: ['11111111-1111-4111-8111-111111111111'],
      sharedMode: 'primary_only',
      starredOnly: true,
    })
    expect(valid.sharedMode).toBe('primary_only')
    expect(valid.starredOnly).toBe(true)
    expect(() => parseRafidExportRequest({ visitIds: [] })).toThrow()
  })
})
