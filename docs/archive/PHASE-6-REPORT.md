# تقرير المرحلة السادسة — محرك الاستمارات الهندسية الـ 41 والتخصيص

**المشروع:** `Masajid-System`  
**الفرع:** `feat/phase-6-engineering-forms-customization` (مبني على `main` بعد دمج PR #5 عند الالتزام `e19b3ee`)  
**التاريخ:** 12 ديسمبر 2026  
**الحالة:** جاهز للمراجعة (لم يُدمج تلقائيًا في `main`، ولم تبدأ المرحلة السابعة)

---

## 1. الوظائف التي أصبحت تعمل بالفعل وكتالوج الاستمارات الـ 41

### أ. اختصار صفحة المشروع وفهرس الاستمارات (`/projects/:projectId/forms`)
- تفعيل اختصار **«الاستمارات الهندسية»** داخل صفحة المشروع إلى جانب اختصارات المرحلتين الرابعة والخامسة، مع إبقاء الأقسام غير المنفذة بعد (المهام المتقدمة، تقارير Excel وPDF، الأرشفة والمزامنة، الدروس المستفادة) كنص إرشادي غير تفاعلي فقط.
- بناء فهرس متكامل للاستمارات الـ 41 يتضمن:
  - **بحثًا عربيًا مُطبّعًا** (`ة/ه`، `ى/ي`، `أ/إ/آ`، وإزالة التشكيل) بالرمز أو الرقم أو العنوان أو الوصف.
  - **تصفية حسب التصنيف الهندسي** الأربع المعتمدة في `docs/FIELD-FOLLOWUP-AND-ARCHIVE.md`.
  - عرض الاستمارات المعبّأة في المشروع مع حالتها (`مسودة محفوظة` / `مكتملة`) وإصدار القالب وعدد الصور والمنشئ وآخر تحديث بتوقيت السعودية (`Asia/Riyadh`).
  - إظهار أو إخفاء الاستمارات المستبعدة لهذا المشروع للمشرف المسؤول دون حذف أي سجل تاريخي.

### ب. تصنيف الاستمارات الـ 41 المتوفرة من اليوم الأول (`F01`–`F41`)
بُنيت جميع الاستمارات الـ 41 التزامًا بالجرد الموثق في `docs/FIELD-FOLLOWUP-AND-ARCHIVE.md` (مع جعل جميع الحقول غير الضرورية اختيارية تمامًا، والتمييز بين `غير مفحوص` و`منفذ ومطابق` و`يحتاج معالجة` و`غير منطبق`):

| التصنيف الهندسي | الرمز | العدد | الاستمارات المشمولة |
|---|---|---:|---|
| **التجهيز والأساسات** | `prep_foundations` | 6 | `F01` الحفر والردم؛ `F02` البيارات؛ `F03` الخزان؛ `F04` صبة النظافة والقواعد – المنارة؛ `F05` الردم بعد صب القواعد؛ `F06` الميدة وصبة النظافة (5 أيام رش) |
| **الهيكل الإنشائي والمباني** | `structure_masonry` | 8 | `F07` إنشاء المنارة؛ `F08` الأعمدة (7 أيام رش)؛ `F09` التسليح والتخشيبة والصب؛ `F10` السقف (7 أيام رش)؛ `F11` كمرة الربط فوق الشبابيك؛ `F12` أعمال البناء – مسجد الحمراء؛ `F13` الطبانة؛ `F14` مباني المسجد والسترة |
| **التأسيسات والعزل** | `mep_insulation` | 6 | `F15` أعمال الكهرباء (4 أقسام)؛ `F16` الأعمال الصحية (متكرر حسب دورة المياه)؛ `F17` التأريض والحماية من الصواعق؛ `F18` التكييف والتهوية (متكرر حسب الوحدة)؛ `F19` الصوتيات وكاميرات المراقبة؛ `F20` عزل السطح المائي والحراري |
| **التشطيبات** | `finishing` | 21 | `F21` اللياسة الداخلية والخارجية؛ `F22` اللياسة حسب المناطق (متكرر حسب الغرفة/المنطقة)؛ `F23` الألمنيوم والشبابيك؛ `F24` الواجهات الخارجية؛ `F25` ألواح الطين؛ `F26` الأسقف الجبسية؛ `F27` بورسلان جدران الحمامات والمواضي؛ `F28` رخام حوائط وأعمدة المسجد والمحراب؛ `F29` أرضيات حمامات المسجد ودورات المياه؛ `F30` الأرصفة الخارجية والإنترلوك؛ `F31` البلاط للأرضيات أسفل الفرش؛ `F32` بلاط الأسطح؛ `F33` بورسلان أرضيات السكن (3 أيام متابعة)؛ `F34` درج المنارة؛ `F35` رخام أرضيات المسجد؛ `F36` رخام بسطات المداخل وسلالم المسجد؛ `F37` رخام درج السكن؛ `F38` سلم المنارة؛ `F39` الأبواب؛ `F40` الدهانات؛ `F41` لوحة المشروع واللوحات الإرشادية |
| **الإجمالي** | — | **41** | جميع القوالب مزروعة ومفعّلة بإصدار `v1` مباشرة ضمن الترحيل `010` |

---

## 2. معمارية محرك الاستمارات، الإصدارات، التكرار بالسياق، والتخصيص

### أ. المحرك المبني على التعريفات (Schema-Driven) ونظام الإصدارات (Versioning)
- بدل بناء 41 صفحة جامدة، يقرأ المحرك (`src/features/forms/domain/formsEngine.ts` و`FormSubmissionPage.tsx`) تعريف القالب (`FormSchemaSnapshot`) المكون من أقسام وحقول بمفاتيح مستقرة (لا يعتمد على أرقام البنود المطبوعة).
- يُخزَّن كل إصدار قالب في جدول `app.engineering_form_template_versions` غير القابل للتعديل (`INSERT` + `SELECT` فقط لدور التشغيل).
- عند إنشاء أي استمارة (`app.engineering_form_submissions`) ترتبط مباشرة بمعرّف إصدار القالب `template_version_id` ورقمه `template_version`. فإذا أصدر مدير النظام إصدارًا جديدًا (`v2`) للقالب العام، تبقى جميع الاستمارات القديمة مرتبطة بإصدارها الأصلي (`v1`) دون أي تعطل أو فقدان بيانات، بينما تستخدم الاستمارات الجديدة الإصدار الأحدث تلقائيًا.

### ب. التكرار حسب السياق (Repeatable Sections / Contexts)
- تدعم الأقسام الموسومة بـ `repeatable: true` إضافة أي عدد من السياقات المستقلة داخل الاستمارة نفسها (مثل: «دورة مياه 1» و«دورة مياه 2»، «اليوم 1»..«اليوم 7» للرش، «الخلاطة 1» و«الخلاطة 2» لاختبار الهبوط، أو «سكن الإمام — غرفة 1» و«سكن المؤذن — غرفة 1») لكل منها مفتاح ثابت `contextKey` واسم قابل للتخصيص وقيم مستقلة تمامًا.
- حفظ تلقائي لمسودة محلية في `localStorage` مع شارة واضحة تفرق بين **«مسودة محلية»** و**«محفوظ في النظام»**، ودعم `clientRequestId` لمنع التكرار عند إعادة المحاولة.

### ج. التخصيص وإخفاء الأقسام دون حذف أي بيانات تاريخية
- يتيح جدول `app.project_form_customizations` ومكوّن `FormCustomizationPanel.tsx` للمشرف المسؤول عن المشروع (`internal.manages`):
  - إخفاء أو إظهار استمارة كاملة في فهرس المشروع.
  - إخفاء أو إظهار أقسام محددة، وإعادة ترتيب الأقسام (`للأعلى ↑` / `للأسفل ↓`).
  - إخفاء بنود فردية أو تخصيص تسمياتها، وإضافة حقول مخصصة محلية لهذا المشروع دون التأثير على أي مشروع آخر.
- **حماية البيانات التاريخية:** إخفاء قسم أو بند لا يحذف بياناته أبدًا؛ بل يكتشف المحرك وجود بيانات محفوظة في أقسام مخفية (`hiddenSectionsWithData`) ويعرض تنبيهًا واضحًا **«توجد بيانات محفوظة في أقسام مخفية»** مع زر **«عرض البيانات المخفية»** للاطلاع عليها في أي وقت.

---

## 3. دمج التصوير المستقل لكل بند وسياق مع `StorageAdapter`

- أُعيد استخدام طبقة التخزين `StorageAdapter` (`LocalDiskStorageAdapter`) والتحقق من التوقيع الثنائي لملفات الصور (JPEG/PNG/WebP وسقف 10 ميجابايت) ومكوّن `<PhotoAttachments>` من المرحلة الرابعة دون أي تكرار.
- وُسّع جدول `app.attachments` في الترحيل `010` ليدعم نطاقين جديدين إلى جانب `observation` و`visit`:
  1. `scope_type = 'form_field'`: يرتبط بـ `(project_id, form_submission_id, form_context_key, form_field_key)`.
  2. `scope_type = 'form_submission'`: صور عامة للاستمارة ترتبط بـ `(project_id, form_submission_id)`.
- يفرض قيد المفتاح الأجنبي المركب `FOREIGN KEY (project_id, form_submission_id)` ومشغّل `internal.validate_attachment_target()` عزلًا تامًا يمنع ربط صورة باستمارة مشروع آخر أو نقل صورة لاحقًا من بند/سياق إلى آخر (`IMMUTABLE` عند التحديث)، مع دعم عدة صور للبند، والمعاينة المكبّرة، والاستبدال، والأرشفة الناعمة.

---

## 4. التغييرات في قاعدة البيانات وعقود HTTP API

### أ. الترحيل الجديد `db/migrations/010_engineering_forms_engine.sql`
حُفظت الترحيلات السابقة `001`–`009` وملفات التخطيط `01`–`05` دون أي تعديل، وأُنشئ الترحيل `010_engineering_forms_engine.sql`:
- الجداول الجديدة: `app.engineering_form_templates`، `app.engineering_form_template_versions`، `app.project_form_customizations`، `app.engineering_form_submissions`.
- فهارس الجاهزية للمرحلتين 7 و8: `(project_id, template_code, updated_at DESC)` و`(project_id, updated_at DESC) WHERE archived_at IS NULL` و`attachments_form_sub_active_idx` لتسهيل تصدير تقارير Excel/PDF والمزامنة لاحقًا.
- زرع القوالب الـ 41 كاملة بإصداراتها الأولى `v1` داخل الترحيل مباشرة.
- توسيع `app.attachments` ودالة `internal.edits_form_submission(uuid)` وتحديث سياسات RLS ومشغّل `validate_attachment_target`.

### ب. نقاط HTTP API الجديدة (`server/http/api.ts` و`server/services/forms.ts`)

| المسار | الطريقة | الوظيفة |
|---|---|---|
| `/api/projects/:projectId/forms` | `GET` | جلب كتالوج الـ 41 استمارة مع تخصيصات المشروع والاستمارات المعبّأة |
| `/api/projects/:projectId/forms/templates/:templateId` | `GET` | تفاصيل قالب استمارة وتخصيص المشروع وسجل إصداراته |
| `/api/projects/:projectId/forms/templates/:templateId/customization` | `PUT` | حفظ تخصيص المشروع (إخفاء/إظهار/ترتيب/تسمية/حقول محلية) |
| `/api/forms/templates/:templateId/versions` | `POST` | إنشاء إصدار جديد (`version + 1`) للقالب (`system_admin` للعام أو `manages` للمحلي) |
| `/api/projects/:projectId/forms/submissions` | `POST` | إنشاء استمارة معبّأة مرتبطة بالإصدار النشط (مع `clientRequestId` Idempotency) |
| `/api/projects/:projectId/forms/submissions/:submissionId` | `GET` / `PATCH` | قراءة أو تحديث استمارة معبّأة مع صورها وإصدارها التاريخي |
| `/api/projects/:projectId/forms/submissions/:submissionId/archive` | `POST` | أرشفة ناعمة للاستمارة دون حذف نهائي |
| `/api/projects/:projectId/attachments?formSubmissionId=...&formContextKey=...&formFieldKey=...` | `POST` | رفع صورة لبند محدد وسياقه أو صورة عامة للاستمارة عبر `StorageAdapter` |

---

## 5. الصلاحيات (`RLS` + API) وسجل التدقيق

- **القراءة فقط للمشرفين الآخرين:** يقرأ جميع المشرفين فهرس الاستمارات والاستمارات المعبأة وصورها في مشاريع الآخرين (`canEdit = false`) ويُرفض أي إنشاء أو تعديل أو رفع صور أو تخصيص بـ `403 Forbidden`.
- **عزل الموظف غير المكلّف:** يُرفض وصول الموظف غير المكلّف للقراءة والكتابة (`403`).
- **صلاحيات الكتابة والتخصيص والإصدارات:**
  - إنشاء الاستمارة محصور بالمكلّفين (`internal.member_of`).
  - التعديل والأرشفة ورفع الصور محصور بمنشئ الاستمارة ضمن تكليفه أو بالمشرف المسؤول (`internal.edits_form_submission`).
  - تخصيص المشروع محصور بالمشرف المسؤول (`internal.manages`).
  - إصدار نسخة جديدة لقالب عام محصور بـ `system_admin`.
  - تسقط صلاحية الكتابة والرفع والتخصيص فورًا عند **نقل المسؤولية** ما لم يوجد **تكليف إداري مستقل**.
- **حماية التاريخ والتدقيق:** تبقى حقول `created_by` و`created_by_name` و`created_at` و`template_version_id` غير قابلة للتعديل، ويُمنع الحذف النهائي `DELETE` بالكامل على `masajid_runtime`، وتسجّل جميع العمليات تلقائيًا في `app.audit_events`.

---

## 6. قائمة الملفات الجديدة والمعدلة

### ملفات جديدة
- `db/migrations/010_engineering_forms_engine.sql`
- `shared/forms.ts`
- `shared/engineeringFormsCatalog.ts`
- `server/services/forms.ts`
- `src/features/forms/domain/formsEngine.ts`
- `src/features/forms/domain/formsEngine.test.ts`
- `src/features/forms/components/FormCustomizationPanel.tsx`
- `src/features/forms/pages/FormsCatalogPage.tsx`
- `src/features/forms/pages/FormSubmissionPage.tsx`
- `src/app/styles/forms.css`
- `tests/server/forms.test.ts`
- `tests/e2e/forms.spec.ts`
- `docs/PHASE-6-REPORT.md`

### ملفات معدلة
- `shared/field.ts` (إضافة نطاقي `form_field` و`form_submission` وحقول ربط الاستمارة الاختيارية في `AttachmentRecord`)
- `server/services/field.ts` (دعم رفع واستبدال وأرشفة صور بنود وسياقات الاستمارات عبر `StorageAdapter`)
- `server/http/api.ts` (ربط نقاط `/forms` وتوسيع حد جسم JSON إلى 192KB لطلبات الاستمارات وتمرير معاملات صور الاستمارات)
- `src/shared/lib/api.ts` (تمرير `formSubmissionId` و`formFieldKey` و`formContextKey` في `uploadAttachmentFile`)
- `src/shared/components/Icon.tsx` (أيقونتا `sliders` و`layers`)
- `src/features/field/components/PhotoAttachments.tsx` (دعم ربط الصور ببند وسياق استمارة)
- `src/features/field/components/FieldShortcuts.tsx` (تفعيل اختصار «الاستمارات الهندسية» وتحديث نص الأقسام القادمة)
- `src/app/ConnectedApp.tsx` (مسارات `/forms` و`/forms/templates/:templateId/new` و`/forms/submissions/:submissionId`)
- `src/app/styles/global.css` (استيراد `forms.css` وتعميم `.check-row` وتقييد `fieldset`/`select` بـ `min-width: 0; max-width: 100%` للشاشات الضيقة)
- `scripts/local/browser-tests.mjs` (إدراج `forms.spec.ts` ضمن حزمة اختبارات المتصفح)
- `Masajid-Preview.html` (إعادة توليد تلقائية عبر `npm run build:offline`)
- `CHANGELOG.md`، `README.md`، `AGENTS.md`

---

## 7. نتائج الاختبارات الفعلية (Node `24.22.1` + PostgreSQL 17 + Chrome)

| الأمر | الحالة | النتيجة الفعلية |
|---|---|---|
| `npm run build:offline` | ناجح | إعادة توليد `Masajid-Preview.html` (304.33 kB مضمّن بالكامل) |
| `npm run lint` (`eslint . --max-warnings 0`) | ناجح | 0 أخطاء، 0 تحذيرات |
| `npm run test` (`vitest run`) | ناجح | 6 ملفات، **45/45 اختبارًا** (منها 5 اختبارات جديدة لمحرك الاستمارات الـ 41 في `formsEngine.test.ts`) |
| `npm run typecheck:server` | ناجح | 0 أخطاء TypeScript في الخادم |
| `npm run build` (`typecheck` + `vite build`) | ناجح | بناء الإنتاج بنجاح دون أخطاء |
| `npm run test:server` (PostgreSQL 17 عبر Docker) | ناجح | تطبيق وإعادة فحص الترحيلات `001`–`010`، و**35/35 اختبارًا** عبر 6 ملفات (منها 4 اختبارات شاملة للمرحلة السادسة في `forms.test.ts`) |
| `CHROMIUM_PATH=/usr/bin/google-chrome npm run test:e2e` | ناجح | **26/26 اختبارًا** (`8` + `18` على الكمبيوتر `1440×1000` والجوال `360×800`، منها 4 اختبارات جديدة في `forms.spec.ts` دون أي فيض أفقي) |
| `CHROMIUM_PATH=/usr/bin/google-chrome npm run test:offline` | ناجح | **6/6 اختبارات** (`3 local-file` + `3 offline-document`) |

### مشكلات اكتُشفت وعولجت أثناء التحقق
1. **إرجاع `403` بدل `404` عند محاولة غير المدير إصدار نسخة لقالب عام:** كان استخدام `SELECT ... FOR UPDATE` قبل فحص الصلاحية في `FormsService.createTemplateVersion` يُفعّل سياسة `UPDATE RLS` في PostgreSQL ويخفي الصف كأنه غير موجود (`404`). فُصل فحص الوجود والصلاحية قبل القفل `FOR UPDATE` فأصبح يُعيد `403 Forbidden` بدقة.
2. **فيض عنصر `<fieldset>` ومربعات `.check-row` على الجوال (`360px`):** كشف اختبار Playwright على الجوال أن `<fieldset>` داخل لوحة التخصيص توسّع بعرض `min-content` بسبب نص `<select>` الطويل وأن `.check-row` كانت مقصورة على `.project-form`. عُمّم `fieldset { min-width: 0; max-width: 100%; }` وتنسيق `.check-row` في `global.css` فاجتاز اختبار الجوال والكمبيوتر بنسبة 100% دون أي تداخل أو فيض أفقي.

### القيود المتبقية خارج نطاق المرحلة السادسة
- لم تُنفّذ بعد في هذه المرحلة: إدارة المهام المتقدمة، تصدير تقارير Excel وPDF، أداة الأرشفة والمزامنة التلقائية مع جهاز الكمبيوتر، واجهات الدروس المستفادة، المخزون والوحدات الإدارية، أو الاستضافة والنشر الفعلي.
- النصوص الهندسية للبنود الـ 41 جاهزة ومُصنفة وقابلة للتخصيص والإصدار (`v2+`) ويمكن مطابقتها تفصيليًا مع النماذج الورقية الرسمية عند اعتماد التخطيط الطباعي في المرحلة السابعة.
