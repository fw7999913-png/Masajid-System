# تقرير المرحلة التاسعة والأخيرة — الأمان، النسخ الاحتياطي والاستعادة، والتشغيل النهائي

**المشروع:** `Masajid-System`  
**الفرع:** `feat/phase-9-security-backup-production`  
**نقطة البداية:** `main` عند الالتزام `6e1cc63` (بعد دمج PR #8 — المرحلة الثامنة)  
**تاريخ الإنجاز:** 12 ديسمبر 2026  

---

## أولًا: الملخص التنفيذي (لغير التقنيين — كيف تشغّل النظام وتأخذ النسخ الاحتياطي؟)

بهذه المرحلة التاسعة والأخيرة يصبح نظام **«مساجد — جمعية عمارة بيوت الله»** مكتملًا وجاهزًا تمامًا للتشغيل الإنتاجي الآمن سواء على **جهاز Windows في المكتب** أو على **خادم الجمعية (Docker)**، مع منظومة حماية شاملة، ولوحة مدير لإدارة الحسابات وسجل التدقيق، ونسخ احتياطي يومي مختبر الاستعادة ببصمات `SHA-256`.

### ماذا صار جاهزًا الآن؟
1. **تشغيل سهل بضغطة أو أمر واحد (Windows أو Docker):**
   - انسخ ملف `.env.example` إلى `.env` وضع كلمات مرور قوية (12 حرفًا فأكثر).
   - **على Windows:** شغّل `scripts\windows\start-masajid.ps1` (أو الأمر `npm run start:prod`) بعد `npm run db:migrate`.
   - **على خادم الجمعية (Docker):** شغّل `docker compose up -d` ليبدأ التطبيق وقاعدة البيانات PostgreSQL 17 مع مجلدات تخزين دائمة وفحص صحة تلقائي.
2. **نسخ احتياطي كامل ومختبر الاستعادة:**
   - لأخذ نسخة احتياطية كاملة (قاعدة البيانات + جميع الصور والتوقيعات + ملف بصمات `SHA-256`):
     - شغّل `npm run backup` (أو `scripts\windows\backup-masajid.ps1` ويمكن جدولته يوميًا في مجدول مهام Windows أو `cron` على Linux).
     - يحتفظ النظام تلقائيًا بآخر **14 نسخة** ويحذف الأقدم.
   - لاستعادة نسخة احتياطية بأمان:
     - شغّل `npm run restore -- --from backups/masajid-backup-... --confirm`.
     - يفحص الأمر بصمات `SHA-256` لكل ملف قبل لمس أي بيانات، ويرفض الاستعادة فورًا إذا كانت الحزمة ناقصة أو تالفة أو بدون تأكيد `--confirm`.
3. **تحديث صفحة «إعداداتي» (`/account`) للمشرفين:**
   - أُضيف زر **«رسم التوقيع بالإصبع وحفظه»** بجانب خيار **«رفع صورة توقيع جاهزة»**، ليجتمع الخياران للمشرف في صفحة واحدة.
   - أُضيف قسم **«تغيير كلمة المرور»** الذي يتحقق من كلمة المرور القديمة وقوة الجديدة (10 أحرف فأكثر بحروف وأرقام) ويغلق تلقائيًا أي جلسات أخرى مفتوحة على أجهزة ثانية.
4. **لوحة المدير المحمية (`/admin`):**
   - تظهر للمدير فقط (`system_admin`) وممنوعة تمامًا (`403`) عن غير المديرين:
     - عرض حالة اتصال قاعدة البيانات وملخص الأعداد وآخر نسخة احتياطية وإرشادات جدولتها.
     - إنشاء حسابات جديدة (مشرف / موظف / مدير)، تفعيل/تعطيل الحسابات (مع إلغاء الجلسات فورًا)، وإعادة تعيين كلمات المرور.
     - عرض **سجل التدقيق (`audit_events`)** للقراءة فقط مع التصفية حسب المستخدم والعملية والتاريخ بتوقيت السعودية.
5. **دليل التشغيل والاستخدام العربي الشامل:**
   - أُعدّ دليل كامل في `docs/USER-AND-OPS-GUIDE.md` مقسّمًا إلى **دليل المشرف الميداني** و**دليل التشغيل والمدير**.

---

## ثانيًا: القسم التقني المختصر

### 1. قاعدة البيانات والترحيل الجديد (`012_admin_password_and_security.sql`)
- أُضيف الترحيل الجديد `db/migrations/012_admin_password_and_security.sql` مع **إبقاء الترحيلات `001` إلى `011` وملفات التخطيط `01` إلى `05` دون أي تعديل**:
  - `internal.login_credential_v2` و`internal.session_user_v2`: دعم تسجيل الدخول لجميع الأدوار النشطة (`system_admin`، `supervisor`، `employee`، `lesson_approver`) وإرجاع مصفوفة الأدوار مع الجلسة.
  - `internal.take_login_attempt_v2` و`internal.clear_login_limit`: تقييد محاولات الدخول الفاشلة لكل IP وحساب مع حساب مدة الانتظار وتصفير عدّاد الحساب عند الدخول الصحيح.
  - `internal.actor_password_hash` و`internal.change_own_password`: تغيير كلمة المرور الذاتي تحت قفل صفّي (`FOR UPDATE`) وإبطال الجلسات الأخرى وتدوين حدث `PASSWORD_CHANGE` في `app.audit_events` دون أي تجزئات سرية.
  - دوال الإدارة المحمية بـ `internal.has_role('system_admin')` داخل PostgreSQL: `app.admin_system_stats`، `app.admin_list_users`، `app.admin_create_user`، `app.admin_set_user_active` (تمنع المدير من تعطيل نفسه وتلغي الجلسات عند التعطيل)، `app.admin_reset_user_password` (تلغي الجلسات وتسجّل `PASSWORD_RESET`)، و`app.admin_list_audit_events`.
  - **صفر صلاحيات `DELETE` لدور التشغيل `masajid_runtime`** (مُتحقق منها آليًا عبر `information_schema.role_table_grants`).

### 2. تعزيز الأمان والخادم الإنتاجي
- **تقييد محاولات الدخول:** دعم مساري `POST /api/auth/login` و`POST /api/login` بحدود قابلة للضبط وإرجاع `429 Too Many Requests` مع ترويسة `Retry-After` ورسالة عربية واضحة.
- **ترويسات الأمان HTTP القياسية (`applySecurityHeaders`):** تطبيق `X-Content-Type-Options: nosniff` و`X-Frame-Options: DENY` و`Referrer-Policy: strict-origin-when-cross-origin` و`Cross-Origin-Resource-Policy: same-origin` و`Permissions-Policy` و`Content-Security-Policy` (تسمح بـ `'self'` و`data:` و`blob:` للصور والتوقيع دون فتح نطاقات خارجية) و`Strict-Transport-Security` عند `HTTPS` على جميع استجابات API والواجهة.
- **نقطة فحص الصحة:** `GET /api/health` تعيد `200` (`ok`) أو `503` (`degraded`) دون كشف أي أسرار أو تفاصيل داخلية.
- **فحص إعدادات الإنتاج الصارم (`server/config/productionConfig.ts`):** يرفض الإقلاع عند `NODE_ENV=production` إذا غاب `DATABASE_URL` أو كانت كلمة المرور قصيرة/افتراضية ضعيفة، أو إذا كان `APP_ORIGIN` غير محمي بـ HTTPS خارج loopback (ما لم يُفعّل `ALLOW_HTTP_LAN=true` لشبكة داخلية معزولة)، ويفعّل `COOKIE_SECURE=true` خلف HTTPS.
- **خادم الإنتاج الموحّد (`server/http/productionServer.ts` و`scripts/local/start-prod.mjs`):** يخدم واجهة `dist/` المبنية و`/api/*` من خادم Node واحد مع فحص `assertRuntimeRole` والحماية ضد تجاوز المسارات وإغلاق محرك PDF بسلاسة.

### 3. النسخ الاحتياطي والاستعادة والتغليف
- `scripts/local/backup.mjs` (`npm run backup`) و`scripts/local/restore.mjs` (`npm run restore`): يعملان عبر `pg_dump`/`psql` المثبّتين محليًا أو عبر Docker `postgres:17` تلقائيًا دون أي تبعيات npm إضافية، مع تهيئة الأدوار (`masajid_owner`/`masajid_runtime`) للاستعادة النظيفة حتى على قاعدة بيانات فارغة تمامًا، وبصمات `SHA-256` في `backup-manifest.json` وسياسة احتفاظ `--keep` (افتراضيًا 14).
- تغليف التشغيل: `.env.example`، `scripts/windows/start-masajid.ps1`، `scripts/windows/backup-masajid.ps1`، `Dockerfile` متعدد المراحل بمستخدم غير جذري `masajid` ويضم Chromium و`postgresql-client` وخطوط `IBM Plex Sans Arabic`، و`docker-compose.yml`، و`.dockerignore`.

---

## ثالثًا: نتائج جولة الفحص والتدقيق الأمني والتشغيلي الشامل

نُفّذت جولة تدقيق نهائية مستقلة قبل رفع الفرع وشملت فحص الكود والأمان والنسخ الاحتياطي واختبار الخادم الإنتاجي فعليًا:

| المحور | ما تم فحصه فعليًا | العيوب المكتشفة والمعالجة | النتيجة النهائية |
| :--- | :--- | :--- | :--- |
| **1. خلو المستودع من الأسرار** | فحص آلي (`rg`) لـ `src/` و`.env.example` و`docker-compose.yml` و`Dockerfile` و`Masajid-Preview.html` بحثًا عن كلمات مرور أو مفاتيح خاصة أو روابط اتصال حقيقية، وإضافة `backups/` إلى `.gitignore`. | لم يُعثر على أي سر أو كلمة مرور حقيقية؛ وجميع القيم في `.env.example` و`docker-compose.yml` متغيرات بيئة صريحة أو عناصر نائبة. | سليم 100%. |
| **2. عزل الصلاحيات (`RLS` + `API`)** | اختبار 48 اختبار خادم على PostgreSQL 17 تغطي المراحل 1 إلى 9، وفحص `information_schema.role_table_grants` لعدم وجود أي صلاحية `DELETE` لـ `masajid_runtime`، واختبار `401`/`403`/`200` على `/api/admin/*`. | **ملاحظتان أُصلحتا أثناء الاختبار:** (أ) توحيد قيمة ترويسة `Retry-After` لتُرجع نافذة الانتظار المحددة (`900`) باتساق مع اختبار المرحلة الثالثة. (ب) التحقق من خلو سجل التدقيق تمامًا من أي تجزئات `$argon2id$`. | سليم 100%. |
| **3. دورة النسخ الاحتياطي والاستعادة الفعلية** | إنشاء مشروع وزيارة وصورة PNG حقيقية ← تشغيل `backup.mjs` ← التحقق من `backup-manifest.json` وبصمات `SHA-256` ← اختبار رفض الاستعادة بدون `--confirm` ورفض حزمة تالفة (تعديل بايت واحد) ← استعادة كاملة إلى قاعدة بيانات PostgreSQL 17 جديدة ومجلد مرفقات فارغ ومطابقة البيانات وبصمة الصورة. | نجحت الاستعادة الكاملة إلى قاعدة بيانات جديدة فارغة وعادت البيانات والصورة ببصمة `SHA-256` مطابقة تمامًا، ورُفضت الحزمة التالفة قبل لمس الهدف. | سليم 100%. |
| **4. البناء الإنتاجي وDocker وتجربة الجوال** | التحقق من `docker compose config --quiet`، وتشغيل `startProductionServer` بوضع `NODE_ENV=production` فعليًا والتحقق من `/api/health` (`200`) وترويسات `DENY`/`nosniff` على `/`، واختبار Playwright على `360×800` و`1440×1000`. | **عيب جوال حقيقي اكتُشف وأُصلح:** كشف اختبار Playwright فيضًا أفقيًا على شاشة الجوال `360×800` داخل لوحة المدير `/admin` بسبب تمدّد حاوية جدول التدقيق وحقول التصفية داخل CSS Grid؛ أُصلح بـ `min-width: 0` و`minmax(min(...))` في `src/app/styles/phase9.css` وأُعيد الاختبار فاختفى الفيض تمامًا. كما أُعيد عنوان `<h1>` في صفحة «إعداداتي» ليحفظ توافق اختبار المرحلة الثامنة. | سليم 100% — صفر أخطاء، صفر فيض أفقي، وبناء إنتاج نظيف. |

---

## رابعًا: جدول نتائج الاختبارات الفعلية (Node `24.22.1` + PostgreSQL 17 + Chromium)

| الأمر / الفحص | النتيجة | التفاصيل الفعلية |
| :--- | :---: | :--- |
| `npm run build:offline` | **نجح** | إعادة توليد `Masajid-Preview.html` بحجم `453.50 kB` (`453,500 bytes`) محليًا. |
| `npm run lint` | **نجح** | `eslint . --max-warnings 0` — صفر أخطاء وصفر تحذيرات. |
| `npm run test` | **نجح** | **47 / 47 اختبارًا** (7 ملفات وحدة وواجهة React Testing Library). |
| `npm run typecheck:server` و`npm run build` | **نجح** | صفر أخطاء نوعية وبناء إنتاج Vite نظيف (`dist/`). |
| `npm run test:server` | **نجح** | **48 / 48 اختبارًا** (9 ملفات على PostgreSQL 17 فعلي: الترحيلات `001`–`012`، تقييد المحاولات `429`، الترويسات و`/api/health`، تغيير كلمة المرور، صلاحيات `/api/admin/*`، واختبار النسخ الاحتياطي والاستعادة الكاملة). |
| `CHROMIUM_PATH=/usr/bin/google-chrome npm run test:e2e` | **نجح** | **36 / 36 اختبارًا** (8 اختبارات للوضع المستقل + 28 اختبارًا للنظام المتصل على Desktop `1440×1000` وMobile `360×800` تشمل رسم التوقيع بالإصبع وتغيير كلمة المرور في `/account` ولوحة المدير `/admin` وحجبها عن المشرف العادي دون فيض أفقي). |
| `CHROMIUM_PATH=/usr/bin/google-chrome npm run test:offline` | **نجح** | **6 / 6 اختبارات** (`local-file` و`offline-document` مع حظر أي طلب شبكة خارجي). |
| فحص `docker compose config` وخادم الإنتاج | **نجح** | صحة `docker-compose.yml` + إقلاع فعلي لـ `startProductionServer` بوضع `NODE_ENV=production` واستجابة `/api/health` (`200`) والصفحة الرئيسية (`200` بترويسات الأمان). |

*لم يُتخطَّ أو يُعطّل أي اختبار؛ وشُغّلت جميع الفحوصات فعليًا بعد آخر تعديل.*

---

## خامسًا: قائمة الملفات الجديدة والمعدّلة

### الملفات الجديدة
- `db/migrations/012_admin_password_and_security.sql` — ترحيل المرحلة التاسعة (تغيير كلمة المرور الذاتي، تقييد المحاولات، ودوال الإدارة وسجل التدقيق المحمية بـ `system_admin` دون أي `DELETE` لـ `masajid_runtime`).
- `shared/admin.ts` — عقود بيانات الصحة وحالة النظام والنسخ الاحتياطي والمستخدمين وسجل التدقيق.
- `server/config/productionConfig.ts` — فحص إعدادات الإنتاج الصارم عند الإقلاع.
- `server/services/admin.ts` — خدمة الصحة وحالة النظام والنسخ الاحتياطي وإدارة المستخدمين وسجل التدقيق.
- `server/http/productionServer.ts` و`scripts/local/start-prod.mjs` — خادم الإنتاج الموحّد (`npm run start:prod`).
- `src/features/admin/pages/AdminPage.tsx` و`src/app/styles/phase9.css` — واجهة لوحة المدير وتنسيقات المرحلة التاسعة.
- `scripts/local/backup.mjs` و`scripts/local/restore.mjs` — أداتا النسخ الاحتياطي والاستعادة المتحقّق منها ببصمات `SHA-256`.
- `.env.example`، `scripts/windows/start-masajid.ps1`، `scripts/windows/backup-masajid.ps1`، `Dockerfile`، `docker-compose.yml`، `.dockerignore`.
- `tests/server/phase9.test.ts` و`tests/e2e/phase9.spec.ts` — اختبارات الخادم والنسخ الاحتياطي والمتصفح للمرحلة التاسعة.
- `docs/USER-AND-OPS-GUIDE.md` — دليل التشغيل والاستخدام العربي الشامل (المشرف + التشغيل والمدير).
- `docs/PHASE-9-REPORT.md` — هذا التقرير.

### الملفات المعدّلة
- `shared/projects.ts`، `server/auth/password.ts`، `server/auth/sessions.ts`، `server/http/api.ts`.
- `src/features/signatures/components/SignaturePadModal.tsx`، `src/features/signatures/pages/AccountSettingsPage.tsx`، `src/app/ConnectedApp.tsx`، `src/app/styles/global.css`.
- `scripts/local/accounts.mjs`، `scripts/local/web.mjs`، `scripts/local/browser-tests.mjs`، `package.json` (إضافة سكربتات `start:prod` و`backup` و`restore` فقط دون أي تبعيات جديدة)، `.gitignore` (إضافة `backups/`)، `Masajid-Preview.html` (مولّد آليًا)، `CHANGELOG.md`، `README.md`، `AGENTS.md`.

---

## سادسًا: حالة التسليم والمراجعة

- **الفرع على GitHub:** `feat/phase-9-security-backup-production`
- **طلب الدمج (Pull Request):** مجهّز للمراجعة أمام `main` دون دمج تلقائي بانتظار مراجعتك واعتمادك النهائي.
