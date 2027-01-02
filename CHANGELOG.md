# سجل التغييرات

## دعم رمز الدخول السريع (4 أرقام) وحماية محاولات الدخول — 2 يناير 2027

- **قواعد التحقق والتشفير ([`server/auth/password.ts`](server/auth/password.ts)، [`server/auth/sessions.ts`](server/auth/sessions.ts)):**
  - تحديث التحقق عند إنشاء حساب جديد أو إعادة تعيين الرمز من المدير أو تغييره من البروفايل ليقبل **4 أرقام فقط (`0-9`)** مع الإبقاء التام على تشفير Argon2id الآمن في قاعدة البيانات.
  - الإبقاء على قبول كلمات المرور القديمة المخزّنة مسبقًا أثناء تسجيل الدخول وتغيير الرمز لتجنب قفل أي حساب حالي.
- **حماية ضد التخمين (Rate Limiting — [`server/auth/sessions.ts`](server/auth/sessions.ts)، [`server/config/productionConfig.ts`](server/config/productionConfig.ts)، [`server/http/api.ts`](server/http/api.ts)، [`.env.example`](.env.example)):**
  - خفض الحد الافتراضي إلى 5 محاولات فاشلة لنفس الحساب أو عنوان IP خلال نافذة حظر مدتها 10 دقائق (`600` ثانية) مع رسالة واضحة وتصفير العدادات عند الدخول الناجح.
- **واجهات الدخول والإدارة والبروفايل ([`src/features/auth/Login.tsx`](src/features/auth/Login.tsx)، [`src/features/admin/pages/AdminPage.tsx`](src/features/admin/pages/AdminPage.tsx)، [`src/features/signatures/pages/AccountSettingsPage.tsx`](src/features/signatures/pages/AccountSettingsPage.tsx)، [`src/app/ProfilePage.tsx`](src/app/ProfilePage.tsx)):**
  - تحديث النصوص إلى «رمز الدخول (4 أرقام)» وتفعيل لوحة الأرقام على الجوال (`inputMode="numeric"` و`pattern="[0-9]*"`) مع إبقاء زر إظهار/إخفاء الرمز وعدم استخدام أي إيموجي.

## إعادة تصميم وتطوير قسم «الاعتمادات» و«استوديو التوقيع عالي الدقة» وإشعارات Web Push (ترحيل `025`) — 2 يناير 2027

- **قاعدة البيانات والترحيل الآمن ([`db/migrations/025_approvals_v2_parallel_push_committees.sql`](db/migrations/025_approvals_v2_parallel_push_committees.sql) — نطاق النواة `001`–`399`):**
  - إضافة `routing_mode` (`parallel` / `sequential`) على `app.approval_requests` مع حفظ التوافق التام للطلبات السابقة، وتمكين الحذف الناعم لمنشئ الطلب قبل اكتماله ولمدير النظام لحذف الطلبات التجريبية أو الملغاة دون أي صلاحية `DELETE` لـ `masajid_runtime`.
  - إضافة `job_title` في `app.user_preferences` ودالة `internal.list_approval_signers_v2()` لسحب الصفة الوظيفية المحفوظة تلقائيًا، وإضافة أعمدة استوديو التوقيع الاختيارية على `app.user_signatures`.
  - إنشاء جداول `app.approval_committees` (اللجان المحفوظة)، و`app.approval_fixed_forms` (سجل النماذج الثابتة)، و`app.push_subscriptions` + `internal.push_config` لإشعارات الدفع الفورية (`Web Push`).
- **الإشعارات الفورية والتنبيهات والوصول ([`server/services/push/webPushService.ts`](server/services/push/webPushService.ts)، [`public/sw.js`](public/sw.js)، [`src/shared/lib/webPush.ts`](src/shared/lib/webPush.ts)، [`src/features/projects/pages/ProjectsPage.tsx`](src/features/projects/pages/ProjectsPage.tsx)):**
  - الإبقاء التام على الشريط السفلي للجوال دون أي تغيير، مع إضافة شريط تنبيه تلقائي أعلى الصفحة الرئيسية للطلبات المنتظرة مع زر مباشر «مراجعة وتوقيع»، وإبراز عدّاد أحمر واضح على بطاقة الاعتمادات وبوابة الجمعية وتبويب «بانتظار توقيعي» (التبويب الافتراضي).
  - تفعيل إشعارات الدفع الفورية (`RFC 8291/8292`) بدون اعتماديات خارجية وإرسال إشعار فوري للموقّعين عند وصول طلب جديد ولصاحب الطلب عند اكتمال التواقيع مع الفتح المباشر للطلب عند الضغط على الإشعار.
- **استوديو التوقيع عالي الدقة ودمج PDF ([`src/features/signatures/lib/signatureProcessing.ts`](src/features/signatures/lib/signatureProcessing.ts)، [`src/features/signatures/components/SignaturePadModal.tsx`](src/features/signatures/components/SignaturePadModal.tsx)، [`src/app/ProfilePage.tsx`](src/app/ProfilePage.tsx)، [`server/services/approvals/pdfStamper.ts`](server/services/approvals/pdfStamper.ts)):**
  - استبدال الرسم منخفض الدقة برسم فيكتور ناعم `High-DPI` (`1800×640` بمنحنيات Bezier وتنعيم تلقائي) مع 4 ألوان حبر (أزرق حبر رسمي، أسود، كحلي، أخضر زمردي) و3 سماكات قلم وزر تراجع، وإضافة تبويب «تحميل التوقيع من الصور» مع عزل تلقائي للخلفية البيضاء داخل المتصفح وشريط حساسية وإعادة تلوين.
  - ترقية [`pdfStamper.ts`](server/services/approvals/pdfStamper.ts) لدمج التواقيع الحِبرية الشفافة عالية الدقة مباشرة في ملف PDF دون إعادة تصغير أو خلفية بيضاء مع الحفاظ الدقيق على الموقع والحجم ودوران الصفحات.
- **تبسيط شاشة الاعتمادات ومسار الإنشاء وتحديد المواقع بملء الشاشة ([`ApprovalsListWidget.tsx`](src/features/approvals/components/ApprovalsListWidget.tsx)، [`ApprovalEditorPage.tsx`](src/features/approvals/pages/ApprovalEditorPage.tsx)، [`ApprovalDetailPage.tsx`](src/features/approvals/pages/ApprovalDetailPage.tsx)، [`DocumentSignatureCanvas.tsx`](src/features/approvals/components/DocumentSignatureCanvas.tsx)، [`fixedFormRegistry.ts`](src/features/approvals/templates/fixedFormRegistry.ts)):**
  - تقسيم القسم إلى 3 تبويبات واضحة (`بانتظار توقيعي` [افتراضي]، `طلباتي ومتابعة`، `النماذج الثابتة` ببنية `Registry` مهيأة)، وبطاقات خفيفة بـزر إجراء رئيسي واحد وقائمة نقطية (`⋮`) تشمل «تذكير واتساب» متعدد الموقّعين و«حذف الطلب» مع نافذة تأكيد.
  - اختيار مسار التوقيع بزرّين (`الجميع معًا (متوازي)` افتراضيًا مقابل `بالترتيب (تسلسلي)`), واستبدال زر «إضافة موقّع» بقائمة اختيار متعددة بالبحث وسحب الصفات الوظيفية واللجان المحفوظة، وفتح خطوة تحديد المواقع بملء الشاشة الكامل مع فصل التمرير/التكبير عن الضغط المباشر والانتقال التلقائي وأزرار الإزاحة الدقيقة وفراغ سفلي كافٍ لأسفل الورقة.

## إعادة تصميم وتطوير قسم «الاستمارات الهندسية» (الجوال الميداني + وضع الهيكلة الحرة على الكمبيوتر + ترحيل `024`) — 2 يناير 2027

- **قاعدة البيانات والترحيل المتوافق للخلف ([`db/migrations/024_forms_v17_structure_and_report_photos.sql`](db/migrations/024_forms_v17_structure_and_report_photos.sql) — نطاق النواة `001`–`399`):**
  - إضافة عمود `v17_customization jsonb NULL` إلى `app.project_form_customizations` مع قيد فحص الحجم والنوع وفهرس `eng_submissions_template_lock_idx` وتحديث سياسات RLS لتمكين المشرفين المعيّنين ومديري المشاريع والقسم من حفظ هيكلة الاستمارة على مستوى المشروع فقط مع حظر `viewer` والحسابات الخارجية وصفر صلاحيات `DELETE` لـ `masajid_runtime`.
- **العقود والخدمات الخلفية ([`shared/forms.ts`](shared/forms.ts)، [`shared/v17Customization.ts`](shared/v17Customization.ts)، [`server/services/forms.ts`](server/services/forms.ts)، [`server/services/field.ts`](server/services/field.ts)، [`server/http/api.ts`](server/http/api.ts)):**
  - توسيع `V17FormCustomization` لدعم تعديل عنوان الاستمارة وأسماء الأقسام وإضافة/حذف الأقسام والبنود (حذف آمن غير متلف للبيانات التاريخية) وإعادة الترتيب بالسحب والإفلات والأسهم، مع إضافة `reportPhotoKeys` لكل دفعة لتحديد وترتيب صور تقرير الدفعة المستقل دون حذف صور الأرشيف.
  - إضافة مسارات API محمية بـ RLS: حفظ الهيكلة للمشروع (`PUT /api/projects/:projectId/forms/templates/:templateId/v17-structure`)، جلب المساجد المستهدفة مع حالة القفل (`GET .../propagation-targets`)، التعميم الانتقائي مع الحماية التلقائية ضد الاستمارات المعتمدة والمقفولة (`POST .../propagate-structure`)، وسحب صور من الزيارات اليومية لنفس المشروع مباشرة داخل بنود الاستمارة (`POST .../submissions/:submissionId/attachments/from-visit`).
- **فهرس الاستمارات ([`src/features/forms/pages/FormsCatalogPage.tsx`](src/features/forms/pages/FormsCatalogPage.tsx)):**
  - ضغط الترويسة (تبديل المسجد + نسبة الإنجاز + البحث)، تحويل المراحل الست وحالات التصفية إلى شريط أفقي قابل للسحب بالإصبع، إظهار الاستمارات الجارية تلقائيًا في أعلى القائمة، عرض الأسماء كاملة دون اقتطاع، حذف زر «إخفاء» من البطاقات نهائيًا، وإبقاء زر «فتح الاستمارة» بعرض كامل.
- **الاستمارة الميدانية على الجوال وواجهة الكمبيوتر ([`FormSubmissionPage.tsx`](src/features/forms/pages/FormSubmissionPage.tsx)، [`V17ItemEditorCard.tsx`](src/features/forms/components/V17ItemEditorCard.tsx)، [`FormManageDrawer.tsx`](src/features/forms/components/FormManageDrawer.tsx)، [`QuickBatchSignModal.tsx`](src/features/forms/components/QuickBatchSignModal.tsx)، [`VisitPhotoPickerModal.tsx`](src/features/forms/components/VisitPhotoPickerModal.tsx)، [`ReportPhotosSelectorView.tsx`](src/features/forms/components/ReportPhotosSelectorView.tsx)، [`StructurePropagationModal.tsx`](src/features/forms/components/StructurePropagationModal.tsx)، [`FormOfficialPdfView.tsx`](src/features/forms/components/FormOfficialPdfView.tsx)):**
  - إزالة الحشو الإداري قبل أول بند على الجوال ونقل أدوات الإدارة والتصدير والترويسة والملكية وحذف الاستمارة داخل درج «إدارة وتصدير»، وتفعيل الحفظ التلقائي الفوري دون remount وإزالة أزرار «حفظ المسودة» المكررة، وتحويل شريط الدفعات لسطر أفقي رفيع مع سطر واحد لنطاق الدفعة وتاريخها.
  - تبسيط بطاقة البند مع زر «تحديد القسم ✓» وإخفاء حقل الملاحظات افتراضيًا وإضافة زر الميكروفون للإملاء الصوتي بالعربية (`ar-SA` عبر `useSpeechDictation`) وزر صور مضغوط (تصوير مباشر + استوديو متعدد + سحب من صور الزيارات اليومية) وقسم «الاختبارات وجدول الرش» القابل للطي لكل دفعة وشريط سفلي ثابت للاعتماد والتوقيع السريع (بالتوقيع المحفوظ أو التوقيع بالإصبع).
  - واجهة الكمبيوتر بأربع تبويبات واضحة + مفتاح «تعديل هيكلة الاستمارة» الحر (على الكمبيوتر فقط) مع السحب والإفلات والأسهم والتعميم الانتقائي، وتطوير شاشة «تحديد صور التقرير» وإدراج التواقيع الإلكترونية في تقارير A4 وزر نسخ نص سجل رافد الشامل.

## محطة الفرز وتجهيز رافد المطوّرة (Desktop-First + توافق الجوال) وترحيل `023` — 1 يناير 2027

- **قاعدة البيانات والترحيل المتوافق للخلف ([`db/migrations/023_rafid_sorting_station.sql`](db/migrations/023_rafid_sorting_station.sql) — نطاق النواة `001`–`399`):**
  - إضافة دعم تعدد الأقسام والفرز على `app.attachments` (`sections text[]`، `primary_section`، `is_starred`، `is_excluded`، `sort_status`، `internal_status`) وحالة الرفع لرافد والمتابعة الداخلية على `app.visits` (`rafid_status`، `rafid_exported_at`، `internal_status`) مع تعبئة مبدئية آمنة (Backfill) من `MASAJID_DAILY_V2:` وتحديث دالة `app.set_visit_rafid_status` دون أي صلاحية `DELETE` على `masajid_runtime`.
- **منطق الفرز والتصدير الفعلي للخادم ([`shared/rafidSorting.ts`](shared/rafidSorting.ts)، [`server/services/field.ts`](server/services/field.ts)، [`server/services/rafidExport.ts`](server/services/rafidExport.ts)، [`server/http/api.ts`](server/http/api.ts)):**
  - مزامنة تلقائية لحقول الفرز عند حفظ الزيارات من الجوال دون أي تعديل على شاشة «الزيارة الميدانية الفورية».
  - إضافة مسارات API محمية بـ RLS: تحديث فرز الصورة فرديًا وجماعيًا تراكميًا (`/attachments/:attachmentId/sorting` و`/attachments/bulk-sorting`)، تأشير الزيارات جماعيًا لرافد (`/visits/rafid-bulk`)، تحديث حالة الملاحظة الداخلية (`/visits/:visitId/internal-status`)، وتصدير حزمة **ZIP** فعلية منظمة بمجلدات الأقسام مع خيار توزيع الصور المشتركة (`duplicate` مقابل `primary_only`) وتقرير **PDF مصوّر رسمي (A4)** بـ 4 صور في الصفحة واستبعاد 100% لوسم «داخلي» (`/rafid/export-zip` و`/rafid/export-pdf`).
- **واجهة «محطة الفرز وتجهيز رافد» ذات التبويبات الثلاثة (Green Soft Bento UI وصفر إيموجي):**
  - إنشاء [`RafidSortingStation.tsx`](src/features/field/components/RafidSortingStation.tsx)، [`RafidBasketPanel.tsx`](src/features/field/components/RafidBasketPanel.tsx)، [`RafidSortingDesk.tsx`](src/features/field/components/RafidSortingDesk.tsx)، [`RafidArchiveAndInternal.tsx`](src/features/field/components/RafidArchiveAndInternal.tsx)، [`RafidStationIcons.tsx`](src/features/field/components/RafidStationIcons.tsx)، و[`rafidStation.css`](src/app/styles/rafidStation.css) وربطها حصرًا بتبويب «سجل الزيارات وتجهيز رافد» في [`DailyFollowUpPage.tsx`](src/features/field/pages/DailyFollowUpPage.tsx) مع الإبقاء التام على شاشة الزيارة الميدانية الفورية دون أي تعديل.
  - **تبويب 1 (سجل الزيارات وسلة رافد الحية):** تخطيط عمودين على الكمبيوتر (وشريط عائم + نافذة سفلية على الجوال)، تنبيه الصور غير المفروزة مع زر «افرزها الآن»، شارة الحماية الخضراء، تبديل توزيع الصور المشتركة، تصفية المميزة بنجمة، دمج الملاحظات المتكررة بدون تكرار، والتصدير (ZIP / PDF A4 / نسخ الملخص) وسؤال التأشير التلقائي لرافد.
  - **تبويب 2 (طاولة الفرز السريع):** وضع التركيز مع اختصارات لوحة المفاتيح (`1`–`9` للأقسام، `S` للتمييز، `X` للاستبعاد، `Enter`/الأسهم للتنقل) وبطاقة اختيار القسم الرئيسي التلقائية، ووضع الشبكة للإضافة التراكمية الجماعية.
  - **تبويب 3 (أرشيف البنود والمتابعة الداخلية):** استعراض زمني حسب البند مع أداة مقارنة «قبل وبعد» وتصدير صور البند وحده، وقسم الملاحظات الداخلية المفتوحة مع زر «تمت المعالجة» وتجهيز رسالة واتساب مختصرة للمقاول.
- **الاختبارات والتحقق:** إضافة [`src/features/field/domain/rafidSorting.test.ts`](src/features/field/domain/rafidSorting.test.ts) و[`tests/server/rafidSorting.test.ts`](tests/server/rafidSorting.test.ts) والتحقق بـ Playwright على مقاسي الكمبيوتر (`1280×800`) والجوال (`390×844`) بما في ذلك اختبار حماية (Regression) لشاشة الزيارة الميدانية الفورية.

## إصلاح عاجل لإذن الميكروفون والإملاء الصوتي في الزيارة الميدانية الفورية — 1 يناير 2027

- **ترويسة الأمان (`server/http/api.ts`):** تحديث `Permissions-Policy` (المطبّقة على API وخادم الإنتاج `productionServer.ts`) من `camera=(self), microphone=(), geolocation=()` إلى `camera=(self), microphone=(self), geolocation=()` للسماح بالميكروفون للموقع نفسه، وإضافة تحقق خادم في [`tests/server/approvals.test.ts`](tests/server/approvals.test.ts).
- **الإملاء الصوتي وطلب الإذن ([`src/features/field/lib/useSpeechDictation.ts`](src/features/field/lib/useSpeechDictation.ts) و[`InstantCameraView.tsx`](src/features/field/components/InstantCameraView.tsx)):** فحص حالة إذن الميكروفون (`navigator.permissions.query`) قبل تشغيل `SpeechRecognition`، وإطلاق `navigator.mediaDevices.getUserMedia({ audio: true })` مع إيقاف المسارات فورًا قبل `recognition.start()` عند الحاجة لإظهار مربع الإذن الرسمي على Android Chrome دون تعارض، والتفريق الدقيق بين `not-allowed` و`service-not-allowed` و`no-speech`، وفتح حقل كتابة سريعة تلقائيًا كبديل فوري عند تعذّر الإملاء، مع اختبارات وحدة في [`src/features/field/lib/useSpeechDictation.test.ts`](src/features/field/lib/useSpeechDictation.test.ts).

## الزيارة الميدانية الفورية (Camera-First) — 1 يناير 2027

- **إعادة بناء شاشة «المتابعة اليومية والزيارة الميدانية» بتجربة Zero-Scroll بيد واحدة (Green Soft Bento UI وبصفر إيموجي):**
  - إنشاء مكونات معزولة ونظيفة في `src/features/field/components/` و`src/features/field/lib/`: [`InstantCameraView.tsx`](src/features/field/components/InstantCameraView.tsx)، [`VisitReviewView.tsx`](src/features/field/components/VisitReviewView.tsx)، [`AddTagBottomSheet.tsx`](src/features/field/components/AddTagBottomSheet.tsx)، [`QuickCloseBottomSheet.tsx`](src/features/field/components/QuickCloseBottomSheet.tsx)، [`FieldIcons.tsx`](src/features/field/components/FieldIcons.tsx)، [`useSpeechDictation.ts`](src/features/field/lib/useSpeechDictation.ts)، و[`visitDraftStore.ts`](src/features/field/lib/visitDraftStore.ts)، وتنسيقاتها في [`src/app/styles/instantVisit.css`](src/app/styles/instantVisit.css).
  - **شاشة العدسة الفورية (`0.5x | 1x | 2x`):** فتح مباشر على الكاميرا الخلفية عبر `getUserMedia` مع بديل سلس للرفع المتعدد من الاستوديو/كاميرا الجهاز، ودعم التقريب الحقيقي عند توفره أو الرقمي النظيف على الـ canvas مع حفظ شارة العدسة على كل لقطة، وشريط أوسمة أفقي يبدأ بـ «لقطات سريعة» ووسم «داخلي» بأيقونة قفل هادئة وزر «+ وسم»، وشريط إبهام سفلي (مربع المراجعة بالعدّاد، زر الالتقاط الأخضر الكبير، الإملاء الصوتي `ar-SA`، والاستوديو)، وحفظ تلقائي صامت للمسودة والصور في `localStorage` و`IndexedDB`.
  - **شاشة مراجعة الزيارة والفرز السريع:** بطاقة «فرز اللقطات السريعة» مع «تحديد الكل» والنقل بضغطة واحدة لأي قسم أو لـ «داخلي»، وبطاقات أقسام مجمّعة بمفتاح «يُجهّز لرافد» (مفعّل تلقائيًا للأقسام ومطفأ لـ «داخلي»)، والجمل الجاهزة المعتمدة والإملاء الصوتي ونسخ ملخص الزيارة/القسم مع استبعاد «داخلي» تلقائيًا.
  - **بطاقة الإغلاق السريع (`Bottom Sheet`):** ملخص تلقائي للمشروع والمشرف والتاريخ/الوقت السعودي (مع «تعديل التاريخ» للزيارات بأثر رجعي)، و«١. سبب الزيارة» بأزرار اختيار سريعة (`متابعة دورية` افتراضيًا) متزامنة مع حقل كتابة حرة، و«٢. ملاحظة عامة للزيارة (اختياري)» بالإملاء الصوتي، مع الحظر الكامل لوضع الإخفاء للمقاول وحالة العمل وتواجد المقاول وعدد العمالة.
  - **التوافق الكامل دون أي ترحيل إضافي:** توسيع [`shared/dailyVisit.ts`](shared/dailyVisit.ts) و[`src/features/field/domain/dailyVisitState.ts`](src/features/field/domain/dailyVisitState.ts) بحقول اختيارية (`visitReason`, `photoMeta`, `prepareForRafid`) داخل `MASAJID_DAILY_V2:` بتوافق عكسي 100% مع سجل الزيارات القائم وتصدير حزمة رافد، وإظهار شارة سبب الزيارة في سجل الزيارات وتجهيز رافد.
  - **الاختبارات والتحقق:** تحديث [`src/shared/components/UiCleanupAndLabels.test.tsx`](src/shared/components/UiCleanupAndLabels.test.tsx) وإضافة اختبارات الوحدة في [`src/features/field/domain/dailyVisitState.test.ts`](src/features/field/domain/dailyVisitState.test.ts)، والتحقق عبر `typecheck` و`typecheck:server` و`lint` و`test` و`build` و`build:offline` واختبار Playwright حقيقي على مقاسي الجوال (`390×844`) والكمبيوتر (`1280×800`).

## إصلاح فشل ترحيل `022` على Railway (`must be owner of table approval_steps` — `42501`) — 31 ديسمبر 2026

- **السبب الجذري وتوحيد ملكية الجداول والدوال (`server/data/migrate.ts`, `scripts/db/railway-bootstrap.mjs`, `scripts/db/migrate.mjs`):**
  - أغفل الترحيل المطبّق سابقًا [`db/migrations/021_approvals_engine.sql`](db/migrations/021_approvals_engine.sql) سطر `SET LOCAL ROLE masajid_owner;`، مما أدى إلى إنشاء جداول الاعتمادات الثلاثة (`app.approval_requests`, `app.approval_steps`, `app.approval_templates`) و10 دوال في `internal.*` بملكية مستخدم الاتصال (`postgres`) بدل `masajid_owner`، وفشل الترحيل `022` فور انتقاله إلى `SET LOCAL ROLE masajid_owner;`.
  - إضافة دالتي `assertMigrationRole` (لرفض تشغيل الترحيلات بدور التشغيل المقيّد `masajid_runtime`/`masajid_app` والتأكد من استخدام دور مالك/إداري مخوّل) و`normalizeSchemaOwnership` (لتوحيد ملكية جميع المخططات والجداول والعروض والمتواليات والدوال في `app` و`internal` إلى `masajid_owner` مع سحب `PUBLIC EXECUTE` من دوال `internal` المعاد تملكها) وتشغيلهما قبل وبعد `migrate()` في [`scripts/db/railway-bootstrap.mjs`](scripts/db/railway-bootstrap.mjs) و[`scripts/db/migrate.mjs`](scripts/db/migrate.mjs) دون المساس بأي ترحيل مطبّق سابقًا (`001`–`021`).
- **ضمان قابلية إعادة التشغيل الآمنة للترحيل `022` ([`db/migrations/022_approvals_official_stamp.sql`](db/migrations/022_approvals_official_stamp.sql)):**
  - إضافة كتلة توحيد ملكية آمنة (`DO $$ ... END $$;`) قبل `SET LOCAL ROLE masajid_owner;` لضمان نجاح الترحيل `022` حتى على قواعد البيانات الجديدة التي تطبق `001`–`022` دفعة واحدة عبر `migrate()` مباشرة.
  - تحويل جميع أوامر DDL في `022` إلى صيغ آمنة وقابلة لإعادة التشغيل (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS`, `DROP POLICY IF EXISTS`) دون التأثير على أي بيانات قائمة وبصفر صلاحيات `DELETE` على `masajid_runtime`.
- **الاختبارات والتحقق:** تحديث [`tests/server/migrate.test.ts`](tests/server/migrate.test.ts) و[`tests/server/railwayUnit.test.ts`](tests/server/railwayUnit.test.ts) مع التحقق الفعلي على PostgreSQL 17 لسيناريو ترقية Railway (`001`–`021` ← `022`) وسيناريو قاعدة البيانات الجديدة.

## التحسينات النهائية لقسم الاعتمادات وختم الجمعية الرسمي (`022`) — 31 ديسمبر 2026

- **الرئيسية وتجربة «طلب اعتماد جديد» (الجوال + الكمبيوتر):**
  - إرجاع قسم وقائمة «المشاريع النشطة» (الفلاتر، البحث، البطاقات/الجدول) إلى الواجهة الرئيسية في [`src/features/projects/pages/ProjectsPage.tsx`](src/features/projects/pages/ProjectsPage.tsx) مع الإبقاء على بطاقة الإجراء السريع «قسم الاعتمادات» (مع عدّاد المعلّق) للدخول المباشر إلى `/projects/approvals`.
  - تحويل شاشة «+ طلب اعتماد جديد» في [`src/features/approvals/pages/ApprovalEditorPage.tsx`](src/features/approvals/pages/ApprovalEditorPage.tsx) على الجوال (`< 768px`) إلى معالج من 3 خطوات داخل نافذة سفلية (`Bottom Sheet`: `١. الملف` ← `٢. الموقّعون` ← `٣. المواقع`)، مع إصلاح القص الأفقي على الكمبيوتر (`>= 768px`) وظهور زر «+ إضافة موقّع» كاملًا داخل حدود البطاقة والشاشة.
- **إلغاء الـ QR نهائيًا، ختم التوقيع الحِبري الشفاف بلا إطار، ومقبض تغيير الحجم وإصلاح التاريخ:**
  - إزالة رسم باركود التحقق (QR) بالكامل من [`server/services/approvals/pdfStamper.ts`](server/services/approvals/pdfStamper.ts) ومن نصوص الواجهة (مع إبقاء عمود `verification_code` في قاعدة البيانات دون المساس بالترحيل `021`).
  - تحويل ختم التوقيع إلى حبر شفاف نقي 100% بلا إطار ولا خلفية بيضاء مع قصّ تلقائي للفراغات الشفافة (`autoTrimTransparentImage`) والافتراضي «توقيع فقط» (`showStampMeta = false`) مع خيار اختياري «إظهار الاسم والتاريخ أسفل التوقيع» وعزل BiDi للتاريخ والوقت السعودي (`<span dir="ltr" style="unicode-bidi: isolate;">`).
  - إضافة مقبض تغيير حجم مربع التوقيع (`onResizeBox`) باللمس والماوس في [`src/features/approvals/components/DocumentSignatureCanvas.tsx`](src/features/approvals/components/DocumentSignatureCanvas.tsx).
- **ختم الجمعية الرسمي الحصري للمدير التنفيذي ([`db/migrations/022_approvals_official_stamp.sql`](db/migrations/022_approvals_official_stamp.sql)):**
  - إضافة `app.users.can_apply_official_stamp` وجدول `app.organization_stamps` (ضمن نطاق النواة `001`–`399`) وأعمدة `show_stamp_meta` و`apply_official_stamp` على `app.approval_steps` ودوال `internal.session_user_v5` و`internal.can_apply_official_stamp()` و`app.admin_*_v3/v2`.
  - إظهار خيار «إرفاق ختم الجمعية الرسمي مع التوقيع» في [`src/features/approvals/pages/ApprovalDetailPage.tsx`](src/features/approvals/pages/ApprovalDetailPage.tsx) لحساب المدير التنفيذي فقط، ورفض أي محاولة لتفعيله من غيره بـ `403 Forbidden` في [`server/services/approvals/approvalsService.ts`](server/services/approvals/approvalsService.ts) وفي مشغّل قاعدة البيانات، مع إتاحة رفع/تحديث صورة الختم الرسمي الشفاف PNG في [`src/app/ProfilePage.tsx`](src/app/ProfilePage.tsx) للمدير التنفيذي أو مدير النظام وإدارة التعيين من [`src/features/admin/pages/AdminPage.tsx`](src/features/admin/pages/AdminPage.tsx).

## قسم الاعتمادات والتوقيع المباشر على الوثائق الأصلية (الخطوات 1–3) — 31 ديسمبر 2026

- **الخطوة 1 — قاعدة البيانات، المحرك الموحّد في الخادم، وخدمة ختم PDF والـ QR ([`db/migrations/021_approvals_engine.sql`](db/migrations/021_approvals_engine.sql)):**
  - إنشاء جداول النواة الموحّدة `app.approval_requests` و`app.approval_steps` و`app.approval_templates` (ضمن النطاق `001`–`399`) لخدمة الأقسام الثلاثة (`projects` / `inventory` / `management`) عبر `module_key`، مع سياسات PostgreSQL RLS صارمة وtriggers لـ `internal.audit_change()` وقفل دائم بعد `locked_at` ومنع `DELETE` النهائي على `masajid_runtime`.
  - بناء [`server/services/approvals/pdfStamper.ts`](server/services/approvals/pdfStamper.ts) بالحل الهجين (`pdf-lib` + `qrcode` + Chromium المحلي بخط `IBM Plex Sans Arabic`) للختم المباشر فوق PDF الأصلي والصور المحوّلة لـ PDF مع مراعاة دوران الصفحات (`0°/90°/180°/270°`)، ودعم إضافة صفحة توقيعات مستقلة عبر `copyPages`، وختم باركود التحقق QR عند القفل النهائي.
  - بناء [`server/services/approvals/approvalsService.ts`](server/services/approvals/approvalsService.ts) وربط مسارات `/api/approvals/*` في [`server/http/api.ts`](server/http/api.ts) مع الفرض المزدوج للصلاحيات عبر [`server/domain/authorization.ts`](server/domain/authorization.ts) (حجب `contractor`/`consultant` ومنع `viewer` من الإنشاء، وتمكين التوقيع التسلسلي الذرّي عبر الأقسام، ودورة الإعادة للتعديل وإبطال التوقيعات وإعادة الإرسال، وإدارة القوالب، والتحقق بالـ QR)، وتغطيتها باختبارات الخادم في [`tests/server/approvals.test.ts`](tests/server/approvals.test.ts).
- **الخطوة 2 — واجهات Soft Bento PWA والتوقيع الشفاف وعرض PDF محليًا:**
  - تحديث [`src/features/signatures/components/SignaturePadModal.tsx`](src/features/signatures/components/SignaturePadModal.tsx) لتصدير PNG شفاف تمامًا، وإضافة بطاقة «توقيعي المحفوظ» مباشرة في [`src/app/ProfilePage.tsx`](src/app/ProfilePage.tsx).
  - إضافة بطاقة «بانتظار اعتمادي» الموحّدة في [`src/app/AssociationPortalPage.tsx`](src/app/AssociationPortalPage.tsx)، واستبدال بطاقة وقائمة «المشاريع النشطة» في رئيسية المشاريع ([`src/features/projects/pages/ProjectsPage.tsx`](src/features/projects/pages/ProjectsPage.tsx)) بـ «قسم الاعتمادات» مع إبقاء بطاقة الترحيب الكريمية ودليل `/projects` كما هما.
  - إنشاء واجهات [`src/features/approvals/`](src/features/approvals/pages/ApprovalsListPage.tsx) (`ApprovalsListPage`, `ApprovalEditorPage`, `ApprovalDetailPage`, `ApprovalsListWidget`, `DocumentSignatureCanvas`) مع تحزيم `pdfjs-dist` worker محليًا عبر Vite دون أي CDN خارجي، ودعم السحب باللمس (`touch-action: none`)، وزر «تذكير عبر واتساب» أعلى صفحة التفاصيل، وبيانات المعاينة المستقلة لـ `Masajid-Preview.html`، واختبارات الواجهة في [`src/features/approvals/ApprovalsUi.test.tsx`](src/features/approvals/ApprovalsUi.test.tsx).
- **الخطوة 3 — التوثيق والحوكمة والتحقق النهائي:**
  - تحديث [`AGENTS.md`](AGENTS.md) و[`docs/specs/02-نموذج-البيانات.md`](docs/specs/02-%D9%86%D9%85%D9%88%D8%B0%D8%AC-%D8%A7%D9%84%D8%A8%D9%8A%D8%A7%D9%86%D8%A7%D8%AA.md) و[`docs/specs/03-الصلاحيات.md`](docs/specs/03-%D8%A7%D9%84%D8%B5%D9%84%D8%A7%D8%AD%D9%8A%D8%A7%D8%AA.md) و[`docs/specs/05-سجل-القرارات.md`](docs/specs/05-%D8%B3%D8%AC%D9%84-%D8%A7%D9%84%D9%82%D8%B1%D8%A7%D8%B1%D8%A7%D8%AA.md) مع الإبقاء التام على نطاقات الترحيلات (`001`–`399`، `400`–`499`، `500`–`599`).

## الدفعة الثالثة: الصلاحيات الموحّدة، ملكية وقفل الاستمارات، صلاحية رافد، والأوسمة الفردية — 30 ديسمبر 2026

- **الخطوة 1 — بوابة الأقسام الموحّدة، نوع الحساب، والأوسمة الفردية (`db/migrations/019_unified_permissions_and_preferences.sql`):**
  - إنشاء جدول `app.user_module_permissions` بمستويات (`hidden` / `viewer` / `supervisor` / `dept_manager`) للأقسام الثلاثة (`projects` / `inventory` / `management`)، وإضافة `account_type` (`internal` / `contractor` / `consultant`) إلى `app.users`، و`default_landing_module` و`custom_labels` (`jsonb`) إلى `app.user_preferences` مع تعبئة مبدئية آمنة (Backfill) لجميع الحسابات القائمة ودالة الجلسة `internal.session_user_v4`.
  - إضافة دالة التحقق المركزية القابلة لإعادة الاستخدام في [`server/domain/authorization.ts`](server/domain/authorization.ts) (`hasModuleAccess` / `requireModuleAccess` / `isExternalAccount`) مع عزل تام لحسابات `contractor`/`consultant` عن الأقسام الداخلية الثلاثة، وإضافة `PATCH /api/admin/users/:id/access` في [`server/services/admin.ts`](server/services/admin.ts) و[`server/http/api.ts`](server/http/api.ts).
  - تحديث [`src/app/AssociationPortalPage.tsx`](src/app/AssociationPortalPage.tsx) و[`src/app/AppShell.tsx`](src/app/AppShell.tsx) و[`src/app/ConnectedApp.tsx`](src/app/ConnectedApp.tsx) لإخفاء الأقسام المخفية والتوجيه المباشر وإخفاء سهم التبديل العلوي لمن يملك قسمًا واحدًا فقط، وتطوير [`src/features/admin/pages/AdminPage.tsx`](src/features/admin/pages/AdminPage.tsx) لإدارة مستويات الأقسام ونوع الحساب ومفتاح مدير النظام والقسم الافتراضي.
  - نقل تخزين الأوسمة اليومية الفردية إلى `app.user_preferences.custom_labels` في [`server/services/signatures.ts`](server/services/signatures.ts) مع ترحيل احتياطي لمرة واحدة من ملف JSON القديم، وعزل `localStorage` بمعرّف المستخدم في [`src/shared/lib/customLabels.ts`](src/shared/lib/customLabels.ts).
- **الخطوة 2 — الاستلام التلقائي للاستمارات، القفل بعد الاعتماد، ضوابط سلة المحذوفات، وصلاحية رافد (`db/migrations/020_form_ownership_locking_and_trash_guards.sql`):**
  - إضافة أعمدة الملكية (`owner_user_id`, `owner_name`, `claimed_at`)، والقفل والاعتماد (`is_locked`, `approved_by`, `approved_by_name`, `approved_at`)، وحالة النقل لرافد (`rafid_transferred_*`) إلى `app.engineering_form_submissions`.
  - تنفيذ الاستلام التلقائي الذرّي (`WHERE owner_user_id IS NULL`) مع `409 Conflict` (`FORM_OWNED_BY_OTHER`) عند التزامن، والقفل التلقائي عند الاعتماد (`409 FORM_LOCKED`)، ومسارات `unlock` / `release` / `transfer` / `rafid` في [`server/services/forms.ts`](server/services/forms.ts) ومسار `visits/:vid/rafid` الضيّق في [`server/services/field.ts`](server/services/field.ts) و[`server/http/api.ts`](server/http/api.ts).
  - تشديد سلة المحذوفات في PostgreSQL و[`server/services/trash.ts`](server/services/trash.ts) والواجهة (`Sidebar`, `ProfilePage`, `ConnectedApp`, `TrashPage`) لمنع `viewer` تمامًا (`VIEWER_FORBIDDEN`) ومنع حذف الاستمارات المقفولة وحصر الاستعادة والحذف النهائي بمدير القسم أو مدير النظام.
  - تحديث [`src/features/forms/pages/FormsCatalogPage.tsx`](src/features/forms/pages/FormsCatalogPage.tsx) و[`src/features/forms/pages/FormSubmissionPage.tsx`](src/features/forms/pages/FormSubmissionPage.tsx) و[`src/features/forms/components/FormOfficialPdfView.tsx`](src/features/forms/components/FormOfficialPdfView.tsx) و[`server/services/reports/templates.ts`](server/services/reports/templates.ts) و[`src/features/field/pages/DailyFollowUpPage.tsx`](src/features/field/pages/DailyFollowUpPage.tsx) لإظهار المستلِم وحالة الاعتماد والقفل وفلتر «المعتمدة فقط» وزر «تم النقل إلى رافد» لمستوى `viewer`.
- **الخطوة 3 — التوثيق والاختبارات:**
  - إضافة [`tests/server/unifiedPermissions.test.ts`](tests/server/unifiedPermissions.test.ts) و[`tests/server/formOwnershipAndTrash.test.ts`](tests/server/formOwnershipAndTrash.test.ts) و[`src/shared/lib/moduleAccess.test.ts`](src/shared/lib/moduleAccess.test.ts).
  - تحديث [`AGENTS.md`](AGENTS.md) و[`docs/specs/02-نموذج-البيانات.md`](docs/specs/02-%D9%86%D9%85%D9%88%D8%B0%D8%AC-%D8%A7%D9%84%D8%A8%D9%8A%D8%A7%D9%86%D8%A7%D8%AA.md) و[`docs/specs/03-الصلاحيات.md`](docs/specs/03-%D8%A7%D9%84%D8%B5%D9%84%D8%A7%D8%AD%D9%8A%D8%A7%D8%AA.md) و[`docs/specs/05-سجل-القرارات.md`](docs/specs/05-%D8%B3%D8%AC%D9%84-%D8%A7%D9%84%D9%82%D8%B1%D8%A7%D8%B1%D8%A7%D8%AA.md) وتوحيد نطاقات الترحيلات (`001`–`399`، `400`–`499`، `500`–`599`).

## إصلاح عطل 500 عند رفع صور الزيارات على Railway وتحسين تسجيل الأخطاء وتنبيه الفشل — 24 ديسمبر 2026

- **إصلاح السبب الجذري لخطأ 500 في الإنتاج (`server/assets/association-logo.png`, `server/services/reports/pdfRenderer.ts`, `server/services/watermark.ts`):**
  - نسخ شعار الجمعية `association-logo.png` داخل `server/assets/` (لأن `Dockerfile` لا ينسخ مجلد `src/` إلى حاوية التشغيل الإنتاجية)، وتحديث `pdfRenderer.ts` لقراءته من `server/assets/` مع احتياطي لـ `src/assets/`، وتوفير `getEmbeddedFontBoldB64()` المستقل للعلامة المائية.
  - نقل تحميل خط العلامة المائية داخل كتلة `try/catch` في `applyFieldPhotoWatermark` مع تسجيل تحذير آمن والعودة السلسة للصورة الأصلية عند أي تعذّر، بدل إسقاط طلب رفع الصورة بخطأ 500.
- **حماية مسار التخزين وتسجيل تفاصيل أخطاء 500 الآمنة (`server/http/api.ts`):**
  - تحديث المسار الافتراضي للتخزين في `createApi` ليقرأ `UPLOADS_DIR || STORAGE_DIR` قبل السقوط إلى `.local-data/attachments` (مع تأكيد تمرير `config.storageDir` صراحةً من `productionServer.ts`).
  - تحديث معالج الأخطاء في `api.ts` ليطبع تفاصيل الخطأ الآمنة (`method`, `path`, `name`, `code`, و`message` بعد تنقيح أي بيانات حساسة محتملة) عند حدوث 500 بدل طباعة `error.name` فقط.
- **منع الإغلاق الصامت للزيارة عند فشل رفع الصور (`src/features/field/pages/DailyFollowUpPage.tsx`):**
  - الاحتفاظ بالصور التي فشل رفعها وعدم مسح المسودة أو إغلاق الزيارة، مع عرض تنبيه خطأ واضح للمستخدم (`role="alert"`) في أعلى النموذج وبجوار زر الحفظ يوضح عدد الصور التي تعذّر رفعها وسبب الفشل لإعادة المحاولة بأمان.

## جاهزية النشر على Railway، الجلسة طويلة الأمد (90 يومًا)، وتطبيق الجوال (PWA) — 23 ديسمبر 2026

- **جاهزية Docker وRailway والـ Volume وقابلية النقل (`Dockerfile`, `docker/entrypoint.sh`, `railway.toml`, `docker-compose.yml`, `server/config/productionConfig.ts`, `server/config/pgPool.ts`, `server/http/productionServer.ts`):**
  - إضافة `COPY public ./public` في مرحلة البناء داخل `Dockerfile` لضمان دخول `favicon.svg` وملفات وأيقونات PWA في `dist/`.
  - استبدال `postgresql-client` الافتراضي بحزمة `postgresql-client-17` من مستودع PGDG الرسمي لتوافق `pg_dump` مع PostgreSQL 17.
  - دعم `UPLOADS_DIR || STORAGE_DIR` في `productionConfig.ts`، ومعالجة صلاحيات Railway Volume (`root:root`) عبر `docker/entrypoint.sh` الذي يضبط ملكية مجلدات البيانات لـ `masajid` (UID 1001) ثم يخفض الصلاحيات بـ `setpriv` قبل تشغيل Node.
  - توحيد `scripts/db/migrate.mjs` (`MIGRATION_DATABASE_URL || DATABASE_OWNER_URL`)، وإضافة سكربت التهيئة السحابية الآمن والقابل لإعادة التشغيل `scripts/db/railway-bootstrap.mjs` (ترحيلات بقفل استشاري + إنشاء/مزامنة دور `masajid_app` المقيّد + إنشاء أول `system_admin` لمرة واحدة دون طباعة كلمات السر).
  - رفع مهلة الطلبات `requestTimeout` إلى `120000` مللي ثانية (120 ثانية) ودعم `DATABASE_SSL` وإعدادات `pg.Pool` وتمرير `TRUST_PROXY` و`ALLOWED_ORIGINS` في `docker-compose.yml`.
- **الجلسة طويلة الأمد (90 يومًا) والتجديد الصامت (`db/migrations/016_persistent_sessions.sql`, `server/auth/sessions.ts`, `server/http/api.ts`):**
  - إنشاء الترحيل الإضافي `016_persistent_sessions.sql` (دون لمس `001`–`015`) بدالتي `internal.open_session_v2` و`internal.session_user_v3` لمدة افتراضية `90` يومًا (`SESSION_TTL_DAYS`) مع تجديد تلقائي صامت (`Sliding Session Expiration`) بعد مرور 24 ساعة من آخر تمديد.
  - تحويل الكوكي إلى `SameSite=Lax` مع إبقاء `HttpOnly` و`Secure` في الإنتاج وحماية `Origin`/`Referer` الصارمة على طلبات الكتابة.
- **تطبيق الويب القابل للتثبيت على الجوال (PWA — `public/manifest.webmanifest`, `public/icons/*`, `public/sw.js`, `index.html`, `src/main.tsx`):**
  - إنشاء `manifest.webmanifest` بالعربية (`lang: "ar"`, `dir: "rtl"`, `display: "standalone"`) وتوليد أيقونات PNG (`192×192`, `512×512`, `512×512 maskable`, `180×180 apple-touch-icon`) من `public/favicon.svg`.
  - دعم MIME لـ `.webmanifest` (`application/manifest+json`) في `productionServer.ts`، وإضافة `public/sw.js` خفيف وآمن يمنع تخزين `/api/*` أو صفحات HTML المصادَق عليها، وتسجيله فقط في بيئة HTTP(S) المتصلة.
- **إصلاح تكميلي إضافي لدالة `app.list_trash()` (`db/migrations/017_fix_list_trash_form_title.sql`, `tests/server/trash.test.ts`):**
  - إنشاء الترحيل الإضافي `017_fix_list_trash_form_title.sql` (دون لمس `001`–`016`) لإعادة تعريف `app.list_trash()` بربط `LEFT JOIN app.engineering_form_templates t ON t.id = s.template_id` بدلًا من العمود غير الموجود `s.template_title` (`42703`)، وتصحيح اسمي العمودين `role` و`operation` في `tests/server/trash.test.ts`.
- **النطاقات الرقمية المعزولة التلقائية للترحيلات (`server/data/migrate.ts`, `tests/server/migrate.test.ts`, `AGENTS.md`, `02-نموذج-البيانات.md`, `05-سجل-القرارات.md`):**
  - تحديث `server/data/migrate.ts` لمطابقة `^\d{3}_[a-z0-9_]+\.sql$` وتطبيق أي ترحيل غير موجود في `public.schema_migrations` دون رفض التداخل الرقمي بين نطاقات الأقسام (مثل تطبيق `018_...` بعد `701_...`)، مع إبقاء التحقق الصارم ببصمة `SHA-256` لمنع تعديل أي ترحيل سابق.
  - اعتماد النطاقات التلقائية دون تنسيق بشري: `001`–`399` للنواة وقسم المشاريع، `400`–`699` لقسم المخزون (`401_inv_...`)، `700`–`999` لقسم الإدارة (`701_mgmt_...`).
- **التوثيق والاختبارات:** تحديث `.env.example` وإضافة [`railwayPwaSession.test.ts`](src/shared/lib/pwa.test.ts) و[`persistentSessions.test.ts`](tests/server/persistentSessions.test.ts) و[`migrate.test.ts`](tests/server/migrate.test.ts).

## نظام الحذف الناعم الموحّد (`Soft Delete`) وسلة المحذوفات (`/trash`) — 23 ديسمبر 2026

- **مكوّن نافذة التأكيد الموحّدة بمستويين (`src/shared/components/ConfirmDeleteModal.tsx`, `src/app/styles/trash.css`):**
  - **المستوى الأول (`requireCheckbox = true` — المواضع 1 إلى 7):** عرض اسم العنصر وسياقه داخل صندوق مميز + رسالة طمأنة بنقله إلى سلة المحذوفات + مربع اختيار إلزامي «أؤكد رغبتي في حذف «[الاسم]»» مع تعطيل زر «تأكيد الحذف» حتى التفعيل.
  - **المستوى الثاني (`requireCheckbox = false` — المواضع 8 إلى 11):** عرض اسم/مقتطف العنصر ومصغّرة الصورة عند حذف الصور مع تفعيل زر «تأكيد الحذف» مباشرة لسرعة العمل الميداني.
- **تفعيل الحذف الناعم في جميع المواضع الـ 11 داخل قسم المشاريع:**
  - بمربع الصح: (1) المشروع كاملًا (`ProjectsPage`, `EditProject`)، (2) ملف المسجد (`CreateProject` مع حظر حذف المسجد المرتبط بمشاريع نشطة)، (3) زيارة المتابعة اليومية (`DailyFollowUpPage`)، (4) ملفات خزنة المستندات والعقود (`DocumentsVaultPage`)، (5) الاستمارات الهندسية المعبّأة (`FormSubmissionPage` مع حماية قوالب الاستمارات الـ 41 الأصلية من الحذف تمامًا)، (6) سجل الأخطاء وعيوب المقاول (`ProjectIssuesPage`)، (7) دروس بنك الدروس المستفادة (`LessonsBankPage`).
  - بدون مربع الصح: (8) صور المتابعة اليومية والمرفقات (`DailyFollowUpPage`, `PhotoAttachments`)، (9) الملاحظات الميدانية (`ObservationItemCard`)، (10) بنود المقاسات والكميات (`QuantitiesPage`)، (11) ملاحظات الكشكول ومرفقاتها (`NotebookPage`).
- **سلة المحذوفات (`/trash` — `src/features/trash/pages/TrashPage.tsx`):**
  - متاحة لجميع المستخدمين المسجّلين والنشطين عبر رابط مباشر في القائمة الجانبية واختصار في «إدارة النظام» (`/admin` بعد توحيد تسميتها) وبوابة المشاريع، وتدعم الفلترة حسب النوع والبحث النصي والاستعادة الفورية مع **تنبيه الاستعادة الهرمية** عند كون المشروع/الزيارة/الملاحظة الأب محذوفًا (مع خيار «استعادتهما معًا»)، دون أي حذف فيزيائي لملفات `STORAGE_DIR`.
- **قاعدة البيانات والترحيل الإضافي (`db/migrations/015_soft_delete_and_trash.sql`, `shared/trash.ts`, `server/services/trash.ts`, `server/http/api.ts`):**
  - إنشاء الترحيل الإضافي `015_soft_delete_and_trash.sql` (دون لمس `001`–`014` ودون منح أي صلاحية `DELETE` لدور `masajid_runtime`) مع دوال `app.soft_delete_entity` و`app.restore_entity` و`app.list_trash` وتوثيق عمليات `SOFT_DELETE` و`RESTORE` في `app.audit_events` وحماية مسارات `/api/trash*` بالمصادقة (`401`).
- **الاختبارات والمعاينة المستقلة:** إضافة [`SoftDeleteAndTrash.test.tsx`](src/shared/components/SoftDeleteAndTrash.test.tsx) و[`trash.test.ts`](tests/server/trash.test.ts)، وتحديث `Masajid-Preview.html` لدعم الحذف الناعم وسلة المحذوفات محليًا.

## الكاميرا المتتابعة المدمجة (`BurstCameraModal`) للتصوير الميداني السريع — 23 ديسمبر 2026

- **بناء مكوّن `BurstCameraModal` بملء الشاشة (`src/shared/components/BurstCameraModal.tsx`, `src/app/styles/burstCamera.css`):**
  - تشغيل العدسة الخلفية مباشرة (`getUserMedia` مع `facingMode: { ideal: 'environment' }`) وتوافق iOS Safari وAndroid Chrome (`autoPlay`, `playsInline`, `muted`) مع منع تمرير الصفحة الخلفية.
  - التقاط متتابع بضغطة واحدة دون شاشة تأكيد بعد كل لقطة، بومضة بصرية خفيفة وعدّاد واهتزاز اختياري، ورسم الإطار بأبعاد الفيديو الحقيقية (`videoWidth × videoHeight`).
  - شارة علوية للقسم النشط (مثل القسم المختار في المتابعة اليومية أو «⚠️ عيوب المقاول (داخلي)»)، وشريط مصغّرات سفلي بحذف فوري (`×`) وتحرير الذاكرة (`URL.revokeObjectURL`)، وزر فلاش مشروط بدعم الجهاز (`track.getCapabilities().torch`)، وتأكيد لطيف عند الإغلاق مع وجود صور غير معتمدة.
  - إغلاق مضمون لمسارات الكاميرا (`track.stop()`) عند الاعتماد أو الإلغاء أو إلغاء التركيب أو مغادرة التبويب (`visibilitychange` / `pagehide`)، وخطة بديلة آمنة (`Fallback`) إلى التقاط الملفات القياسي عند عدم توفر `mediaDevices` أو رفض الإذن أو عدم وجود HTTPS.
- **الربط بجميع أزرار التصوير في قسم المشاريع دون أي ترحيل قاعدة بيانات:**
  - ربط `BurstCameraModal` في: المتابعة اليومية (`DailyFollowUpPage`)، الاستمارات الهندسية الـ 41 (`FormSubmissionPage`)، الكشكول (`NotebookPage` — للنموذج الجديد وبطاقات الملاحظات)، الأخطاء والعيوب (`ProjectIssuesPage`)، خزنة المستندات (`DocumentsVaultPage`)، ومكوّني المرفقات الميدانية (`PhotoAttachments`, `PendingPhotoPicker`)، مع الإبقاء على أزرار «🖼️ الاستوديو» وإخفاء جميع عناصر `<input type="file">`.
- **الاختبارات والتحقق:** إضافة [`BurstCameraModal.test.tsx`](src/shared/components/BurstCameraModal.test.tsx) والتحقق من ترويسة `Permissions-Policy: camera=(self)` في الخادم وإعادة توليد `Masajid-Preview.html`.

## تنظيف عناصر رفع الملفات، إصلاح الشاشة البيضاء وتحديث إنشاء المشروع، وإدارة التسميات الموحدة — 23 ديسمبر 2026

- **إخفاء عناصر رفع الملفات الخام للمتصفح نهائيًا (`global.css`, `DailyFollowUpPage.tsx`, `FormSubmissionPage.tsx`, `NotebookPage.tsx`, `DocumentsVaultPage.tsx`, `ProjectIssuesPage.tsx`, `PhotoAttachments.tsx`, `PendingPhotoPicker.tsx`, `AccountSettingsPage.tsx`, `DefectsPage.tsx`):**
  - إضافة فئتي `.hidden` و`.sr-only` في `global.css` وتثبيت إخفاء جميع حقول `<input type="file">` المرتبطة بالأزرار المخصّصة عبر `className="hidden"` و`style={{ display: 'none' }}` و`aria-hidden="true"` و`tabIndex={-1}`، مع تحويل حقل صورة «بعد الإصلاح» في شاشة العيوب إلى زر عربي مخصّص.
- **إصلاح الشاشة البيضاء عند التراجع من «إنشاء مشروع جديد» وتحديث الشاشة (`RemoteData.tsx`, `CreateProject.tsx`, `server/services/projects.ts`):**
  - معالجة السبب الجذري في `RemoteData.tsx` بربط الحالة المخزّنة بمسار الطلب (`path`) وعرض حالة التحميل فور تغيّر المسار، ما منع تمرير بيانات `FileChoice[]` القديمة إلى `ProjectsPage` عند الرجوع من `/projects/new` إلى `/` (سواء عبر زر التراجع أو زر الرجوع في المتصفح/الجوال).
  - إعادة تصميم شاشة «إنشاء مشروع جديد» بواجهة خفيفة `Mobile-First / RTL` تقتصر على: (1) اختيار المسجد بالتبديل بين «مسجد مسجّل حاليًا» مع بحث وقائمة أو «+ مسجد جديد» (اسم المسجد + الحي، يُحفظ ذريًا في `app.mosque_files` دون أي ترحيل SQL جديد)، (2) اسم المشروع وشريط «نوع المشروع» مع «✏️ إدارة التسميات»، (3) طبيعة المشروع (مستقل/مشترك مع اختيار المشاركين)، وزرّي «تراجع» و«إلغاء / تراجع» في أعلى وأسفل الشاشة.
- **إدارة التسميات الموحدة (`shared/labels.ts`, `customLabels.ts`, `LabelManagerModal.tsx`, `server/services/signatures.ts`, `server/services/workspace.ts`):**
  - توفير نافذة «✏️ إدارة التسميات» (تعديل/حذف مع حماية آخر تسمية/إضافة مع منع التكرار/إعادة الافتراضي) في 3 مواضع: شريط «نوع المشروع» في إنشاء المشروع، شريط الأقسام بالوسم اللاصق في المتابعة اليومية (مع حماية «⚠️ عيوب المقاول (داخلي)»)، وتصنيفات «بنك الدروس المستفادة» (مع حماية تبويب «الكل» واستخدام التصنيفات المحدّثة عند تسجيل درس جديد وحماية البيانات التاريخية).
  - حفظ التسميات المخصّصة عبر `/api/me/preferences` ومخزن الخادم الدائم ومزامنتها مع `localStorage` لوضع المعاينة غير المتصل، دون إنشاء أي ترحيل قاعدة بيانات جديد.
- **الاختبارات والمعاينة المستقلة:** إضافة اختبارات `UiCleanupAndLabels.test.tsx` وتحديث اختبارات `connected.spec.ts` وإعادة توليد `Masajid-Preview.html`.

## تحديث التوثيق والحوكمة للرؤية الموحدة (منصة الجمعية) — 22 ديسمبر 2026

- **تحديث ملفات الحوكمة والتخطيط المرجعية في الجذر (`AGENTS.md`, `01`–`05`, `README.md`, `CHANGELOG.md`, `.env.example`):**
  - اعتماد التحوّل الاستراتيجي الرسمي إلى **منصة جمعية عمارة بيوت الله الموحدة** ذات الأقسام الثلاثة المعزولة معماريًا: المشاريع (الأولوية الأولى في الاستقرار)، المخزون (`inv_` — بتجاهل الفرع القديم `feature/inventory`)، والإدارة (`mgmt_` — للعمل الموازي عبر Codex/GitHub).
  - تثبيت قواعد العزل المعماري الصارمة في `AGENTS.md`: حجز `admin` للنواة التقنية فقط، و`inv_` للمخزون، و`mgmt_` للإدارة، وحظر تعديل الترحيلات المطبّقة (`001`–`014`) وإلزام التنسيق المسبق قبل حجز أي رقم ترحيل جديد (`015_` فما فوق)، وتحديد بروتوكول الوكلاء الخماسي الإلزامي وحظر `commit`/`push`/`merge` دون موافقة مشغّل الجلسة البشري.
  - تحديث `05-سجل-القرارات.md` مع حفظ كامل التاريخ وإضافة القرارات المعتمدة `16`–`25`: البوابة والهبوط الافتراضي، تثبيت إلغاء شاشة التكاليف نهائيًا لصالح مسار «حساب الدفعات»، الاستلام والتسليم الإلكتروني عبر QR، تحديث قرار 10 ليعكس فتح بنك الدروس المستفادة مباشرة لفريق المشاريع، PWA والجلسة الممتدة (90 يومًا بتجديد صامت و`SameSite=Lax`)، الكاميرا المتتابعة (`BurstCameraModal`)، الاستضافة الدائمة على Railway + Volume وقابلية النقل، والنسخ الاحتياطي اليومي التزايدي على Windows (`Masajid-Backup/00..03`).
  - إضافة تنبيه مرجعي في أعلى `docs/USER-AND-OPS-GUIDE.md` و`docs/FIELD-FOLLOWUP-AND-ARCHIVE.md` يوجّه إلى ملفات الجذر باعتبارها المرجع المعتمد الأحدث.

## التحديثات المدمجة في `main` (دعم Reverse Proxy، الكشكول وخزنة المستندات وبنك الدروس، وترقيات الاستمارات والمتابعة اليومية) — 15–22 ديسمبر 2026

- **دعم Reverse Proxy والأصول المسموحة (`2c6dbcd` — `originPolicy.ts` و`productionConfig.ts` و`api.ts`):** إضافة دعم `TRUST_PROXY` و`ALLOWED_ORIGINS` للعمل الآمن خلف Railway أو Cloudflare Tunnel أو Nginx/Caddy مع معالجة `X-Forwarded-Proto` و`X-Forwarded-Host` و`X-Forwarded-For`.
- **إعادة تصميم رئيسية المشروع وإضافة الكشكول وخزنة المستندات والأخطاء وبنك الدروس (`dab875a` — الترحيل `014_notebook_vault_lessons.sql`):**
  - اعتماد واجهة رئيسية مشروع خفيفة للجوال بعد إزالة خريطة المناطق وإلغاء شاشة التكاليف من الواجهة (مع إعادة توجيه `/costs` إلى رئيسية المشروع وإبقاء جدول `cost_items` تاريخيًا).
  - بناء «الكشكول العام» وكشكول المشروع مع مرفقات الصور والمستندات، و«خزنة ملفات وعقود المشروع» (`DocumentsVaultPage`)، و«الأخطاء والدروس المستفادة» (`ProjectIssuesPage`)، و«بنك الدروس المستفادة» المفتوح (`LessonsBankPage`)، وإعادة توليد `Masajid-Preview.html`.
- **حزمة جودة وإعادة تصميم المتابعة اليومية ومحطة رافد (`28e863c`, `f3e0639`):** تطوير المتابعة اليومية بالوسوم الثابتة ومحطة رافد المكتبية وتصحيح أخطاء الاستمارات والمتابعة اليومية وتوسيع حزمة الاختبارات.
- **اعتماد نصوص وأوزان الاستمارات الـ 41 (`V17`) والدفعات وتصدير PDF الرسمي (`96af374`, `1ceb217`):** تضمين نصوص وأوزان الاستمارات الـ 41 الأصلية والمحرر التفاعلي وتصدير PDF A4 الرسمي وتتبع الدفعات وضغط الصور وسجل رافد.
- **إعادة بناء بوابة المشاريع والشريط العلوي الداكن وبطاقة المسجد السريعة (`04f005b`, `98ea400`):** اعتماد الشريط العلوي الداكن بالقوائم المنسدلة للمشاريع (المتابعة اليومية والاستمارات 41)، والقائمة الجانبية `RTL`، وبطاقة المسجد السريعة.

## الجولة الثانية لتطوير تجربة الاستخدام والوضوح (Sidebar Architecture & Clarity Overhaul) — 14 ديسمبر 2026

- **قائمة جانبية يمنى قابلة للطي ومبدّل مشاريع سريع (`Sidebar.tsx` و`AppShell.tsx` و`ConnectedApp.tsx` و`ContentTopBar.tsx`):** استبدال الشريط العلوي المنسدل (`TopNav.tsx`) بقائمة جانبية يمنى ثابتة (`RTL`) قابلة للطي إلى أيقونات على الكمبيوتر وتتحول تلقائيًا إلى قائمة منزلقة (`Drawer`) بشريط علوي مدمج صف واحد على الجوال (`360px`)، مع فصل واضح بين مستوى الجمعية ومستوى المشروع (ومبدّل مشاريع سريع دون العودة للرئيسية)، ومجموعات المشروع الأربع («العمل الميداني»، «الحسابات والكميات»، «المخرجات»، وقسم «السجلات والأرشيف» المطوي افتراضيًا)، وبطاقة المستخدم في الأسفل، وشريط محتوى علوي نظيف يحتوي على `Breadcrumbs`.
- **لوحة متابعة حية في «رئيسية المشروع» (`ProjectDashboard.tsx` و`FieldShortcuts.tsx`):** شريط مراحل أفقي مبني على حالة المشروع الفعلية، و4 بطاقات مؤشرات حقيقية مدمجة (آخر زيارة ميدانية، العيوب والملاحظات المفتوحة، الاستمارات المعبّأة والمكتملة، وحالة المشروع) بصفر أرقام وهمية، وزر رئيسي أخضر واحد بارز («+ متابعة يومية») وإجراءات ثانوية محايدة.
- **ترويض الاستمارات الهندسية الـ 41 (`FormsCatalogPage.tsx` و`FormSubmissionPage.tsx`):** تبويبات مراحل إنشائية مع عدّادات وبحث عربي فوري، وشريط علوي «الأكثر استخدامًا في هذا المشروع»، وشارات حالة واضحة لكل بطاقة استمارة («لم تُعبّأ»، «مسودة»، «مكتملة» مع العدد الفعلي)، وتوزيع الحقول بعمودين منظمين على الكمبيوتر (`>= 1024px`) وعمود واحد بأزرار لمس `>= 44px` على الجوال.
- **قواعد الوضوح الستة واللوحات الجانبية المنزلقة (`SaveStatusBadge.tsx` و`UnsavedChangesProvider.tsx` و`ReadOnlyBanner.tsx` و`SlideOverDrawer.tsx`):**
  - حصر الزر الأخضر الزمردي الممتلئ (`#0A564A`) في الإجراء الأهم بكل شاشة وتوحيد لغة ألوان الحالات الدلالية في كامل النظام.
  - افتراضي «جدول مضغوط» على الكمبيوتر (`>= 1024px`) و«بطاقات» على الجوال (`< 1024px`) في قائمة المشاريع مع عدّادات حية داخل فلاتر المشاريع والعيوب والتكاليف والاستمارات.
  - مؤشر حفظ حي (`تعديلات غير محفوظة` / `جارٍ الحفظ…` / `تم الحفظ — HH:MM`) وحماية ضد فقدان التعديلات (`beforeunload` ونافذة تأكيد عربية للتنقل الداخلي) في المتابعة اليومية والاستمارات الـ 41 والملاحظات.
  - حالات فارغة موجّهة بزر بدء مباشر (مخفي تلقائيًا في القراءة فقط)، وشريط هادئ واضح لوضع القراءة فقط (`وضع القراءة فقط — بإشراف ...`) مع إخفاء أزرار الكتابة.
  - تحويل نماذج الإضافة والتعديل في شاشات الجداول (`QuantitiesPage.tsx` و`CostsPage.tsx` و`AdminPage.tsx`) إلى لوحات جانبية منزلقة (`SlideOverDrawer`) دون تعديل أي ترحيل قاعدة بيانات (`001`–`013`).
- **التحقق الشامل:** إضافة اختبارات وحدة (`Round2Clarity.test.tsx`) وتحديث جميع اختبارات Playwright للجوال والكمبيوتر وإعادة توليد `Masajid-Preview.html` — نجاح `npm run check` (`51/51` اختبار وحدة + `0` أخطاء/تحذيرات)، و`npm run test:server` (`48/48`)، و`npm run test:e2e` (`8/8` + `28/28`)، و`npm run test:offline` (`6/6`).

## تحسين وتطوير شامل لتجربة الاستخدام والواجهة (Full UX/UI Overhaul) — 14 ديسمبر 2026

- **إعادة هندسة التنقل والشريط العلوي (`TopNav.tsx` و`AppShell.tsx` و`Breadcrumbs.tsx`):** شريط علوي ثابت باللغة العربية (`RTL`) يعتمد على قوائم منسدلة واضحة («المشاريع ▾»، «الأدوات الهندسية ▾» مع وصول سريع لأدوات المشروع المفتوح، «الإدارة ▾» لمدير النظام، وقائمة الحساب) مع دعم لوحة المفاتيح (`Escape` والأسهم) والإغلاق عند النقر خارج القائمة وقائمة جوال مدمجة، وإضافة شريط مسار (`Breadcrumbs`) في جميع الصفحات الداخلية.
- **تنظيف شاشة المشروع والتبديل بين طرق العرض (`FieldShortcuts.tsx` و`ProjectsPage.tsx`):** تقسيم شاشة المشروع إلى مستويين واضحين: «أدوات العمل الميداني» (مع إبراز «المتابعة اليومية» في المقدمة بجانب الاستمارات والكميات والتكاليف والحاسبة والتقارير) وقسم ثانوي مطوي افتراضيًا لـ «السجلات والأرشيف» (سجل الزيارات، الملاحظات والصور، العيوب المفتوحة، الأرشفة والمزامنة)، وإزالة شريط «أقسام قادمة»، وإضافة مبدّل عرض «بطاقات | جدول مضغوط» في قائمة المشاريع.
- **إعادة بناء المتابعة اليومية وإلغاء شرط الحفظ قبل التصوير (`DailyFollowUpPage.tsx` و`FormSubmissionPage.tsx` و`ObservationsPage.tsx` و`PendingPhotoPicker.tsx`):** بطاقة ملخص رباعية، عدّادات حروف (`0 / 500` و`0 / 1000`)، صف ثنائي متجاور لموقع العمل وحالة الأعمال، شريط إجراءات سفلي موحّد، وإتاحة التقاط/اختيار الصور فورًا مع معاينة مصغّرة وإمكانية الإزالة قبل الحفظ ورفعها تلقائيًا بمؤشر تقدم عند الحفظ في المتابعة اليومية والاستمارات الهندسية الـ 41 والملاحظات.
- **خط `IBM Plex Sans Arabic` المحلي وتحسين الكمبيوتر والجوال (`src/assets/fonts/` و`global.css` و`ux-overhaul.css`):** تفعيل الخط المحلي بالكامل للواجهة دون إنترنت، وتحسين شبكات الكمبيوتر (صفين متوازنين في التقارير وإعدادات الحساب) وإصلاح تجاوز عرض حقول السياق القابلة للتكرار على شاشات الجوال `360px` وإضافة زر إظهار/إخفاء كلمة المرور في شاشة الدخول ورسائل تأكيد الحفظ في المقاسات والتكاليف.
- **تطوير لوحة المدير والتهيئة الافتراضية (`AdminPage.tsx` و`013_admin_role_and_project_assignment.sql` و`scripts/local/accounts.mjs`):** تقسيم لوحة المدير إلى 4 تبويبات واضحة («إدارة المستخدمين»، «ربط المشرفين بالمشاريع»، «حالة النظام والنسخ الاحتياطي»، «سجل التدقيق»)، وإضافة تغيير صلاحية المستخدم وربط المشرفين بالمشاريع عبر ترحيل إضافي `013_` بصفر صلاحيات `DELETE` على `masajid_runtime`، ومنح الحساب الافتراضي `admin` صلاحية `system_admin` تلقائيًا مع `supervisor`.
- **روابط الصور القابلة للنقر في تقارير PDF (`server/services/reports/templates.ts` و`pdfRenderer.ts`):** إضافة روابط داخلية قابلة للنقر (`عرض الصورة 1`, `عرض الصورة 2`…) في جداول تقارير الاستمارات الهندسية والزيارات وعيوب المقاول تقفز مباشرة لبطاقة الصورة المرقّمة المقابلة داخل ملف الـ PDF دون الحاجة لأي اتصال بالإنترنت.
- **إعادة توليد `Masajid-Preview.html` وتحديث جميع الاختبارات:** نجاح `npm run check` (47/47 اختبار وحدة + 0 أخطاء/تحذيرات)، و`npm run test:server` (48/48 اختبار PostgreSQL 17 عبر الترحيلات `001`–`013`)، و`npm run test:e2e` (8/8 مستقل + 28/28 متصل على الكمبيوتر والجوال)، و`npm run test:offline` (6/6).

## المرحلة التاسعة والأخيرة — الأمان، النسخ الاحتياطي والاستعادة، والتشغيل النهائي — 12 ديسمبر 2026

- إضافة الترحيل `012_admin_password_and_security.sql` لدعم تسجيل الدخول متعدد الأدوار (`login_credential_v2`/`session_user_v2`)، وتقييد محاولات الدخول الفاشلة، وتغيير كلمة المرور الذاتي مع إبطال الجلسات الأخرى، ودوال لوحة المدير وسجل التدقيق المحمية بـ `internal.has_role('system_admin')` دون منح أي صلاحية `DELETE` لدور التشغيل `masajid_runtime` ودون تعديل الترحيلات `001`–`011`.
- تعزيز أمان الخادم: دعم `POST /api/auth/login` و`POST /api/login` بحدود محاولات الدخول (`429` + `Retry-After`)، وترويسات الأمان HTTP القياسية (`CSP`، `X-Frame-Options: DENY`، `X-Content-Type-Options: nosniff`، `Referrer-Policy`، `Permissions-Policy`، و`HSTS` خلف HTTPS)، ونقطة فحص الصحة `GET /api/health`، والتحقق الصارم من إعدادات الإنتاج (`server/config/productionConfig.ts`) وخادم الإنتاج الموحّد (`npm run start:prod`).
- ترقية صفحة «إعداداتي» (`/account`) بإضافة زر «رسم التوقيع بالإصبع وحفظه» بجانب رفع الصورة الجاهزة، وقسم «تغيير كلمة المرور»؛ وبناء لوحة المدير المحمية (`/admin`) لعرض حالة النظام والنسخ الاحتياطي وإدارة حسابات المستخدمين وسجل التدقيق للقراءة فقط.
- بناء منظومة النسخ الاحتياطي والاستعادة المختبرة ببصمات `SHA-256` (`scripts/local/backup.mjs` و`scripts/local/restore.mjs` عبر `npm run backup` و`npm run restore`) مع سياسة الاحتفاظ (`--keep 14`) والتأكيد الصريح (`--confirm`) ورفض الحزم التالفة.
- إضافة حزمة التشغيل النهائي: `.env.example`، وسكربتي Windows (`scripts/windows/start-masajid.ps1` و`backup-masajid.ps1`)، و`Dockerfile` متعدد المراحل بمستخدم غير جذري و`docker-compose.yml` و`.dockerignore`، ودليل التشغيل والاستخدام الشامل (`docs/USER-AND-OPS-GUIDE.md`) وتقرير المرحلة (`docs/PHASE-9-REPORT.md`) وإعادة توليد `Masajid-Preview.html`.

## المرحلة الثامنة — المزامنة والأرشفة المنظمة مع الكمبيوتر + التحسينات الميدانية وتجربة الاستخدام — 12 ديسمبر 2026

- إضافة الترحيل `011_defects_signatures_sync.sql` لدعم دور الصورة (`photo_role`: قبل/بعد/عام)، وجداول `defect_resolutions` و`user_signatures` و`form_signatures` و`user_preferences` مع سياسات PostgreSQL RLS والتدقيق ومنع الحذف النهائي (`DELETE`) دون تعديل الترحيلات `001`–`010`.
- بناء منظومة الأرشفة والمزامنة بدون تبعيات خارجية جديدة: نقطة `GET /api/projects/:projectId/archive.zip` بمولّد ZIP عربي UTF-8 وهيكلة المجلدات الستة (`00-ملخص-المشروع` حتى `05-الصور-والمرفقات`)، وأداة المزامنة المحلية التزايدية `scripts/local/sync-pc.mjs` (`npm run sync:pc`) عبر `/api/sync/manifest` مع حفظ الحالة المحلية `.masajid-sync-state.json` وعزل المشاريع، وصفحة «الأرشفة والمزامنة» (`/projects/:projectId/archive`).
- ترقية الخط العربي في تقارير PDF والعلامة المائية إلى خط **`IBM Plex Sans Arabic`** المحلي المفتوح المصدر (`Regular` و`Bold`) بدل `DejaVuSans`.
- تنفيذ التحسينات الميدانية السبع المعتمدة: التوقيت التلقائي على الصور الميدانية مع خيار إيقافه من صفحة «إعداداتي» (`/account`)، ومحرر التأشير السريع الاختياري على الصور (دائرة/سهم/خط حر)، وشاشة «العيوب المفتوحة» (`/projects/:projectId/defects`) مع مقارنة «قبل / بعد» وتقرير العيوب للمقاول (PDF خالٍ من البيانات المالية)، وزر «نسخ للواتساب» في الزيارات والعيوب، وزر «تحديد الكل: مطابق» مع «تراجع» في الاستمارات الهندسية الـ 41 فقط (مع الإبقاء على بساطة المتابعة اليومية)، ونظام التوقيع الشخصي المحفوظ والتوقيع بالإصبع وتضمين التوقيعات تلقائيًا في ملفات PDF الرسمية.
- تنفيذ جولة الفحص والتدقيق الذاتي (فحص بصري للـ PDF والصور المختومة، فحص Python لأرشيف ZIP، اختبار المزامنة التزايدية، وعزل RLS)، وإضافة اختبارات الوحدة والخادم وPlaywright، وإعادة توليد `Masajid-Preview.html`، وتوثيق التقرير في `docs/PHASE-8-REPORT.md`.

## المرحلة السابعة — التقارير الرسمية (PDF وExcel) وهوية جمعية عمارة بيوت الله — 12 ديسمبر 2026

- اعتماد شعار **جمعية عمارة بيوت الله** كأصل محلي (`src/assets/association-logo.png`) وتطبيق لوحة الألوان الرسمية (الأخضر الزمردي الداكن `#0A564A` والأخضر الفيروزي `#0FA48C` والخلفيات عالية التباين والزخرفة الهندسية الإسلامية الهادئة) على شريط التطبيق وشاشة الدخول والتقارير الرسمية دون أي اتصالات خارجية.
- بناء محرك التقارير المعياري بدون تبعيات خارجية جديدة في `server/services/reports/` (`xlsxBuilder.ts` لملفات Excel `.xlsx` بـ RTL، و`pdfRenderer.ts` لملفات A4 PDF بخط عربي محلي مضمّن `DejaVuSans` وعزل تام للشبكة، و`templates.ts` للقوالب الأربعة، و`reportsService.ts` المحمي بـ PostgreSQL RLS).
- تفعيل اختصار «التقارير» (`/projects/:projectId/reports`) وإضافة أزرار التنزيل المباشر (`تنزيل PDF` و`تنزيل Excel`) داخل الاستمارة المعبّأة وصفحة التقارير لإصدار: تقرير الاستمارة الهندسية الفردية (بالسياقات والصور المرتبطة بكل بند وخانة التوقيع)، وتقرير المتابعة اليومية والزيارات (مع التصفية بالتاريخ أو الزيارة)، وتقرير حصر الكميات والمقاسات والتكاليف والمقارنة المالية (مع الحفاظ على `لم يُحدد` دون تحويلها إلى صفر ومنع التكرار في المشاريع المشتركة)، والتقرير الشامل للمشروع.
- إضافة تطبيع الأرقام العربية-الهندية (`٠-٩`) والفاصلة العربية (`٫`) في الحقول الرقمية للاستمارات الهندسية داخل `server/services/forms.ts`، وإغلاق محرك PDF بسلاسة عند إيقاف الخادم في `scripts/local/web.mjs`.
- تنفيذ جولة فحص وتدقيق ذاتي شاملة (أمان RLS، فحص بصري مباشر للـ PDF، فحص Python لسلامة XML/ZIP في `.xlsx`، والحالات الحدية)، وإضافة اختبارات الخادم وPlaywright، وإعادة توليد `Masajid-Preview.html`، وتوثيق التقرير في `docs/PHASE-7-REPORT.md`.

## المرحلة السادسة — محرك الاستمارات الهندسية الـ 41 والتخصيص — 12 ديسمبر 2026

- إضافة الترحيل `010_engineering_forms_engine.sql` لإنشاء جداول قوالب الاستمارات الهندسية وإصداراتها غير القابلة للتعديل وتخصيصات المشاريع والاستمارات المعبّأة مع زرع الكتالوج الكامل للـ 41 استمارة (`F01`–`F41`)، وتوسيع `app.attachments` لدعم صور البنود وسياقاتها (`form_field`) وصور الاستمارة العامة (`form_submission`) بعزل تام وسياسات RLS دون تعديل الترحيلات `001`–`009`.
- بناء كتالوج الاستمارات الـ 41 الموحد في `shared/engineeringFormsCatalog.ts` ومحرك المجال النقي في `src/features/forms/domain/formsEngine.ts` (تطبيع البحث العربي، تكرار الأقسام حسب السياق، التخصيص وإخفاء الأقسام دون حذف البيانات التاريخية، والتحقق من القيم مع التمييز بين غير مفحوص ومنفذ ويحتاج معالجة وغير منطبق).
- بناء خدمة الخادم `server/services/forms.ts` وتوسيع `server/services/field.ts` و`server/http/api.ts` بنقاط إدارة الاستمارات والإصدارات والتخصيص والصور لكل بند وسياق مع الحفاظ على `StorageAdapter` وحماية الصلاحيات في الخادم وPostgreSQL (RLS).
- تفعيل اختصار «الاستمارات الهندسية» في صفحة المشروع، وبناء فهرس الـ 41 استمارة (`FormsCatalogPage`) وشاشة التعبئة والتكرار بالسياق والتصوير لكل بند (`FormSubmissionPage`) ولوحة تخصيص المشروع (`FormCustomizationPanel`) مع حفظ المسودات محليًا وإظهار البيانات المخفية دون حذفها.
- إضافة اختبارات الوحدة والخادم وPostgreSQL 17 وRLS وPlaywright للجوال والكمبيوتر، وإعادة توليد `Masajid-Preview.html`، وتوثيق تقرير المرحلة في `docs/PHASE-6-REPORT.md`.

## المرحلة الخامسة — المقاسات والكميات والحاسبة الهندسية والتكاليف — 12 ديسمبر 2026

- إضافة الترحيل `009_measurements_quantities_costs.sql` لدعم المقاسات المستقلة أو المرتبطة بملاحظة، وطرح فتحات الأبواب والنوافذ للمساحات (`deduction`)، والتسعير بسعر الوحدة أو المبلغ المباشر (`direct_amount`)، وحالة التحقق والأرشفة الناعمة ومفاتيح منع التكرار (`client_request_id`)، وتحديث العروض المشتقة (`measurement_results` و`resolved_quantities` و`cost_item_amounts` و`project_cost_totals`) وسياسات RLS دون تعديل الترحيلات `001`–`008`.
- بناء محرك حسابات عشري نقي (`BigInt` بمقياس ثابت `10^6`) في `src/features/quantities/domain/` مع تطبيع الأرقام العربية-الهندية، وحسابات المساحة مع طرح الفتحات والحجم والطول والعدد، ومقارنة التقديري بالفعلي مع حفظ القيم المجهولة كـ `NULL` («لم يُحدد») دون معاملتها كصفر.
- بناء خدمة الخادم `server/services/quantities.ts` ونقاط HTTP المحمية للمقاسات وبنود الحصر والتكاليف (`/measurements` و`/quantities` و`/costs`) مع فرض الصلاحيات في الخادم وPostgreSQL (RLS)، والحفظ الذري من الحاسبة، وإرجاع `409 Conflict` عند تعارض المفاتيح الفريدة.
- تفعيل اختصارات «المقاسات والكميات» و«التكاليف» و«الحاسبة الهندسية» في صفحة المشروع، وإضافة مدخل «الحاسبة الهندسية» المستقلة (`/calculator`) في شريط الرأس مع إمكانية حفظ النتيجة مباشرة في أي مشروع مكلّف به، وبناء صفحتي `/projects/:projectId/quantities` و`/projects/:projectId/costs`.
- إضافة اختبارات وحدة وخادم وPostgreSQL وRLS وPlaywright للجوال والكمبيوتر، وإعادة توليد `Masajid-Preview.html`، وتوثيق تقرير المرحلة في `docs/PHASE-5-REPORT.md`.

## المرحلة الرابعة — المتابعة اليومية والزيارات والملاحظات والصور — 12 ديسمبر 2026

- إضافة الترحيل `008_field_followup_and_attachments.sql` لدعم حقول المتابعة اليومية (`follow_up_actions` و`notes`) ومفاتيح منع التكرار (`client_request_id`) والصور المرتبطة بكل بند (`scope_type='observation'`) والصور العامة للزيارة (`scope_type='visit'`) والأرشفة الناعمة للمرفقات (`archived_at`) وسياسات RLS وفهارس البحث والتصدير المستقبلية.
- بناء طبقة تخزين معزولة وقابلة للاستبدال (`StorageAdapter` و`LocalDiskStorageAdapter`) خارج PostgreSQL وخارج Git (`.local-data/attachments`)، مع التحقق من التوقيع الثنائي لملفات الصور (JPEG/PNG/WebP)، وسقف 10 ميجابايت، ومفاتيح تخزين مبهمة، ومعالجة الملفات اليتيمة عند الفشل.
- بناء خدمة الميدان `server/services/field.ts` ونقاط HTTP المحمية للزيارات والملاحظات والتصنيفات ورفع/عرض/استبدال/أرشفة الصور مع فرض الصلاحيات في الخادم وPostgreSQL (RLS).
- إضافة اختصارات المتابعة الميدانية في صفحة المشروع (بإبراز «المتابعة اليومية» ثم «سجل الزيارات» و«إضافة ملاحظة» و«الملاحظات والصور» مع توضيح الأقسام المستقبلية غير المتاحة)، وبناء صفحات المتابعة اليومية والزيارات والملاحظات والصور مع حفظ المسودات محليًا وعرض التوقيت بتوقيت السعودية (`Asia/Riyadh`) وإعادة محاولة رفع الصور دون فقدان النص.
- إضافة اختبارات شاملة للوحدة والخادم وPostgreSQL والمتصفح للجوال والكمبيوتر، وتوثيق خطوات المعاينة التفاعلية على Windows في `docs/DEVELOPMENT.md` وتقرير المرحلة في `docs/PHASE-4-REPORT.md`.

## تنظيف ما قبل المرحلة الرابعة — 12 ديسمبر 2026

- إضافة الترحيل `007_cleanup_transfer_signature.sql` لتوفير توقيع نظيف من 4 معاملات لدالة `app.transfer_project` وإلغاء صلاحية التوقيع القديم ذي الـ 5 معاملات، وإزالة `convertToShared` من `ProjectService.transfer()` مع اختبارات تتحقق من رفضه.
- إصلاح اعتراض `file://` في `tests/offline/preview.spec.ts` ليعمل اختبار `local-file` مع استمرار حظر الطلبات الخارجية.
- إضافة فحص مبكر لنسخة Node.js (`>=24.7.0 <25`) في سكربتات التشغيل والاختبار المحلية، ومعالجة آمنة لوعد `dummyHash` في `server/auth/sessions.ts`، واستخدام `NotFoundError` في `editObservation`، وتخصيص رسائل خطأ `400` في `server/http/api.ts` بحسب السياق.
- تحسينات واجهة وبحث: تنسيق زر «إعادة المحاولة» في `ConnectedApp` وزر «إلغاء» الثانوي في `EditProject`، إخفاء أيقونة الموقع عند خلو الحقل، تحديث النصوص التجريبية في الوضع المتصل، وإضافة تطبيع `ة/ه` و`ى/ي` في البحث العربي وإعادة توليد `Masajid-Preview.html`.
- مواءمة `AGENTS.md` و`README.md` و`docs/OFFLINE-PREVIEW.md` و`docs/PHASE-2-ARCHITECTURE.md` مع دمج المرحلة الثالثة في `main` وتحديثات 10 ديسمبر 2026.

## توسعة المتطلبات — 10 ديسمبر 2026

- تسجيل قرارات المستخدم لتوسيع الرؤية المستقبلية نحو بوابة موحدة للجمعية، واعتماد المتابعة اليومية واستمارات الفحص الهندسية الـ 41 وتصوير البنود المخصص والأرشفة والمزامنة إلى كمبيوتر المشرف في `05-سجل-القرارات.md` و[وثيقة المتابعة الهندسية والأرشفة](docs/archive/FIELD-FOLLOWUP-AND-ARCHIVE.md).

## المرحلة الثالثة — 26 نوفمبر 2026

- دخول المشرف بجلسة Cookie قابلة للإبطال، وتخزين محلي لكلمات المرور باستخدام Argon2id في الترحيل 006.
- ربط قائمة المشاريع وتفاصيلها بـHTTP وPostgreSQL، وإنشاء المستقل والمشترك وتعديل الاسم والحالة وفق تكليفات المرحلة الثانية.
- إضافة مشغّل محلي ببيانات محتفظ بها وقواعد اختبارات منفصلة، وفحوص HTTP ومتصفح على واجهتي الجوال والكمبيوتر. [التشغيل](docs/archive/DEVELOPMENT.md) و[الملفات وعقد الخدمة](docs/archive/PHASE-3.md).

## استكمال التصحيحات — 26 نوفمبر 2026

- إضافة ترحيل 005 للتكليف الإداري المستقل وأثره المدقق، وحمايته بصلاحيات وقواعد بيانات وخدمات؛ يبقى عند نقل المسؤولية حتى إلغائه.
- تحديث تقرير المرحلة الثانية ليعرض نتائج التصحيحات الحالية واختباراتها.


## تصحيحات المرحلة الثانية — 26 نوفمبر 2026

- إضافة ترحيل 004 يفصل إضافة المشرف المشارك عن نقل المسؤولية، وينهي تكليف المسؤول السابق عند النقل.
- حفظ لقطة ثابتة لاسم المنشئ في السجلات إلى جانب معرفه ووقت الإنشاء، مع ملء السجلات القديمة بالاسم المتاح عند الترحيل.

## المرحلة الثانية — 26 نوفمبر 2026

- إضافة ترحيلات PostgreSQL 17 وقيود العلاقات وسياسات الصفوف ودور تشغيل منفصل، مع سجلات تدقيق وعمليات نقل واعتماد ذرية.
- إضافة خدمات وعقود تحقق أساسية، واختبارات قاعدة بيانات محلية مؤقتة واختبارات صلاحيات ومشاريع مشتركة ونماذج.
- نقل المسؤولية يحافظ على تكليف المشرف السابق إلى أن يُزال صراحة وفق اختيار المستخدم، ويحافظ على منشئي السجلات وتواريخها.
- لم يُنفذ موفر هوية أو HTTP أو ربط React أو تخزين مرفقات أو نشر؛ تفاصيل الحدود في تقرير المرحلة الثانية.


## معاينة مستقلة دون اتصال — 17 نوفمبر 2026

- إضافة `Masajid-Preview.html` يضم CSS وJavaScript والبيانات التجريبية داخل ملف واحد قابل للفتح محليًا.
- إعادة استخدام التطبيق الحالي بمدخل HashRouter وإعداد بناء منفصل عبر vite-plugin-singlefile، مع بقاء مدخل وإعدادات الإنتاج دون تغيير.
- إضافة أوامر بناء وفحص المعاينة واختبارات تفاعلات دون شبكة أو خادم، وتعليمات تنزيل Windows.

## إصلاح معاينة المرحلة الأولى — 17 نوفمبر 2026

- تثبيت منفذي التطوير `5173` ومعاينة البناء `4173` والاستماع على `0.0.0.0` مع `strictPort`، بدل حصر الوصول في loopback.
- إضافة فحص HTML ووحدات JavaScript عبر واجهة شبكة، وإتاحة اختبارات المتصفح على خادم التطوير أيضًا.
- توضيح سبب بياض ملف HTML المنزّل عبر `file://` وطريقة فتح الخادم الفعلية في Codex Cloud.

## 0.1.0 — المرحلة البرمجية الأولى — 17 نوفمبر 2026

- تأسيس React + Vite + TypeScript مع فحص صارم وملف تثبيت الحزم.
- تنظيم وحدات المشروع: مجال مستقل، مصدر بيانات افتراضي، مكونات، صفحات، وتجميع تطبيق ومشتركات.
- واجهة عربية RTL متجاوبة: قائمة مشاريع وتبويبات وبحث وملخص وبطاقات وصفحة مشروع تجريبية وحالات فارغة وعدم العثور.
- ستة مشاريع افتراضية بمعرفات فريدة؛ المشروع المشترك سجل واحد بعدة مشرفين. أضيف مشروعان مختلفان للمسجد التجريبي نفسه.
- اختبارات مجال وواجهة ومتصفح للجوال والكمبيوتر، وأوامر للفحص والبناء.
- إضافة AGENTS وأدلة المعمارية والتشغيل وتقرير المرحلة، وحفظ README الأولي في الأرشيف وتصحيح مراجع ملفات التخطيط في README الحالي.
- لا تشمل هذه النسخة قاعدة بيانات أو مصادقة أو تحريرًا أو نشرًا أو PWA. المرحلة التالية معلقة على اعتماد المستخدم.
