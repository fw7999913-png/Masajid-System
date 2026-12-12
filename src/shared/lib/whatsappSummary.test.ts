import { describe, expect, it } from 'vitest'
import type { ProjectDefectRecord } from '../../../shared/defects'
import type { VisitRecord } from '../../../shared/field'
import type { ProjectRecord } from '../../../shared/projects'
import { formatDefectsWhatsAppSummary, formatVisitWhatsAppSummary } from './whatsappSummary'

const sampleProject: ProjectRecord = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'ترميم المواضي',
  type: 'independent',
  status: 'active',
  mosqueName: 'جامع النور',
  area: 'الرياض',
  assigned: true,
  canManage: true,
  supervisors: [{ id: 'u1', name: 'م. أحمد' }],
}

describe('WhatsApp summary formatters', () => {
  it('formats a daily visit summary in clean Arabic with Saudi time and observations', () => {
    const visit: VisitRecord = {
      id: 'v1',
      projectId: sampleProject.id,
      occurredAt: '2026-12-10T08:00:00.000Z',
      notes: 'تقدم جيد في الموقع',
      followUpActions: 'استلام العزل غدًا',
      createdBy: 'u1',
      createdByName: 'م. أحمد',
      createdAt: '2026-12-10T08:05:00.000Z',
      updatedAt: '2026-12-10T08:05:00.000Z',
      canEdit: true,
      attachments: [],
      observations: [
        {
          id: 'o1',
          projectId: sampleProject.id,
          visitId: 'v1',
          description: 'معالجة تسرب ماسورة التغذية',
          notes: 'تم إبلاغ السباك',
          categoryCode: 'plumbing',
          categoryLabel: 'سباكة',
          location: 'المواضي الشرقية',
          status: 'open',
          createdBy: 'u1',
          createdByName: 'م. أحمد',
          createdAt: '2026-12-10T08:05:00.000Z',
          updatedAt: '2026-12-10T08:05:00.000Z',
          canEdit: true,
          attachments: [],
        },
      ],
    }

    const text = formatVisitWhatsAppSummary(sampleProject, visit)
    expect(text).toContain('جمعية عمارة بيوت الله')
    expect(text).toContain('جامع النور')
    expect(text).toContain('ترميم المواضي')
    expect(text).toContain('معالجة تسرب ماسورة التغذية')
    expect(text).toContain('المواضي الشرقية')
    expect(text).toContain('استلام العزل غدًا')
    expect(text).toContain('تقدم جيد في الموقع')
  })

  it('formats contractor defects summary filtering open items by default', () => {
    const defects: ProjectDefectRecord[] = [
      {
        key: 'obs:1',
        projectId: sampleProject.id,
        sourceType: 'observation',
        sourceBadge: 'زيارة يومية',
        status: 'open',
        title: 'رطوبة جدار',
        location: 'دورة مياه 1',
        notes: 'يلزم إعادة العزل',
        observationId: '1',
        visitId: 'v1',
        formSubmissionId: null,
        formTemplateCode: null,
        formTemplateTitle: null,
        formContextKey: null,
        formContextLabel: null,
        formFieldKey: null,
        formFieldLabel: null,
        createdByName: 'م. أحمد',
        createdAt: '2026-12-10T08:00:00.000Z',
        resolutionNotes: '',
        resolvedByName: null,
        resolvedAt: null,
        canEdit: true,
        beforePhotos: [],
        afterPhotos: [],
      },
      {
        key: 'form:2',
        projectId: sampleProject.id,
        sourceType: 'form_field',
        sourceBadge: 'F16 · دورة مياه 2',
        status: 'resolved',
        title: 'اختبار الضغط',
        location: 'دورة مياه 2',
        notes: '',
        observationId: null,
        visitId: null,
        formSubmissionId: 's1',
        formTemplateCode: 'F16',
        formTemplateTitle: 'الأعمال الصحية',
        formContextKey: 'wc_2',
        formContextLabel: 'دورة مياه 2',
        formFieldKey: 'pressure',
        formFieldLabel: 'اختبار الضغط',
        createdByName: 'م. أحمد',
        createdAt: '2026-12-10T08:00:00.000Z',
        resolutionNotes: 'تم الشد',
        resolvedByName: 'م. أحمد',
        resolvedAt: '2026-12-10T10:00:00.000Z',
        canEdit: true,
        beforePhotos: [],
        afterPhotos: [],
      },
    ]

    const openOnly = formatDefectsWhatsAppSummary(sampleProject, defects, true)
    expect(openOnly).toContain('رطوبة جدار')
    expect(openOnly).not.toContain('اختبار الضغط')

    const all = formatDefectsWhatsAppSummary(sampleProject, defects, false)
    expect(all).toContain('رطوبة جدار')
    expect(all).toContain('اختبار الضغط')
    expect(all).toContain('[تمت المعالجة]')
  })
})
