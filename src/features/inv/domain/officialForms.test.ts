import { describe, expect, it } from 'vitest'
import { INV_FORM_TEMPLATES, type InvItemDto, type InvOperationDto } from './contracts'
import {
  buildAnnual12PrintHtml,
  buildHandover2PagesPrintHtml,
} from './officialFormPrint'
import {
  buildHandoverDocumentData,
  coerceOfficialFormKey,
  computeAnnualItemRow,
  CONTRACT_TEMPLATE_TO_OFFICIAL_FORM,
  DEFAULT_INV_COMMITTEE,
  formatInvFormDate,
  INV_ANNUAL_QUICK_JUMPS,
  INV_ANNUAL_SECTIONS,
  INV_HANDOVER_FORMS,
  INV_OFFICIAL_FORMS,
  INV_OFFICIAL_LETTERHEAD,
  isHandoverFormKey,
  isOfficialFormKey,
  resolveOfficialFormKeyForOperation,
  toInvEnglishDigits,
} from './officialForms'

const SAMPLE_SIGNATURE_DATA =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function makeSampleOperation(overrides: Partial<InvOperationDto> = {}): InvOperationDto {
  return {
    id: 'op-uuid-1',
    operationCode: 'OP-2026-014',
    yearId: 'year-2026',
    yearNumber: 2026,
    opType: 'dispense',
    dispenseScope: 'internal',
    status: 'completed',
    mosqueName: 'مسجد قباء',
    district: 'العوالي',
    imamName: 'الشيخ سعد بن محمد الحربي',
    imamPhone: '0501234567',
    delivererName: 'أحمد عبدالعزيز الرحيلي',
    receiverName: 'سعد بن محمد الحربي',
    receiverIdNumber: '1045678912',
    registryNumber: '350001531',
    operationDate: '2026-12-27',
    notes: 'تم التسليم بحالة ممتازة',
    formTemplateKey: 'quran_delivery',
    createdBy: 'u-1',
    createdByName: 'أحمد عبدالعزيز الرحيلي',
    approvedBy: 'u-2',
    approvedByName: 'عبدالرحمن سليمان الدويش',
    approvedAt: '2026-12-27T08:15:00.000Z',
    receivedConfirmedBy: 'u-1',
    receivedConfirmedByName: 'أحمد عبدالعزيز الرحيلي',
    receivedConfirmedAt: '2026-12-27T10:30:00.000Z',
    receiptMethod: 'electronic_qr',
    rejectionReason: null,
    createdAt: '2026-12-27T08:00:00.000Z',
    updatedAt: '2026-12-27T10:30:00.000Z',
    items: [
      {
        id: 'line-1',
        operationId: 'op-uuid-1',
        itemId: 'item-1',
        itemCode: 'CAB-01',
        itemNameAr: 'كرتون مصاحف',
        categoryId: 'cat-quran',
        categoryCode: 'quran',
        categoryNameAr: 'المصاحف والدواليب',
        customItemName: null,
        isCustomItem: false,
        quantity: 6,
        unit: 'كرتون',
        notes: 'طبعة مجمع الملك فهد',
        sortOrder: 1,
      },
    ],
    attachments: [],
    decisionTrail: [],
    esign: {
      id: 'sig-1',
      signerName: 'الشيخ سعد بن محمد الحربي',
      signerPhone: '0501234567',
      signerRole: 'إمام المسجد',
      signedAt: '2026-12-27T10:29:00.000Z',
      signatureData: SAMPLE_SIGNATURE_DATA,
    },
    ...overrides,
  }
}

function makeSampleItem(overrides: Partial<InvItemDto> = {}): InvItemDto {
  return {
    id: 'item-1',
    yearId: 'year-2026',
    yearNumber: 2026,
    categoryId: 'cat-quran',
    categoryCode: 'quran',
    categoryNameAr: 'المصاحف والدواليب',
    itemCode: 'Q-01',
    nameAr: 'كرتون مصاحف',
    subGroup: null,
    unit: 'كرتون',
    openingBalance: 40,
    suppliedQty: 15,
    dispensedQty: 12,
    adjustmentQty: -2,
    totalQty: 55,
    remainingQty: 41,
    isLowStock: false,
    notes: null,
    sortOrder: 1,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('officialForms — 10 reference forms, 12-page annual inventory & contract mapping', () => {
  it('defines the exact 10 official forms in mandatory order with 9 handover forms', () => {
    expect(INV_OFFICIAL_FORMS).toHaveLength(10)
    expect(INV_HANDOVER_FORMS).toHaveLength(9)
    expect(INV_OFFICIAL_FORMS[0]?.key).toBe('inventory12')
    expect(INV_OFFICIAL_FORMS[0]?.labelAr).toBe('ملف الجرد السنوي الكامل (12 صفحة)')
    expect(INV_OFFICIAL_FORMS[0]?.pages).toBe(12)
    expect(INV_OFFICIAL_FORMS.map((f) => f.shortLabelAr)).toEqual([
      'الجرد الكامل (12 ص)',
      'محضر الصيانة',
      'محضر العناية',
      'محضر المصاحف',
      'جهاز التعطير',
      'عبوة العطر',
      'محضر الشطافات',
      'محضر السجاد',
      'معطر السجاد',
      'محضر الصوتيات',
    ])
  })

  it('maps all 9 INV_FORM_TEMPLATES keys from contracts.ts cleanly to official handover forms', () => {
    expect(INV_FORM_TEMPLATES).toHaveLength(9)
    for (const tpl of INV_FORM_TEMPLATES) {
      const mapped = CONTRACT_TEMPLATE_TO_OFFICIAL_FORM[tpl.key]
      expect(mapped).toBeDefined()
      expect(isHandoverFormKey(mapped)).toBe(true)
      expect(coerceOfficialFormKey(tpl.key)).toBe(mapped)
    }
    expect(isOfficialFormKey('inventory12')).toBe(true)
  })

  it('preserves authentic committee names, 6 annual sections, 7 quick jumps & English-digit footer', () => {
    expect(DEFAULT_INV_COMMITTEE.chairman).toBe('مشعل هديبان السهلي')
    expect(DEFAULT_INV_COMMITTEE.ceo).toBe('عبدالرحمن سليمان الدويش')
    expect(DEFAULT_INV_COMMITTEE.members).toEqual([
      'احمد عبدالعزيز الرحيلي',
      'فيصل عبدالله الحازمي',
      'خالد هلال العلوي',
    ])
    expect(INV_ANNUAL_SECTIONS).toHaveLength(6)
    expect(INV_ANNUAL_QUICK_JUMPS).toHaveLength(7)

    expect(INV_OFFICIAL_LETTERHEAD.footerAddressAr).toBe('المدينة المنورة طريق الملك عبد العزيز')
    expect(INV_OFFICIAL_LETTERHEAD.footerPhone).toBe('0148480300')
    expect(INV_OFFICIAL_LETTERHEAD.footerMobile).toBe('0506262888')
    expect(INV_OFFICIAL_LETTERHEAD.footerEmail).toBe('info@emaratmadina.org')
    expect(INV_OFFICIAL_LETTERHEAD.footerWebsite).toBe('www.emaratmadina.org')
    expect(toInvEnglishDigits('٠١٤٨٤٨٠٣٠٠ / ۰۵۰۶۲۶۲۸۸۸')).toBe('0148480300 / 0506262888')
    expect(formatInvFormDate('٢٠٢٦-١٢-٢٧')).toBe('2026-12-27')
  })

  it('computes annual inventory deficit/surplus/carry accurately and renders 12 A4 pages with wave header & #005c4b footer', () => {
    const computed = computeAnnualItemRow(makeSampleItem({ adjustmentQty: -2 }))
    expect(computed.deficit).toBe(2)
    expect(computed.surplus).toBe(0)
    expect(computed.total).toBe(55)
    expect(computed.carry).toBe(41)

    const html = buildAnnual12PrintHtml({
      yearNumber: 2026,
      items: [makeSampleItem()],
      logoUrl: '/logo.png',
    })
    const sheetCount = (html.match(/class="a4p-sheet/g) ?? []).length
    expect(sheetCount).toBe(12)
    expect(html).toContain('قرار تشكيل لجنة الجرد السنوي')
    expect(html).toContain('مشعل هديبان السهلي')
    expect(html).toContain('عبدالرحمن سليمان الدويش')
    expect(html).toContain('#005c4b')
    expect(html).toContain('0148480300')
    expect(html).toContain('info@emaratmadina.org')
  })
})

describe('officialForms — 9 handovers auto-fill, e-signature embedding & blank mode', () => {
  it('auto-fills handover fields and embeds saved electronic signature when present', () => {
    const op = makeSampleOperation()
    expect(resolveOfficialFormKeyForOperation(op)).toBe('ho_cab')

    const doc = buildHandoverDocumentData({
      formKey: 'ho_cab',
      yearNumber: 2026,
      operation: op,
    })

    expect(doc.isLinkedToOperation).toBe(true)
    expect(doc.mosque).toBe('مسجد قباء')
    expect(doc.deliverer).toBe('أحمد عبدالعزيز الرحيلي')
    expect(doc.receiver).toBe('سعد بن محمد الحربي')
    expect(doc.mobile).toBe('0501234567')
    expect(doc.idNum).toBe('1045678912')
    expect(doc.esign.hasElectronicSignature).toBe(true)
    expect(doc.esign.signatureData).toBe(SAMPLE_SIGNATURE_DATA)
    expect(doc.standardRows[0]?.item).toBe('كرتون مصاحف')
    expect(doc.standardRows[0]?.qty).toBe('6')

    const html = buildHandover2PagesPrintHtml({ doc, logoUrl: '/logo.png' })
    expect((html.match(/class="a4p-sheet/g) ?? []).length).toBe(2)
    expect(html).toContain('✓ موقّع إلكترونياً')
    expect(html).toContain(SAMPLE_SIGNATURE_DATA)
    expect(html).toContain('استبانة تقويم مدى رضى المستفيدين')
    expect(html).toContain('#005c4b')
  })

  it('keeps paper signature line clean when operation has no e-signature or when printed blank', () => {
    const op = makeSampleOperation({ status: 'awaiting_receipt', esign: null })
    const doc = buildHandoverDocumentData({
      formKey: 'ho_mnt',
      yearNumber: 2026,
      operation: op,
    })

    expect(doc.layoutType).toBe('mnt_dual')
    expect(doc.dualRows.length).toBeGreaterThanOrEqual(14)
    expect(doc.esign.hasElectronicSignature).toBe(false)

    const html = buildHandover2PagesPrintHtml({ doc, forceBlank: true, logoUrl: '/logo.png' })
    expect(html).not.toContain('✓ موقّع إلكترونياً')
    expect(html).toContain('أدوات الكهرباء')
    expect(html).toContain('أدوات السباكة')
  })
})
