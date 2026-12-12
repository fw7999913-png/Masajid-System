import { useState, type FormEvent } from 'react'
import type {
  FormFieldType,
  FormSchemaSnapshot,
  ProjectCustomFieldDefinition,
  ProjectFormCustomization,
} from '../../../../shared/forms'
import { api, errorMessage } from '../../../shared/lib/api'

const fieldTypeLabels: Record<FormFieldType, string> = {
  status: 'حالة فحص (منفذ / يحتاج معالجة / غير منطبق)',
  text: 'نص قصير',
  textarea: 'ملاحظات نصية',
  number: 'قراءة رقمية / قياس',
  boolean: 'نعم / لا',
  date: 'تاريخ',
  select: 'قائمة اختيارات',
}

export function FormCustomizationPanel({
  projectId,
  templateId,
  schema,
  initialCustomization,
  onSaved,
}: {
  projectId: string
  templateId: string
  schema: FormSchemaSnapshot
  initialCustomization: ProjectFormCustomization | null
  onSaved: (updated: ProjectFormCustomization) => void
}) {
  const defaultOrder = schema.sections.map((s) => s.key)
  const [hidden, setHidden] = useState(initialCustomization?.hidden ?? false)
  const [hiddenSections, setHiddenSections] = useState<string[]>(initialCustomization?.hiddenSectionKeys ?? [])
  const [sectionOrder, setSectionOrder] = useState<string[]>(() => {
    const existing = initialCustomization?.sectionOrder ?? []
    const merged = [...existing.filter((k) => defaultOrder.includes(k))]
    for (const k of defaultOrder) {
      if (!merged.includes(k)) merged.push(k)
    }
    return merged
  })
  const [hiddenFields, setHiddenFields] = useState<string[]>(initialCustomization?.hiddenFieldKeys ?? [])
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string>>(
    initialCustomization?.fieldLabelOverrides ?? {},
  )
  const [customFields, setCustomFields] = useState<ProjectCustomFieldDefinition[]>(
    initialCustomization?.customFields ?? [],
  )

  const [newSectionKey, setNewSectionKey] = useState<string>(defaultOrder[0] ?? '')
  const [newFieldLabel, setNewFieldLabel] = useState('')
  const [newFieldType, setNewFieldType] = useState<FormFieldType>('status')
  const [newFieldUnit, setNewFieldUnit] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  function toggleSection(key: string) {
    setHiddenSections((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
    setStatusMsg('')
  }

  function moveSection(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= sectionOrder.length) return
    setSectionOrder((prev) => {
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item!)
      return next
    })
    setStatusMsg('')
  }

  function toggleField(fieldKey: string) {
    setHiddenFields((prev) => (prev.includes(fieldKey) ? prev.filter((k) => k !== fieldKey) : [...prev, fieldKey]))
    setStatusMsg('')
  }

  function addCustomField() {
    const lbl = newFieldLabel.trim()
    if (!lbl || !newSectionKey) return
    const key = `custom_${Date.now().toString(36)}_${customFields.length + 1}`
    setCustomFields((prev) => [
      ...prev,
      {
        sectionKey: newSectionKey,
        key,
        label: lbl,
        type: newFieldType,
        ...(newFieldUnit.trim() ? { unit: newFieldUnit.trim() } : {}),
      },
    ])
    setNewFieldLabel('')
    setNewFieldUnit('')
    setStatusMsg('')
  }

  async function saveCustomization(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const saved = await api<ProjectFormCustomization>(
        `projects/${encodeURIComponent(projectId)}/forms/templates/${encodeURIComponent(templateId)}/customization`,
        'PUT',
        {
          hidden,
          hiddenSectionKeys: hiddenSections,
          sectionOrder,
          hiddenFieldKeys: hiddenFields,
          fieldLabelOverrides: labelOverrides,
          customFields,
        },
      )
      setStatusMsg('تم حفظ تخصيص المشروع بنجاح (دون حذف أي بيانات مسجلة سابقًا).')
      onSaved(saved)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const sectionByKey = new Map(schema.sections.map((s) => [s.key, s]))

  return (
    <form
      className="detail-panel field-stack project-form inline-edit-form"
      style={{ maxWidth: '100%' }}
      onSubmit={saveCustomization}
      aria-label="تخصيص الاستمارة على مستوى المشروع"
    >
      <div>
        <h2>تخصيص الاستمارة لهذا المشروع فقط</h2>
        <p className="view-description">
          يمكنك إخفاء أقسام أو بنود لا تنطبق على هذا المسجد، أو إعادة ترتيب الأقسام، أو إضافة حقول محلية للمشروع.
          التخصيص معزول تمامًا لهذا المشروع ولا يحذف أي بيانات مسجلة سابقًا.
        </p>
      </div>

      <label className="check-row">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        <span>إخفاء هذه الاستمارة من فهرس المشروع الافتراضي (تبقى بياناتها محفوظة)</span>
      </label>

      <div className="field-stack">
        <h3>الأقسام وترتيبها وإخفاؤها</h3>
        {sectionOrder.map((secKey, index) => {
          const sec = sectionByKey.get(secKey)
          if (!sec) return null
          const isHidden = hiddenSections.includes(secKey)
          return (
            <div key={secKey} className="cust-section-row">
              <div className="cust-section-head">
                <label className="check-row" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={!isHidden}
                    onChange={() => toggleSection(secKey)}
                  />
                  <span>
                    <strong>{sec.title}</strong> {isHidden ? '(مخفي في هذا المشروع)' : ''}
                  </span>
                </label>
                <div className="form-actions">
                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    disabled={index === 0}
                    onClick={() => moveSection(index, -1)}
                    aria-label={`نقل قسم ${sec.title} للأعلى`}
                  >
                    للأعلى ↑
                  </button>
                  <button
                    type="button"
                    className="button-secondary compact-btn"
                    disabled={index === sectionOrder.length - 1}
                    onClick={() => moveSection(index, 1)}
                    aria-label={`نقل قسم ${sec.title} للأسفل`}
                  >
                    للأسفل ↓
                  </button>
                </div>
              </div>

              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                  تخصيص بنود هذا القسم ({sec.fields.length})
                </summary>
                <div className="field-stack" style={{ marginBlockStart: '10px' }}>
                  {sec.fields.map((field) => {
                    const fieldHidden = hiddenFields.includes(field.key)
                    return (
                      <div key={field.key} className="form-grid-2" style={{ alignItems: 'center' }}>
                        <label className="check-row" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={!fieldHidden}
                            onChange={() => toggleField(field.key)}
                          />
                          <span>{field.label}</span>
                        </label>
                        <input
                          type="text"
                          maxLength={200}
                          aria-label={`تخصيص تسمية البند ${field.label}`}
                          placeholder="تسمية مخصصة اختيارية لهذا المشروع"
                          value={labelOverrides[field.key] ?? ''}
                          onChange={(e) =>
                            setLabelOverrides((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                        />
                      </div>
                    )
                  })}
                </div>
              </details>
            </div>
          )
        })}
      </div>

      <fieldset className="field-stack" style={{ border: '1px solid var(--color-border)', borderRadius: '10px', padding: '14px' }}>
        <legend style={{ fontWeight: 'bold', paddingInline: '6px' }}>إضافة حقل مخصص محلي لهذا المشروع</legend>
        <div className="form-grid-2">
          <label>
            القسم المستهدف
            <select value={newSectionKey} onChange={(e) => setNewSectionKey(e.target.value)}>
              {schema.sections.map((s) => (
                <option key={s.key} value={s.key}>{s.title}</option>
              ))}
            </select>
          </label>
          <label>
            اسم الحقل المخصص
            <input
              type="text"
              maxLength={200}
              value={newFieldLabel}
              onChange={(e) => setNewFieldLabel(e.target.value)}
              placeholder="مثال: فحص منسوب مدخل ذوي الإعاقة"
            />
          </label>
        </div>
        <div className="form-grid-2">
          <label>
            نوع الحقل
            <select value={newFieldType} onChange={(e) => setNewFieldType(e.target.value as FormFieldType)}>
              {(Object.entries(fieldTypeLabels) as [FormFieldType, string][]).map(([k, lbl]) => (
                <option key={k} value={k}>{lbl}</option>
              ))}
            </select>
          </label>
          <label>
            الوحدة (اختياري للأرقام)
            <input
              type="text"
              maxLength={40}
              value={newFieldUnit}
              onChange={(e) => setNewFieldUnit(e.target.value)}
              placeholder="مثال: سم / م² / بار"
            />
          </label>
        </div>
        <div>
          <button
            type="button"
            className="button-secondary compact-btn"
            disabled={!newFieldLabel.trim()}
            onClick={addCustomField}
          >
            + إضافة الحقل للقائمة
          </button>
        </div>
        {customFields.length > 0 && (
          <div className="field-stack">
            {customFields.map((cf) => (
              <div key={cf.key} className="field-item-head">
                <span>
                  <strong>{cf.label}</strong> ({fieldTypeLabels[cf.type]}) — {sectionByKey.get(cf.sectionKey)?.title ?? cf.sectionKey}
                </span>
                <button
                  type="button"
                  className="button-secondary compact-btn"
                  onClick={() => setCustomFields((prev) => prev.filter((item) => item.key !== cf.key))}
                >
                  إزالة
                </button>
              </div>
            ))}
          </div>
        )}
      </fieldset>

      {error && <p role="alert">{error}</p>}
      {statusMsg && <p role="status" className="field-item-notes">{statusMsg}</p>}
      <div className="form-actions">
        <button className="button-link" disabled={saving}>
          {saving ? 'جارٍ حفظ التخصيص…' : 'حفظ تخصيص المشروع'}
        </button>
      </div>
    </form>
  )
}
