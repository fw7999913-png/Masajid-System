import { describe, expect, it } from 'vitest'
import { ENGINEERING_FORMS_CATALOG, engineeringFormCategories } from '../../../../shared/engineeringFormsCatalog'
import type { FormTemplateSummary, ProjectFormCustomization } from '../../../../shared/forms'
import {
  addContextInstance,
  filterFormTemplates,
  initializePayloadForSchema,
  normalizeArabicSearch,
  renameContextInstance,
  resolveEffectiveSections,
  summarizeSubmissionProgress,
  updateContextFieldValue,
  validatePayloadAgainstSchema,
} from './formsEngine'

describe('Phase 6 — 41 Engineering Forms Catalog & Domain Engine', () => {
  it('provides all 41 unique engineering forms matching the verbatim V17 categories (6 + 8 + 5 + 22)', () => {
    expect(ENGINEERING_FORMS_CATALOG).toHaveLength(41)

    const codes = new Set(ENGINEERING_FORMS_CATALOG.map((t) => t.code))
    const numbers = new Set(ENGINEERING_FORMS_CATALOG.map((t) => t.formNumber))
    expect(codes.size).toBe(41)
    expect(numbers.size).toBe(41)

    const counts = new Map<string, number>()
    for (const t of ENGINEERING_FORMS_CATALOG) {
      counts.set(t.categoryCode, (counts.get(t.categoryCode) ?? 0) + 1)
      expect(t.schema.sections.length).toBeGreaterThanOrEqual(1)
      const secKeys = new Set<string>()
      for (const sec of t.schema.sections) {
        expect(sec.key).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
        expect(secKeys.has(sec.key)).toBe(false)
        secKeys.add(sec.key)
        expect(sec.fields.length).toBeGreaterThanOrEqual(1)
        const fKeys = new Set<string>()
        for (const f of sec.fields) {
          expect(f.key).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
          expect(fKeys.has(f.key)).toBe(false)
          fKeys.add(f.key)
        }
      }
    }

    expect(engineeringFormCategories).toHaveLength(4)
    expect(counts.get('prep_foundations')).toBe(6)
    expect(counts.get('structure_masonry')).toBe(8)
    expect(counts.get('mep_insulation')).toBe(5)
    expect(counts.get('finishing')).toBe(22)

    // Verify specific V17 forms exist with expected sections/weights
    const columns = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F08')!
    expect(columns.title).toContain('الأعمدة')
    expect(columns.weight).toBe(4.5)
    const plumbing = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F15')!
    expect(plumbing.title).toContain('الصحية')
    const electrical = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F16')!
    expect(electrical.title).toContain('الكهرباء')
    expect(electrical.schema.sections.length).toBeGreaterThanOrEqual(1)
  })

  it('normalizes Arabic search (ة/ه, ى/ي, أ/إ/آ) and respects project hidden filter', () => {
    expect(normalizeArabicSearch('الأعمال الصّحّيّة')).toBe('الاعمال الصحيه')
    expect(normalizeArabicSearch('إستمارة لياسة')).toBe('استماره لياسه')

    const summaries: FormTemplateSummary[] = ENGINEERING_FORMS_CATALOG.map((t, i) => ({
      id: `id-${i}`,
      code: t.code,
      formNumber: t.formNumber,
      title: t.title,
      categoryCode: t.categoryCode,
      categoryLabel: t.categoryLabel,
      description: t.description,
      projectId: null,
      activeVersion: 1,
      activeVersionId: `ver-${i}`,
      sectionCount: t.schema.sections.length,
      fieldCount: t.schema.sections.reduce((acc, s) => acc + s.fields.length, 0),
      hasRepeatableSections: t.schema.sections.some((s) => s.repeatable),
      submissionCount: 0,
      latestSubmissionAt: null,
      hiddenInProject: t.code === 'F40',
      hasCustomization: t.code === 'F40',
    }))

    expect(filterFormTemplates(summaries, { query: 'الاعمال الصحيه', categoryCode: 'all', showHidden: false }).map((t) => t.code)).toEqual(['F15'])
    expect(filterFormTemplates(summaries, { query: 'الاعمده', categoryCode: 'structure_masonry', showHidden: false }).map((t) => t.code)).toContain('F08')
    expect(filterFormTemplates(summaries, { query: 'الدهانات', categoryCode: 'all', showHidden: false })).toHaveLength(0)
    expect(filterFormTemplates(summaries, { query: 'الدهانات', categoryCode: 'all', showHidden: true }).map((t) => t.code)).toEqual(['F40'])
  })

  it('supports repeatable contexts with strict value isolation and renames', () => {
    const plumbing = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F15')!
    const section = plumbing.schema.sections[0]!
    const fieldKey = section.fields[0]!.key

    let payload = initializePayloadForSchema(plumbing.schema)
    expect(payload.contexts[section.key]).toHaveLength(1)
    expect(payload.contexts[section.key]![0]!.contextKey).toBe('default')

    const { payload: withSecond, added } = addContextInstance(payload, section, 'دورة مياه 2')
    payload = withSecond
    expect(payload.contexts[section.key]).toHaveLength(2)
    expect(added.label).toBe('دورة مياه 2')

    payload = updateContextFieldValue(payload, section.key, 'default', fieldKey, 'done')
    payload = updateContextFieldValue(payload, section.key, added.contextKey, fieldKey, 'needs_fix')
    payload = renameContextInstance(payload, section.key, added.contextKey, 'دورة مياه النساء 2')

    expect(payload.contexts[section.key]![0]!.values[fieldKey]).toBe('done')
    expect(payload.contexts[section.key]![1]!.values[fieldKey]).toBe('needs_fix')
    expect(payload.contexts[section.key]![1]!.label).toBe('دورة مياه النساء 2')
  })

  it('hides and reorders sections and adds project custom fields without losing historical data', () => {
    const electrical = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F16')!
    const [sec1, sec2, ...restSecs] = electrical.schema.sections
    expect(sec1).toBeDefined()
    expect(sec2).toBeDefined()
    const sec1Field = sec1!.fields[0]!.key
    const sec2Field1 = sec2!.fields[0]!.key
    const sec2Field2 = sec2!.fields[1]?.key ?? sec2!.fields[0]!.key

    let payload = initializePayloadForSchema(electrical.schema)
    payload = updateContextFieldValue(payload, sec1!.key, 'default', sec1Field, 'done')
    payload = updateContextFieldValue(payload, sec2!.key, 'default', sec2Field1, 'needs_fix')

    const customization: ProjectFormCustomization = {
      projectId: 'proj-1',
      templateId: 'tmpl-16',
      hidden: false,
      hiddenSectionKeys: [sec1!.key],
      sectionOrder: [sec2!.key, ...restSecs.map((s) => s.key), sec1!.key],
      hiddenFieldKeys: sec2Field2 !== sec2Field1 ? [sec2Field2] : [],
      fieldLabelOverrides: { [sec2Field1]: 'بند معدّل للمسجد' },
      customFields: [{ sectionKey: sec2!.key, key: 'custom_generator', label: 'مفتاح تحويل المولد', type: 'status' }],
    }

    const resolved = resolveEffectiveSections(electrical.schema, customization, payload)
    expect(resolved.visibleSections.map((s) => s.key)).toEqual([sec2!.key, ...restSecs.map((s) => s.key)])
    expect(resolved.hiddenSectionsWithData.map((s) => s.key)).toEqual([sec1!.key])
    expect(resolved.hiddenSectionsWithData[0]!.hasSavedData).toBe(true)

    const firstVisible = resolved.visibleSections[0]!
    expect(firstVisible.visibleFields.find((f) => f.key === sec2Field1)?.label).toBe('بند معدّل للمسجد')
    if (sec2Field2 !== sec2Field1) {
      expect(firstVisible.visibleFields.some((f) => f.key === sec2Field2)).toBe(false)
    }
    expect(firstVisible.visibleFields.some((f) => f.key === 'custom_generator' && f.isCustom)).toBe(true)

    const progress = summarizeSubmissionProgress(electrical.schema, payload, customization)
    expect(progress.needsFixCount).toBe(1)
    expect(progress.uncheckedCount).toBeGreaterThan(0)
  })

  it('validates payload types, treats 0 as a valid numeric value, preserves legacy fields, and rejects NaN/invalid statuses', () => {
    const excavation = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F01')!
    const secKey = excavation.schema.sections[0]!.key
    const firstStatusField = excavation.schema.sections[0]!.fields[0]!.key
    const customization: ProjectFormCustomization = {
      projectId: 'proj-1',
      templateId: 'tmpl-1',
      hidden: false,
      hiddenSectionKeys: [],
      sectionOrder: [],
      hiddenFieldKeys: [],
      fieldLabelOverrides: {},
      customFields: [{ sectionKey: secKey, key: 'excavation_depth_m', label: 'عمق الحفر', type: 'number', unit: 'م' }],
    }

    let payload = initializePayloadForSchema(excavation.schema)
    // Numeric zero is valid and meaningful (never confused with unknown/null).
    payload = updateContextFieldValue(payload, secKey, 'default', 'excavation_depth_m', 0)
    // Legacy field from an earlier template version is preserved without failing validation.
    payload = updateContextFieldValue(payload, secKey, 'default', 'legacy_removed_field', 'قيمة قديمة')

    expect(validatePayloadAgainstSchema(excavation.schema, payload, customization)).toEqual({ ok: true })

    const badStatus = updateContextFieldValue(payload, secKey, 'default', firstStatusField, 'invalid_status')
    expect(validatePayloadAgainstSchema(excavation.schema, badStatus, customization).ok).toBe(false)

    const badNum = updateContextFieldValue(payload, secKey, 'default', 'excavation_depth_m', Number.NaN)
    expect(validatePayloadAgainstSchema(excavation.schema, badNum, customization).ok).toBe(false)
  })
})
