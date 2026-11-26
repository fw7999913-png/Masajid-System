import type { Project, Supervisor } from '../domain/project'

// Fictional fixtures only. This is a UI persona, not an authenticated account.
export const demoSupervisor: Supervisor = { id: 'demo-supervisor-1', name: 'المشرف الأول' }
const secondSupervisor: Supervisor = { id: 'demo-supervisor-2', name: 'المشرف الثاني' }
const thirdSupervisor: Supervisor = { id: 'demo-supervisor-3', name: 'المشرف الثالث' }

export const demoProjects: readonly Project[] = [
  {
    id: 'demo-project-01', name: 'صيانة مرافق الوضوء', mosqueName: 'مسجد النور التجريبي',
    area: 'الحي التجريبي · المنطقة أ', type: 'independent', supervisors: [demoSupervisor],
    description: 'نموذج مشروع مستقل لمراجعة مرافق الوضوء وتحديد أعمال الصيانة المطلوبة. جميع المعلومات المعروضة افتراضية.',
  },
  {
    id: 'demo-project-02', name: 'ترميم قاعة الصلاة', mosqueName: 'مسجد السلام التجريبي',
    area: 'الحي التجريبي · المنطقة ب', type: 'shared', supervisors: [demoSupervisor, secondSupervisor],
    description: 'نموذج مشروع مشترك لترميم قاعة الصلاة. يظهر المشروع بسجل واحد للمشرفين المشاركين، دون تكرار بياناته.',
  },
  {
    id: 'demo-project-03', name: 'تحسين المداخل والممرات', mosqueName: 'مسجد الرحمة التجريبي',
    area: 'الحي التجريبي · المنطقة ج', type: 'independent', supervisors: [demoSupervisor],
    description: 'نموذج مشروع مستقل لمراجعة المداخل والممرات وتوثيق احتياجات الصيانة الميدانية لاحقًا.',
  },
  {
    id: 'demo-project-04', name: 'صيانة الإنارة الداخلية', mosqueName: 'مسجد النور التجريبي',
    area: 'الحي التجريبي · المنطقة أ', type: 'shared', supervisors: [demoSupervisor, thirdSupervisor],
    description: 'مشروع آخر مستقل في هويته داخل المسجد التجريبي نفسه. تشابه اسم المسجد لا يدمج المشاريع أو يكررها.',
  },
  {
    id: 'demo-project-05', name: 'معالجة تسربات السطح', mosqueName: 'مسجد الهدى التجريبي',
    area: 'الحي التجريبي · المنطقة د', type: 'independent', supervisors: [secondSupervisor],
    description: 'نموذج لمشروع يديره مشرف آخر، متاح للاطلاع في جميع المشاريع. لا تتضمن هذه المرحلة أي تعديل للبيانات.',
  },
  {
    id: 'demo-project-06', name: 'صيانة الساحة الخارجية', mosqueName: 'مسجد الإحسان التجريبي',
    area: 'الحي التجريبي · المنطقة هـ', type: 'shared', supervisors: [secondSupervisor, thirdSupervisor],
    description: 'نموذج مشروع مشترك بين مشرفين آخرين. يظهر مرة واحدة ضمن جميع المشاريع، ولا يظهر ضمن مشاريع المشرف الأول.',
  },
]
