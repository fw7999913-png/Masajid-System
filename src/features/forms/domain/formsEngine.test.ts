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
  it('provides all 41 unique engineering forms matching the 4 approved categories (6 + 8 + 6 + 21)', () => {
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
    expect(counts.get('mep_insulation')).toBe(6)
    expect(counts.get('finishing')).toBe(21)

    // Verify specific documented patterns: Columns 7 curing days, Grade beam 5 curing days, Electrical 4 sections
    const columns = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F08')!
    expect(columns.schema.sections.find((s) => s.key === 'curing_days')?.defaultContexts).toHaveLength(7)
    const gradeBeam = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F06')!
    expect(gradeBeam.schema.sections.find((s) => s.key === 'curing_days')?.defaultContexts).toHaveLength(5)
    const electrical = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F15')!
    expect(electrical.schema.sections).toHaveLength(4)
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

    expect(filterFormTemplates(summaries, { query: 'الاعمال الصحيه', categoryCode: 'all', showHidden: false }).map((t) => t.code)).toEqual(['F16'])
    expect(filterFormTemplates(summaries, { query: 'الاعمده', categoryCode: 'structure_masonry', showHidden: false }).map((t) => t.code)).toContain('F08')
    expect(filterFormTemplates(summaries, { query: 'الدهانات', categoryCode: 'all', showHidden: false })).toHaveLength(0)
    expect(filterFormTemplates(summaries, { query: 'الدهانات', categoryCode: 'all', showHidden: true }).map((t) => t.code)).toEqual(['F40'])
  })

  it('supports repeatable contexts with strict value isolation and renames', () => {
    const plumbing = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F16')!
    const section = plumbing.schema.sections[0]!

    let payload = initializePayloadForSchema(plumbing.schema)
    expect(payload.contexts[section.key]).toHaveLength(1)
    expect(payload.contexts[section.key]![0]!.contextKey).toBe('wc_1')

    const { payload: withSecond, added } = addContextInstance(payload, section, 'دورة مياه 2')
    payload = withSecond
    expect(payload.contexts[section.key]).toHaveLength(2)
    expect(added.label).toBe('دورة مياه 2')

    payload = updateContextFieldValue(payload, section.key, 'wc_1', 'supply_pipes_ppr', 'done')
    payload = updateContextFieldValue(payload, section.key, added.contextKey, 'supply_pipes_ppr', 'needs_fix')
    payload = renameContextInstance(payload, section.key, added.contextKey, 'دورة مياه النساء 2')

    expect(payload.contexts[section.key]![0]!.values.supply_pipes_ppr).toBe('done')
    expect(payload.contexts[section.key]![1]!.values.supply_pipes_ppr).toBe('needs_fix')
    expect(payload.contexts[section.key]![1]!.label).toBe('دورة مياه النساء 2')
  })

  it('hides and reorders sections and adds project custom fields without losing historical data', () => {
    const electrical = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F15')!
    let payload = initializePayloadForSchema(electrical.schema)
    payload = updateContextFieldValue(payload, 'elec_conduits', 'default', 'conduit_routing', 'done')
    payload = updateContextFieldValue(payload, 'elec_panels', 'default', 'breakers_rcd', 'needs_fix')

    const customization: ProjectFormCustomization = {
      projectId: 'proj-1',
      templateId: 'tmpl-15',
      hidden: false,
      hiddenSectionKeys: ['elec_conduits'],
      sectionOrder: ['elec_panels', 'elec_wiring', 'elec_fixtures_tests', 'elec_conduits'],
      hiddenFieldKeys: ['phase_balancing'],
      fieldLabelOverrides: { breakers_rcd: 'قواطع الحماية الأرضية (معدّل للمسجد)' },
      customFields: [{ sectionKey: 'elec_panels', key: 'custom_generator', label: 'مفتاح تحويل المولد', type: 'status' }],
    }

    const resolved = resolveEffectiveSections(electrical.schema, customization, payload)
    expect(resolved.visibleSections.map((s) => s.key)).toEqual(['elec_panels', 'elec_wiring', 'elec_fixtures_tests'])
    expect(resolved.hiddenSectionsWithData.map((s) => s.key)).toEqual(['elec_conduits'])
    expect(resolved.hiddenSectionsWithData[0]!.hasSavedData).toBe(true)

    const panels = resolved.visibleSections[0]!
    expect(panels.visibleFields.find((f) => f.key === 'breakers_rcd')?.label).toBe('قواطع الحماية الأرضية (معدّل للمسجد)')
    expect(panels.visibleFields.some((f) => f.key === 'phase_balancing')).toBe(false)
    expect(panels.visibleFields.some((f) => f.key === 'custom_generator' && f.isCustom)).toBe(true)

    const progress = summarizeSubmissionProgress(electrical.schema, payload, customization)
    expect(progress.needsFixCount).toBe(1)
    expect(progress.uncheckedCount).toBeGreaterThan(0)
  })

  it('validates payload types, treats 0 as a valid numeric value, preserves legacy fields, and rejects NaN/invalid statuses', () => {
    const excavation = ENGINEERING_FORMS_CATALOG.find((t) => t.code === 'F01')!
    let payload = initializePayloadForSchema(excavation.schema)
    // Numeric zero is valid and meaningful (never confused with unknown/null).
    payload = updateContextFieldValue(payload, 'excavation_check', 'default', 'excavation_depth_m', 0)
    // Legacy field from an earlier template version is preserved without failing validation.
    payload = updateContextFieldValue(payload, 'excavation_check', 'default', 'legacy_removed_field', 'قيمة قديمة')

    expect(validatePayloadAgainstSchema(excavation.schema, payload)).toEqual({ ok: true })

    const badStatus = updateContextFieldValue(payload, 'excavation_check', 'default', 'site_cleaning', 'invalid_status')
    expect(validatePayloadAgainstSchema(excavation.schema, badStatus).ok).toBe(false)

    const badNum = updateContextFieldValue(payload, 'excavation_check', 'default', 'excavation_depth_m', Number.NaN)
    expect(validatePayloadAgainstSchema(excavation.schema, badNum).ok).toBe(false)
  })
})
