import { describe, expect, it } from 'vitest'
import { getV17FormByCode } from '../../../../shared/engineeringFormsCatalog'
import {
  applyV17Customization,
  nextExtraItemNumber,
} from '../../../../shared/v17Customization'

const form = getV17FormByCode('F01') ?? getV17FormByCode('F-01')

describe('applyV17Customization', () => {
  it('leaves the master template untouched and returns same object when nothing is customized', () => {
    if (!form) throw new Error('catalog form missing')
    expect(applyV17Customization(form, undefined)).toBe(form)
    expect(applyV17Customization(form, {})).toBe(form)
  })

  it('overrides item text and appends custom items only in the returned copy', () => {
    if (!form || !form.sections) throw new Error('catalog form missing')
    const firstItem = form.sections[0]!.items[0]!
    const originalText = firstItem.text
    const originalCount = form.itemCount
    const custom = {
      textOverrides: { [String(firstItem.number)]: 'نص معدّل لهذا المسجد' },
      extraItems: [{ number: 101, sectionIndex: 0, text: 'بند مخصص' }],
    }
    const next = applyV17Customization(form, custom)
    expect(next.sections![0]!.items[0]!.text).toBe('نص معدّل لهذا المسجد')
    expect(next.sections![0]!.items.at(-1)!.text).toBe('بند مخصص')
    expect(next.itemCount).toBe(originalCount + 1)
    expect(form.sections[0]!.items[0]!.text).toBe(originalText)
    expect(nextExtraItemNumber(form, custom)).toBe(102)
  })
})
