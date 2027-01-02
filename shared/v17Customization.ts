// تخصيص هيكلة وبنود الاستمارة لكل مشروع/مسجد على حدة دون المساس بالقالب الأصلي (Master Template).
import type {
  V17ExtraItem,
  V17ExtraSection,
  V17FormCustomization,
  V17FormItem,
  V17FormSection,
  V17FormTemplate,
} from './forms.ts'

export const MAX_CUSTOM_ITEM_TEXT = 400
export const MAX_CUSTOM_TITLE_TEXT = 200
export const MAX_EXTRA_ITEMS = 60
export const MAX_EXTRA_SECTIONS = 20
export const FIRST_EXTRA_ITEM_NUMBER = 101
export const LAST_EXTRA_ITEM_NUMBER = 999

export const SECTION_ID_PATTERN = /^(?:base_\d{1,2}|custom_\d{1,3})$/

export function baseSectionId(sectionIndex: number): string {
  return `base_${sectionIndex}`
}

export function isCustomSectionId(sectionId: string): boolean {
  return sectionId.startsWith('custom_')
}

export function nextExtraSectionId(customization: V17FormCustomization | undefined): string | null {
  const existing = customization?.extraSections ?? []
  if (existing.length >= MAX_EXTRA_SECTIONS) return null
  const used = new Set(existing.map((s) => s.id))
  for (let i = 1; i <= 999; i++) {
    const id = `custom_${i}`
    if (!used.has(id)) return id
  }
  return null
}

export function hasV17Customization(c: V17FormCustomization | null | undefined): boolean {
  if (!c) return false
  return Boolean(
    (c.titleOverride && c.titleOverride.trim().length > 0) ||
      Object.keys(c.sectionTitleOverrides ?? {}).length > 0 ||
      (c.sectionOrder ?? []).length > 0 ||
      (c.hiddenSectionIds ?? []).length > 0 ||
      (c.extraSections ?? []).length > 0 ||
      Object.keys(c.textOverrides ?? {}).length > 0 ||
      (c.hiddenItemNumbers ?? []).length > 0 ||
      Object.keys(c.itemOrderBySection ?? {}).length > 0 ||
      (c.extraItems ?? []).length > 0,
  )
}

export function compactV17Customization(
  c: V17FormCustomization | null | undefined,
): V17FormCustomization | undefined {
  if (!c) return undefined
  const out: V17FormCustomization = {}
  const titleOverride = c.titleOverride?.trim().slice(0, MAX_CUSTOM_TITLE_TEXT)
  if (titleOverride) out.titleOverride = titleOverride

  if (c.sectionTitleOverrides) {
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(c.sectionTitleOverrides)) {
      if (!SECTION_ID_PATTERN.test(k)) continue
      const t = typeof v === 'string' ? v.trim().slice(0, MAX_CUSTOM_TITLE_TEXT) : ''
      if (t) clean[k] = t
    }
    if (Object.keys(clean).length > 0) out.sectionTitleOverrides = clean
  }

  if (Array.isArray(c.sectionOrder) && c.sectionOrder.length > 0) {
    const seen = new Set<string>()
    const cleanOrder: string[] = []
    for (const id of c.sectionOrder.slice(0, 60)) {
      if (typeof id === 'string' && SECTION_ID_PATTERN.test(id) && !seen.has(id)) {
        seen.add(id)
        cleanOrder.push(id)
      }
    }
    if (cleanOrder.length > 0) out.sectionOrder = cleanOrder
  }

  if (Array.isArray(c.hiddenSectionIds) && c.hiddenSectionIds.length > 0) {
    const seen = new Set<string>()
    const cleanHidden: string[] = []
    for (const id of c.hiddenSectionIds.slice(0, 60)) {
      if (typeof id === 'string' && SECTION_ID_PATTERN.test(id) && !seen.has(id)) {
        seen.add(id)
        cleanHidden.push(id)
      }
    }
    if (cleanHidden.length > 0) out.hiddenSectionIds = cleanHidden
  }

  if (Array.isArray(c.extraSections) && c.extraSections.length > 0) {
    const seen = new Set<string>()
    const cleanSecs: V17ExtraSection[] = []
    for (const s of c.extraSections.slice(0, MAX_EXTRA_SECTIONS)) {
      if (!s || typeof s !== 'object') continue
      const id = typeof s.id === 'string' ? s.id.trim() : ''
      const title = typeof s.title === 'string' ? s.title.trim().slice(0, MAX_CUSTOM_TITLE_TEXT) : ''
      if (!SECTION_ID_PATTERN.test(id) || !isCustomSectionId(id) || seen.has(id) || !title) continue
      seen.add(id)
      cleanSecs.push({ id, title })
    }
    if (cleanSecs.length > 0) out.extraSections = cleanSecs
  }

  if (c.textOverrides) {
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(c.textOverrides)) {
      if (!/^\d{1,3}$/.test(k)) continue
      const t = typeof v === 'string' ? v.trim().slice(0, MAX_CUSTOM_ITEM_TEXT) : ''
      if (t) clean[k] = t
    }
    if (Object.keys(clean).length > 0) out.textOverrides = clean
  }

  if (Array.isArray(c.hiddenItemNumbers) && c.hiddenItemNumbers.length > 0) {
    const seen = new Set<number>()
    const cleanHiddenItems: number[] = []
    for (const n of c.hiddenItemNumbers.slice(0, 200)) {
      if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LAST_EXTRA_ITEM_NUMBER && !seen.has(n)) {
        seen.add(n)
        cleanHiddenItems.push(n)
      }
    }
    if (cleanHiddenItems.length > 0) out.hiddenItemNumbers = cleanHiddenItems
  }

  if (c.itemOrderBySection) {
    const cleanMap: Record<string, number[]> = {}
    for (const [secId, arr] of Object.entries(c.itemOrderBySection)) {
      if (!SECTION_ID_PATTERN.test(secId) || !Array.isArray(arr)) continue
      const seen = new Set<number>()
      const cleanNums: number[] = []
      for (const n of arr.slice(0, 200)) {
        if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LAST_EXTRA_ITEM_NUMBER && !seen.has(n)) {
          seen.add(n)
          cleanNums.push(n)
        }
      }
      if (cleanNums.length > 0) cleanMap[secId] = cleanNums
    }
    if (Object.keys(cleanMap).length > 0) out.itemOrderBySection = cleanMap
  }

  if (Array.isArray(c.extraItems) && c.extraItems.length > 0) {
    const seen = new Set<number>()
    const cleanExtras: V17ExtraItem[] = []
    for (const rawItem of c.extraItems.slice(0, MAX_EXTRA_ITEMS)) {
      if (!rawItem || typeof rawItem !== 'object') continue
      const number = rawItem.number
      const sectionIndex = rawItem.sectionIndex
      const sectionId =
        typeof rawItem.sectionId === 'string' && SECTION_ID_PATTERN.test(rawItem.sectionId.trim())
          ? rawItem.sectionId.trim()
          : undefined
      const text = typeof rawItem.text === 'string' ? rawItem.text.trim().slice(0, MAX_CUSTOM_ITEM_TEXT) : ''
      if (
        typeof number !== 'number' ||
        !Number.isInteger(number) ||
        number < FIRST_EXTRA_ITEM_NUMBER ||
        number > LAST_EXTRA_ITEM_NUMBER ||
        seen.has(number) ||
        typeof sectionIndex !== 'number' ||
        !Number.isInteger(sectionIndex) ||
        sectionIndex < 0 ||
        sectionIndex > 99 ||
        !text
      ) {
        continue
      }
      seen.add(number)
      cleanExtras.push({
        number,
        sectionIndex,
        ...(sectionId ? { sectionId } : {}),
        text,
      })
    }
    if (cleanExtras.length > 0) out.extraItems = cleanExtras
  }

  return hasV17Customization(out) ? out : undefined
}

/** يعيد نسخة جديدة من القالب بعد تطبيق التخصيص الكامل؛ لا يعدّل الكائن الأصلي أبدًا. */
export function applyV17Customization(
  form: V17FormTemplate,
  customization: V17FormCustomization | null | undefined,
): V17FormTemplate {
  if (!hasV17Customization(customization)) return form

  const title = customization?.titleOverride?.trim() || form.title

  if (!form.sections) {
    return title !== form.title ? { ...form, title } : form
  }

  const overrides = customization?.textOverrides ?? {}
  const secTitleOverrides = customization?.sectionTitleOverrides ?? {}
  const hiddenSecSet = new Set(customization?.hiddenSectionIds ?? [])
  const hiddenItemSet = new Set(customization?.hiddenItemNumbers ?? [])
  const extras = customization?.extraItems ?? []
  const extraSections = customization?.extraSections ?? []
  const itemOrderBySection = customization?.itemOrderBySection ?? {}

  const builtSections: Array<{ id: string; title: string; items: V17FormItem[] }> = []

  // 1) Base sections (excluding soft-hidden sections)
  form.sections.forEach((sec, secIdx) => {
    const id = baseSectionId(secIdx)
    if (hiddenSecSet.has(id)) return

    const secTitle = secTitleOverrides[id]?.trim() || sec.title
    const items: V17FormItem[] = []

    for (const item of sec.items) {
      if (hiddenItemSet.has(item.number)) continue
      const text = overrides[String(item.number)]
      items.push(text && text.trim() ? { ...item, text: text.trim() } : item)
    }

    for (const extra of extras) {
      const targetSecId = extra.sectionId ?? baseSectionId(extra.sectionIndex)
      if (targetSecId !== id) continue
      items.push({ number: extra.number, text: extra.text, itemType: 'check', hasCheckbox: true })
    }

    builtSections.push({ id, title: secTitle, items })
  })

  // 2) Custom added sections
  for (const extraSec of extraSections) {
    if (hiddenSecSet.has(extraSec.id)) continue
    const secTitle = secTitleOverrides[extraSec.id]?.trim() || extraSec.title
    const items: V17FormItem[] = []
    for (const extra of extras) {
      if (extra.sectionId !== extraSec.id) continue
      items.push({ number: extra.number, text: extra.text, itemType: 'check', hasCheckbox: true })
    }
    builtSections.push({ id: extraSec.id, title: secTitle, items })
  }

  // 3) Reorder sections if sectionOrder specified
  const secOrder = customization?.sectionOrder ?? []
  let orderedSections = builtSections
  if (secOrder.length > 0) {
    const pos = new Map<string, number>()
    secOrder.forEach((id, idx) => pos.set(id, idx))
    orderedSections = [...builtSections].sort((a, b) => {
      const ia = pos.has(a.id) ? pos.get(a.id)! : Number.MAX_SAFE_INTEGER
      const ib = pos.has(b.id) ? pos.get(b.id)! : Number.MAX_SAFE_INTEGER
      return ia - ib
    })
  }

  // 4) Reorder items inside each section if itemOrderBySection specified
  const finalSections: V17FormSection[] = orderedSections.map((sec) => {
    const order = itemOrderBySection[sec.id]
    if (!order || order.length === 0) {
      return { id: sec.id, title: sec.title, items: sec.items }
    }
    const pos = new Map<number, number>()
    order.forEach((num, idx) => pos.set(num, idx))
    const sortedItems = [...sec.items].sort((a, b) => {
      const ia = pos.has(a.number) ? pos.get(a.number)! : Number.MAX_SAFE_INTEGER
      const ib = pos.has(b.number) ? pos.get(b.number)! : Number.MAX_SAFE_INTEGER
      return ia - ib
    })
    return { id: sec.id, title: sec.title, items: sortedItems }
  })

  const allItems = finalSections.flatMap((s) => s.items)
  const itemCount = allItems.length
  const multiDayItemCount = allItems.filter((it) => it.itemType === 'multi_day').length
  const subfieldsItemCount = allItems.filter((it) => it.itemType === 'subfields').length

  return {
    ...form,
    title,
    sections: finalSections,
    itemCount,
    multiDayItemCount,
    subfieldsItemCount,
  }
}

export function nextExtraItemNumber(
  form: V17FormTemplate,
  customization: V17FormCustomization | undefined,
): number | null {
  let max = FIRST_EXTRA_ITEM_NUMBER - 1
  for (const sec of form.sections ?? []) for (const it of sec.items) max = Math.max(max, it.number)
  for (const ex of customization?.extraItems ?? []) max = Math.max(max, ex.number)
  const next = max + 1
  return next > LAST_EXTRA_ITEM_NUMBER ? null : next
}

export function isExtraItem(
  customization: V17FormCustomization | undefined,
  itemNumber: number,
): V17ExtraItem | undefined {
  return customization?.extraItems?.find((e) => e.number === itemNumber)
}
