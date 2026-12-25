// تخصيص بنود الاستمارة لكل نسخة معبّأة على حدة دون المساس بالقالب الأصلي (Master Template).
import type {
  V17ExtraItem,
  V17FormCustomization,
  V17FormItem,
  V17FormSection,
  V17FormTemplate,
} from './forms.ts'

export const MAX_CUSTOM_ITEM_TEXT = 400
export const MAX_EXTRA_ITEMS = 60
export const FIRST_EXTRA_ITEM_NUMBER = 101
export const LAST_EXTRA_ITEM_NUMBER = 999

export function hasV17Customization(c: V17FormCustomization | undefined): boolean {
  return Boolean(
    c && (Object.keys(c.textOverrides ?? {}).length > 0 || (c.extraItems ?? []).length > 0),
  )
}

/** يعيد نسخة جديدة من القالب بعد تطبيق التخصيص؛ لا يعدّل الكائن الأصلي أبدًا. */
export function applyV17Customization(
  form: V17FormTemplate,
  customization: V17FormCustomization | undefined,
): V17FormTemplate {
  if (!hasV17Customization(customization) || !form.sections) return form
  const overrides = customization?.textOverrides ?? {}
  const extras = customization?.extraItems ?? []
  const sections: V17FormSection[] = form.sections.map((sec, secIdx) => {
    const items: V17FormItem[] = sec.items.map((item) => {
      const text = overrides[String(item.number)]
      return text && text.trim() ? { ...item, text } : item
    })
    for (const extra of extras) {
      if (extra.sectionIndex !== secIdx) continue
      items.push({ number: extra.number, text: extra.text, itemType: 'check', hasCheckbox: true })
    }
    return { ...sec, items }
  })
  const itemCount = sections.reduce((sum, sec) => sum + sec.items.length, 0)
  return { ...form, sections, itemCount }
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
