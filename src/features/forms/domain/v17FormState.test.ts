import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MULTI_BATCH_CODES,
  getV17FormByCode,
  isDefaultMultiBatchForm,
  summarizeV17Batches,
  V17_FORMS,
  V17_TOTAL_WEIGHT,
} from '../../../../shared/engineeringFormsCatalog'
import type { AttachmentRecord } from '../../../../shared/field'
import type { FormSubmissionPayload, FormTemplateSummary } from '../../../../shared/forms'
import { calculateHybridCompletion } from '../../projects/domain/projectPortal'
import {
  addFlexibleDay,
  attachmentBelongsToBatch,
  buildIndexedPdfPhotos,
  computeBatchProgress,
  createFreshBatch,
  generateRafidLogText,
  initializeV17Payload,
  nextBatchId,
  toggleFixedDay,
  type PendingPhotoEntry,
} from './v17FormState'

function makeAttachment(overrides: Partial<AttachmentRecord> & { id: string }): AttachmentRecord {
  const { id, formContextKey, formFieldKey, caption, createdAt, ...rest } = overrides
  return {
    id,
    projectId: 'proj-1',
    scopeType: 'form_field',
    visitId: null,
    observationId: null,
    formSubmissionId: 'sub-1',
    formContextKey: formContextKey === undefined ? null : formContextKey,
    formFieldKey: formFieldKey === undefined ? 'item_1' : formFieldKey,
    originalFilename: `${id}.jpg`,
    mediaType: 'image/jpeg',
    byteSize: 1024,
    caption: caption ?? '',
    createdBy: 'sup-1',
    createdByName: 'المشرف الأول',
    createdAt: createdAt ?? '2026-12-10T09:00:00.000Z',
    canEdit: true,
    ...rest,
  }
}

describe('V17 41 Weighted Engineering Forms — Multi-Batch, Weighted Progress, Photo Indexing & Rafid Log', () => {
  it('ensures all 41 V17 forms sum cleanly to 100% weight and marks F04/F07/F08/F14 as default multi-batch', () => {
    expect(V17_FORMS).toHaveLength(41)
    const sum = Math.round(V17_FORMS.reduce((acc, f) => acc + f.weight, 0) * 100) / 100
    expect(sum).toBe(V17_TOTAL_WEIGHT)
    expect(sum).toBe(100)

    expect([...DEFAULT_MULTI_BATCH_CODES].sort()).toEqual(['F04', 'F07', 'F08', 'F14'])
    for (const code of ['F04', 'F07', 'F08', 'F14']) {
      expect(isDefaultMultiBatchForm(code)).toBe(true)
    }
    for (const code of ['F01', 'F15', 'F16', 'F22', 'F40', 'F41']) {
      expect(isDefaultMultiBatchForm(code)).toBe(false)
    }
  })

  it('maintains full backward compatibility: legacy pre-batch submissions and photos without context key map to Batch 1', () => {
    const f08 = getV17FormByCode('F08')!

    // 1. Legacy flat V17 payload (no `batches` array)
    const legacyV17Payload: FormSubmissionPayload = {
      contexts: {},
      v17: {
        schemaVersion: 17,
        visitDate: '2026-11-20',
        supervisorName: 'م. أحمد',
        items: {
          '1': { checked: true, note: 'مطابق للمخطط' },
          '2': { checked: true, note: '' },
        },
      },
    }

    const normalized = initializeV17Payload(f08, legacyV17Payload, { submissionStatus: 'draft' })
    expect(normalized.batches).toHaveLength(1)
    expect(normalized.batches![0]!.id).toBe('batch_1')
    expect(normalized.batches![0]!.name).toBe('الدفعة 1')
    expect(normalized.batches![0]!.items?.['1']?.checked).toBe(true)
    expect(normalized.batches![0]!.items?.['1']?.note).toBe('مطابق للمخطط')
    expect(normalized.activeBatchId).toBe('batch_1')
    expect(normalized.itemClosed).toBe(false)

    // 2. Legacy pre-V17 `contexts` payload without any `v17` block
    const legacyContextsPayload: FormSubmissionPayload = {
      contexts: {
        sec_1: [{ contextKey: 'default', label: 'عام', values: { a: 'done', b: true } }],
      },
    }
    const fromLegacyContexts = initializeV17Payload(f08, legacyContextsPayload, { submissionStatus: 'completed' })
    expect(fromLegacyContexts.batches).toHaveLength(1)
    expect(fromLegacyContexts.batches![0]!.id).toBe('batch_1')
    expect(fromLegacyContexts.batches![0]!.name).toBe('الدفعة 1')
    expect(fromLegacyContexts.batches![0]!.status).toBe('completed')
    // Previously completed legacy multi-batch form stays closed for backward compatibility
    expect(fromLegacyContexts.itemClosed).toBe(true)
    expect(computeBatchProgress(f08, fromLegacyContexts.batches![0]!).completedItems).toBe(2)

    // 3. Legacy photos (null, '', or 'default' formContextKey) belong ONLY to Batch 1
    expect(attachmentBelongsToBatch(null, 'batch_1', 'batch_1')).toBe(true)
    expect(attachmentBelongsToBatch('', 'batch_1', 'batch_1')).toBe(true)
    expect(attachmentBelongsToBatch('default', 'batch_1', 'batch_1')).toBe(true)
    expect(attachmentBelongsToBatch(null, 'batch_2', 'batch_1')).toBe(false)
    expect(attachmentBelongsToBatch('default', 'batch_2', 'batch_1')).toBe(false)
    expect(attachmentBelongsToBatch('batch_2', 'batch_2', 'batch_1')).toBe(true)
    expect(attachmentBelongsToBatch('batch_2', 'batch_1', 'batch_1')).toBe(false)
  })

  it('computes weighted completion accurately: F04/F07/F08/F14 require explicit itemClosed while regular single-batch forms count immediately on approval', () => {
    const f01 = getV17FormByCode('F01')! // regular single-batch (weight 2.5%)
    const f04 = getV17FormByCode('F04')! // multi-batch (weight 3%)
    const f07 = getV17FormByCode('F07')! // multi-batch (weight 4%)
    const f08 = getV17FormByCode('F08')! // multi-batch (weight 4.5%)
    const f14 = getV17FormByCode('F14')! // multi-batch (weight 3%)

    // Approving Batch 1 of F08 (multi-batch) WITHOUT closing the item -> itemClosed stays false!
    const f08OpenBatchesPayload = {
      v17: {
        schemaVersion: 17 as const,
        itemClosed: false,
        activeBatchId: 'batch_1',
        batches: [
          createFreshBatch(f08, { id: 'batch_1', name: 'الدفعة 1: الأعمدة الشمالية', status: 'completed' }),
        ],
      },
    }
    const f08OpenSummary = summarizeV17Batches('F08', f08OpenBatchesPayload, 'draft')
    expect(f08OpenSummary.isMultiBatchMode).toBe(true)
    expect(f08OpenSummary.completedBatches).toBe(1)
    expect(f08OpenSummary.itemClosed).toBe(false)

    // Even if a multi-batch form has multiple completed batches (F04, F07, F14), itemClosed=false must NOT award full weight
    for (const code of ['F04', 'F07', 'F08', 'F14'] as const) {
      const sumOpen = summarizeV17Batches(
        code,
        {
          v17: {
            schemaVersion: 17,
            itemClosed: false,
            batches: [
              { id: 'batch_1', name: 'الدفعة 1', date: '2026-12-01', status: 'completed' },
              { id: 'batch_2', name: 'الدفعة 2', date: '2026-12-05', status: 'in_progress' },
            ],
          },
        },
        'draft',
      )
      expect(sumOpen.itemClosed).toBe(false)
    }

    // Closing F08 item explicitly -> itemClosed becomes true
    const f08ClosedSummary = summarizeV17Batches(
      'F08',
      {
        v17: {
          ...f08OpenBatchesPayload.v17,
          itemClosed: true,
        },
      },
      'completed',
    )
    expect(f08ClosedSummary.itemClosed).toBe(true)

    // Regular single-batch form (F01): counts immediately once its single batch is completed
    const f01ApprovedSummary = summarizeV17Batches(
      'F01',
      {
        v17: {
          schemaVersion: 17,
          batches: [createFreshBatch(f01, { id: 'batch_1', name: 'الدفعة 1', status: 'completed' })],
        },
      },
      'completed',
    )
    expect(f01ApprovedSummary.isMultiBatchMode).toBe(false)
    expect(f01ApprovedSummary.itemClosed).toBe(true)

    // Verify calculateHybridCompletion across project templates (total weight = 100%)
    const templates: FormTemplateSummary[] = V17_FORMS.map((f, idx) => ({
      id: `tpl-${idx + 1}`,
      code: f.code,
      formNumber: idx + 1,
      title: f.title,
      categoryCode: 'prep_foundations',
      categoryLabel: f.portalStageName,
      portalStage: f.portalStage,
      portalStageName: f.portalStageName,
      weight: f.weight,
      description: '',
      projectId: null,
      activeVersion: 1,
      activeVersionId: `ver-${idx + 1}`,
      sectionCount: f.sections?.length ?? f.matrices?.length ?? 1,
      fieldCount: f.itemCount,
      hasRepeatableSections: false,
      submissionCount: 0,
      latestSubmissionAt: null,
      hiddenInProject: false,
      hasCustomization: false,
    }))
    const idOf = (code: string) => templates.find((t) => t.code === code)!.id

    // Case 1: F04, F07, F08, F14 all have approved Batch 1 but itemClosed=false (with 0% active batch ratio) -> must NOT count full 14.5% weight
    const openMultiRes = calculateHybridCompletion({
      status: 'active',
      templates,
      submissions: [
        { templateId: idOf(f04.code), templateCode: f04.code, status: 'completed', itemClosed: false, itemCompletionRatio: 0 },
        { templateId: idOf(f07.code), templateCode: f07.code, status: 'draft', itemClosed: false, itemCompletionRatio: 0 },
        { templateId: idOf(f08.code), templateCode: f08.code, status: 'draft', itemClosed: false, itemCompletionRatio: 0 },
        { templateId: idOf(f14.code), templateCode: f14.code, status: 'draft', itemClosed: false, itemCompletionRatio: 0 },
      ],
    })
    expect(openMultiRes.percent).toBe(0)

    // Case 2: Regular F01 (2.5%) completed + F08 (4.5%) explicitly closed => 7.0% => rounds to 7%
    const closedRes = calculateHybridCompletion({
      status: 'active',
      templates,
      submissions: [
        { templateId: idOf(f01.code), templateCode: f01.code, status: 'completed', itemClosed: true },
        { templateId: idOf(f08.code), templateCode: f08.code, status: 'completed', itemClosed: true },
      ],
    })
    expect(closedRes.percent).toBe(7)
  })

  it('re-indexes photos sequentially (ص1, ص2, ص3...) ordered by item number and renumbers cleanly upon deletion', () => {
    const f08 = getV17FormByCode('F08')!

    const attItem3 = makeAttachment({ id: 'att-3', formContextKey: null, formFieldKey: 'item_3', caption: 'صورة بند 3' })
    const attItem1 = makeAttachment({ id: 'att-1', formContextKey: 'default', formFieldKey: 'item_1', caption: 'صورة بند 1' })
    const attGeneral = makeAttachment({ id: 'att-gen', formContextKey: 'batch_1', formFieldKey: null, caption: 'لقطة عامة' })
    const attBatch2 = makeAttachment({ id: 'att-b2', formContextKey: 'batch_2', formFieldKey: 'item_1', caption: 'صورة دفعة 2' })

    const pendingItem2: PendingPhotoEntry = {
      id: 'pend-2',
      file: new File([new Uint8Array([1, 2, 3])], 'b2.jpg', { type: 'image/jpeg' }),
      previewUrl: 'blob:test-2',
      batchId: 'batch_1',
      itemNumber: 2,
      caption: 'بند 2 قبل الحفظ',
    }

    const beforeDelete = buildIndexedPdfPhotos({
      form: f08,
      attachments: [attItem3, attItem1, attGeneral, attBatch2],
      pendingPhotos: [pendingItem2],
      activeBatchId: 'batch_1',
      firstBatchId: 'batch_1',
    })

    // Batch 2 photo excluded; Batch 1 sorted: item 1 -> item 2 -> item 3 -> general
    expect(beforeDelete.allPhotos.map((p) => p.codeLabel)).toEqual(['ص1', 'ص2', 'ص3', 'ص4'])
    expect(beforeDelete.allPhotos.map((p) => p.itemNumber)).toEqual([1, 2, 3, null])
    expect(beforeDelete.allPhotos.map((p) => p.itemBadge)).toEqual(['بند 1', 'بند 2', 'بند 3', 'عام'])
    expect(beforeDelete.generalPhotos).toHaveLength(1)

    // Delete middle photo (pendingItem2) -> remaining photos MUST renumber cleanly to ص1, ص2, ص3 with no gaps
    const afterDelete = buildIndexedPdfPhotos({
      form: f08,
      attachments: [attItem3, attItem1, attGeneral, attBatch2],
      pendingPhotos: [],
      activeBatchId: 'batch_1',
      firstBatchId: 'batch_1',
    })
    expect(afterDelete.allPhotos.map((p) => p.codeLabel)).toEqual(['ص1', 'ص2', 'ص3'])
    expect(afterDelete.allPhotos.map((p) => p.attachmentId)).toEqual(['att-1', 'att-3', 'att-gen'])
    expect(afterDelete.byItemNumber.get(1)?.[0]?.codeLabel).toBe('ص1')
    expect(afterDelete.byItemNumber.get(3)?.[0]?.codeLabel).toBe('ص2')
    expect(afterDelete.generalPhotos[0]?.codeLabel).toBe('ص3')
  })

  it('generates clean dated Rafid log text for active batch and all batches including multi-day curing logs', () => {
    const f08 = getV17FormByCode('F08')!
    const v17 = initializeV17Payload(f08, null, {
      supervisorName: 'م. فهد الحربي',
      visitDate: '2026-12-10',
    })

    // Fill Batch 1: item 1 checked + note, plus a multi_day curing item if present
    const b1 = v17.batches![0]!
    b1.name = 'الدفعة 1: الأعمدة الشمالية'
    b1.date = '2026-12-10'
    b1.description = '6 أعمدة'
    b1.status = 'completed'
    b1.items!['1'] = { checked: true, note: 'الحديد مطابق للمخطط' }

    const curingItem = (f08.sections ?? []).flatMap((s) => s.items).find((it) => it.itemType === 'multi_day')
    if (curingItem) {
      const existing = b1.items![String(curingItem.number)]
      if (existing?.days && existing.days.length > 0) {
        const toggled = toggleFixedDay(existing.days, existing.days[0]!.id)
        toggled[0]!.date = '2026-12-11'
        b1.items![String(curingItem.number)] = { ...existing, days: toggled }
      } else {
        b1.items![String(curingItem.number)] = {
          checked: false,
          note: '',
          days: addFlexibleDay([], '2026-12-11'),
        }
      }
    }

    // Add Batch 2
    const b2Id = nextBatchId(v17.batches!)
    expect(b2Id).toBe('batch_2')
    const b2 = createFreshBatch(f08, {
      id: b2Id,
      name: 'الدفعة 2: الأعمدة الجنوبية',
      date: '2026-12-15',
      description: '8 أعمدة',
      status: 'in_progress',
    })
    b2.items!['1'] = { checked: false, note: 'جاري تجهيز النجارة' }
    v17.batches = [b1, b2]
    v17.activeBatchId = 'batch_2'

    const activeOnlyText = generateRafidLogText({
      mosqueName: 'مسجد النور',
      form: f08,
      v17,
      scope: 'active',
    })
    expect(activeOnlyText).toContain('المشروع: مسجد النور')
    expect(activeOnlyText).toContain('F08')
    expect(activeOnlyText).toContain('المشرف الميداني: م. فهد الحربي')
    expect(activeOnlyText).toContain('الدفعة 2: الأعمدة الجنوبية')
    expect(activeOnlyText).toContain('2026/12/15')
    expect(activeOnlyText).toContain('جاري تجهيز النجارة')
    expect(activeOnlyText).not.toContain('الدفعة 1: الأعمدة الشمالية')

    const allBatchesText = generateRafidLogText({
      mosqueName: 'مسجد النور',
      form: f08,
      v17,
      scope: 'all',
    })
    expect(allBatchesText).toContain('الدفعة 1: الأعمدة الشمالية')
    expect(allBatchesText).toContain('2026/12/10')
    expect(allBatchesText).toContain('الحديد مطابق للمخطط')
    expect(allBatchesText).toContain('الدفعة 2: الأعمدة الجنوبية')
    expect(allBatchesText).toContain('2026/12/15')
    if (curingItem) {
      expect(allBatchesText).toContain('متابعة الرش والمعالجة:')
      expect(allBatchesText).toContain('2026/12/11')
    }
  })
})
