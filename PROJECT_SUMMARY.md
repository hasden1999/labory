<div dir="rtl" style="text-align: right; direction: rtl;">

# الملخص الشامل لمشروع Labryo LIMS (البنية والتفاصيل التقنية)

**الإصدار الحالي:** `2.2.0` | **اسم المستودع:** `lab-manager-monorepo`  
**الطبيعة:** نظام متكامل لإدارة المختبرات الطبية والسريرية (`LIMS`) يعمل كتطبيق سطح مكتب على نظام `Windows` (بمعماريتي `64-bit` و`32-bit`) مع دعم التشغيل والاقتران عبر الشبكة المحلية (`LAN`).

---

## 1. نظرة عامة وأهداف النظام

يهدف نظام **Labryo LIMS** إلى أتمتة دورة العمل الكاملة داخل المختبر الطبي، بدءاً من استقبال المريض وتسجيل العينات وطباعة الباركود، مروراً بإجراء الفحوصات واستيراد القراءات آلياً من أجهزة التحليل المخبرية وتطبيق الحسابات السريرية وقواعد ضبط الجودة، وصولاً إلى إصدار التقارير الطبية الموثقة برمز تحقق `QR` وإرسالها عبر واتساب، مع إدارة الصندوق والديون والمصروفات والمخزون وحصص الأطباء المحيلين.

---

## 2. البنية المعمارية العامة (Monorepo Architecture)

يعتمد المشروع على بنية **Monorepo** مُدارة عبر `npm workspaces` وتضم طبقتين رئيسيتين: التطبيقات (`apps/*`) والحزم المشتركة (`packages/*`).

```mermaid
flowchart TD
    D["apps/desktop (Electron 30 / 22 + خدمات سطح المكتب)"] --> W["apps/web (Next.js 14.2.1 Standalone: الشاشات + API)"]
    S["apps/server (Fastify 4.26.2: خادم API مستقل + TCP الأجهزة)"] --> DB[("SQLite WAL - lab.db")]
    W --> DB
    W --> JS[("StoreJournal: lab_store.journal.ndjson + lab_store.json")]
    W --> F["packages/forms (@lab-manager/forms)"]
    W --> DS["packages/design (@lab-manager/design)"]
    W --> DM["packages/domain (@lab-manager/domain)"]
    W --> DA["packages/data (@lab-manager/data)"]
    W --> RP["packages/reports (@lab-manager/reports)"]
    W --> MS["packages/messaging (@lab-manager/messaging)"]
    W --> CR["packages/core (@lab-manager/core)"]
    S --> CR
    S --> DM
```

### أ. التطبيقات (`apps/`)

| المسار | الدور والتقنيات المستخدمة |
|---|---|
| `apps/web` | واجهة الويب والخادم الداخلي المبني بـ `Next.js 14.2.1` (`App Router` ووضع `output: 'standalone'`) و`React 18.2.0` و`lucide-react`. يضم صفحات المستخدمين ومسارات `/api/*` وطبقة المزامنة والتخزين والطباعة. |
| `apps/desktop` | غلاف سطح المكتب عبر `Electron`: يدعم نسختين: نسخة `x64` الحديثة (`Electron 30.0.1` عبر `package.json`) ونسخة `ia32` الشاملة لـ `Windows 7-11` (`Electron 22.3.27` عبر `electron-builder-legacy.json` مع `Node.js v18.20.7` المرقّع). يدير إقلاع خادم `Next.js` على المنفذ `8080` (مع منافذ احتياطية `FALLBACK_PORTS`)، وجسر الأجهزة (`deviceBridgeService.js`)، والتحديث التلقائي (`updateService.js`)، وجسر الأمان (`preload.js`). |
| `apps/server` | خادم خلفي مستقل مبني بـ `Fastify 4.26.2` مع `@fastify/jwt` و`@fastify/cors`، يتضمن مصادقة مبنية على جلسات `Session` في قاعدة البيانات، وخادم `TCP` لأجهزة المختبر (`tcpDeviceServer.ts`)، واكتشاف الشبكة المحلية `mDNS` (`bonjour-service`)، وتوليد PDF (`puppeteer`)، وتكامل واتساب (`@whiskeysockets/baileys`)، ومهام النسخ الاحتياطي المجدولة (`node-cron`). |

### ب. الحزم المشتركة (`packages/`) وفصل الطبقات

تحكم أداة `tools/lint_boundaries.js` (عبر `npm run lint:boundaries`) اتجاه الاعتماد لمنع التداخل بين منطق المجال والواجهة أو قاعدة البيانات:

| الحزمة | الاسم البرمجي | الوظيفة والمسؤولية |
|---|---|---|
| `packages/domain` | `@lab-manager/domain` | منطق سريري نقي خالٍ من أي اعتماد على `Prisma` أو `React` أو `Next` أو `Fastify`. يضم الحسابات السريرية، حساب العمر، تصنيف المديات، القوالب، مديات `CBC` الديموغرافية، ومحرك ضبط الجودة `IQC / Westgard`. |
| `packages/data` | `@lab-manager/data` | المصدر المرجعي الوحيد لكتالوج الفحوصات الطبية الافتراضي (`INITIAL_TESTS_CATALOG`) والباقات (`INITIAL_PANELS`) والأطباء (`INITIAL_DOCTORS`) في `catalogData.ts`. |
| `packages/core` | `@lab-manager/core` | رقم الإصدار المعتمد (`APP_VERSION = '2.2.0'`) ومصدّر عميل `Prisma` الأساسي. |
| `packages/forms` | `@lab-manager/forms` | تعريفات استمارات الفحوصات بصيغة JSON (`cbc.json`, `urine.json`, `stool.json`) ومكوّنات العرض العامة (`GenericFormRenderer`, `FormInput`). |
| `packages/reports` | `@lab-manager/reports` | باني بيانات التقارير (`ReportDataBuilder`) ومحرك التصدير (`pdfEngine`, `browserDetector`) وقوالب الطباعة المنظمة (`ClassicTemplate`). |
| `packages/design` | `@lab-manager/design` | رموز التصميم (`colors`, `typography`, `spacing`, `rtl`) ومكونات واجهة أساسية (`Button`, `Badge`, `Card`, `Modal`). |
| `packages/messaging` | `@lab-manager/messaging` | أدوات تنسيق رسائل النتائج وإشعارات واتساب (`format.ts`). |
| `packages/i18n` | `@lab-manager/i18n` | حزمة موارد التوطين والترجمة المركزية. |
| `packages/shared` | `@lab-manager/shared` | أنواع البيانات المشتركة (`Role`, `SampleStatus`, `DTOs`). |

### ج. هيكلة الواجهة الأمامية (`apps/web/src/`)

تتبع الواجهة التوجه التدريجي لمعمارية **Feature-Sliced Design (FSD)** داخل `apps/web/src/`:
- `app/` — مسارات الصفحات ومسارات الـ API (تبقى رفيعة وتستورد الشرائح).
- `widgets/unified-workspace/` — شريحة **الكونسول السريري الموحد** (استقبال + سلة فحوصات + نتائج + شريط إجراءات + القائمة الجانبية الموحدة `ReceptionSidebar`).
- `features/` — شرائح ميزات معزولة بـ `index.ts` كمنفذ عام (`Public API`):
  - `add-sample-tests/`: إضافة فحوصات جديدة لعينة قائمة.
  - `manage-logo/`: التحكم في شعار المختبر وتنسيقه.
- `components/` — مكونات الواجهة المتخصصة: محطات إدخال النتائج (`workstations/`), إعدادات الشبكة (`network/`), محاكي `Mindray BC-30` (`devices/`), مصمم الورق (`workspace/PaperDesignerV2.tsx`), محرر المديات المرجعية (`catalog/ReferenceRangesEditor.tsx`), وإدارة التخصصات (`specialties/`).
- `lib/` — طبقة الخدمات، المزامنة، التخزين، التحليل، والترخيص (وتشمل إعادة تصدير متوافقة لـ `catalogData.ts` و`clinicalIntelligence.ts` من `packages/`).

---

## 3. قاعدة البيانات ونظام التخزين الهجين

### أ. مخطط البيانات العلائقي (`apps/server/prisma/schema.prisma`)

يُدار المخطط عبر `Prisma 5.12.1` على محرك `SQLite` ويضم **27 نموذجاً** تغطي كافة كيانات المختبر:
- **المرضى والعينات والكتالوج:** `Patient`، `Sample`، `SampleTest` (مع قيد فريد `@@unique([sampleId, testId])` لمنع تكرار الفحص لنفس العينة)، `TestCatalog`، `TestPanel`، `TestPanelItem`، `ReferenceRange`، `Specialty`، `TestGroup`.
- **أجهزة التحليل الطبية:** `LabDevice`، `DeviceTestMapping`، `IncomingResult`، `DeviceRawLog`.
- **المالية والمخزون:** `FinancialTransaction` (بأرقام سندات متسلسلة فريدة `voucherNumber`)، `CashDrawerShift`، `Debtor`، `DebtRecord`، `Expense`، `ReferringDoctor`، `InventoryItem` (مع تتبع الصلاحية واستقرار الفتح `openVialDays`)، `InventoryTransaction`.
- **الإدارة والأمان والأرشفة:** `Staff`، `Settings`، `License`، `ResultArchive`، `AuditLog`، `Session`.

### ب. أداء SQLite والترحيل الذاتي (`apps/web/src/lib/prisma.ts`)

عند التشغيل تتهيأ قاعدة البيانات عبر `initDbWAL()` بضبط إعدادات الأداء العالي:
- `PRAGMA journal_mode = WAL` و`synchronous = NORMAL` و`foreign_keys = ON` و`busy_timeout = 5000` و`cache_size = -64000` و`temp_store = MEMORY`.
- إنشاء جدول `Session` وفهارس الأداء المركبة لجدول `Sample` و`Patient` و`Expense` و`IncomingResult` و`DeviceRawLog`.
- ترحيل ذاتي آمن يتحقق من `PRAGMA user_version` مقارنةً بـ `CURRENT_SCHEMA_VERSION = 145`؛ وعند التطابق يتخطى فحوصات التعديل فوراً لتسريع الإقلاع.

### ج. محرك التخزين التزايدي والمزامنة (`serverStore.ts` + `storeJournal.ts` + `sqliteSync.ts`)

لتحقيق سرعة استجابة فورية ومنع إعادة كتابة لقطة JSON كاملة عند كل تعديل:
1. **سجل التغييرات التزايدي (`StoreJournal`):** يكتب `lab_store.journal.ndjson` التغييرات فقط (`upsert` / `delete` / `replace`) بالاعتماد على بصمة `updatedAt` للعينات (`O(1)`). وعند تجاوز حجم السجل `8MB` (`MAX_JOURNAL_BYTES`) يُضغط تلقائياً إلى لقطة `lab_store.json`.
2. **المزامنة الذرية مع `SQLite`:** تُزامَن التعديلات إلى `lab.db` عبر `sqliteSync.ts`، مع دعم الاستعادة الذرية (`restoreBackupFromFile` في `serverStore.ts`) ومسار الإدراج المجمّع (`syncFullStoreToSqlite` في `sqliteSync.ts`) داخل معاملة `SQLite` واحدة.
3. **التوافق مع `32-bit (ia32)`:** في معمارية `ia32` يعود `prisma.ts` تلقائياً إلى `Proxy` آمن يعتمد على مخزن الذاكرة وملفات JSON/Journal دون تعطل.

---

## 4. الشاشات والوحدات الوظيفية (`apps/web/src/app/`)

### الشاشات التشغيلية والسريرية
- `/` — **الكونسول السريري الموحد (`UnifiedWorkspace`):** استقبال المريض بالكيبورد، اختيار الفحوصات والباقات، تصنيف أنابيب السحب (`tubeBadges.ts`)، حساب الأسعار والخصومات، وإدخال النتائج السريع مع كتابة عربية تلقائية ذكية (`arabicInputMapper.ts`) لبيانات المريض.
- `/patients` و`/samples` و`/results` — إدارة سجل المرضى، البحث بالاسم/الهاتف/الرقم، متابعة حالات العينات (`RECEIVED`, `IN_PROGRESS`, `READY`, `DELIVERED`)، ورفض العينات أو إضافة فحوصات جديدة، وتنبيهات القيم الحرجة.
- **محطات العمل السريرية المتخصصة (`components/workstations/`):**
  - `CbcModal`: صورة الدم الكاملة مع بروفايلات الأجهزة وحفظ التخصيص (`cbcDeviceConfig.ts`) وتوازن العد التفريقي.
  - `ChemistryModal`: الكيمياء والهرمونات مع مؤشرات `NORMAL / ABNORMAL / CRITICAL PANIC`.
  - `GseModal` و`UrineFormModal`: فحوصات الإدرار (`G.U.E`) والخروج (`G.S.E`) والطفيليات والكريستالات.
  - `MicrobiologyModal`: المزارع البكتيرية ومصفوفة الحساسية للمضادات الحيوية (`S/I/R`).
  - `SemenFormModal` و`AmhFormModal` و`BhcgFormModal` و`ClinicalFormWorkstationModal`.
- `/catalog` — إدارة كتالوج الفحوصات والباقات والأسعار والعملات والتخصصات والمجموعات ومحرر المديات المرجعية العمرية والجنسية (`ReferenceRangesEditor`).

### الأجهزة، المخزون، المالية، والشبكة
- `/devices` و`/devices/simulator` — ربط أجهزة التحليل الطبية، مطابقة الأكواد (`DeviceTestMapping`)، متابعة النتائج الواردة (`IncomingResult`)، ومحاكي جهاز `Mindray BC-30` التفاعلي الكامل (`MindrayBc30Simulator`).
- `/inventory` — إدارة الكواشف والمستهلكات وتنبيهات الحد الأدنى وتاريخ الانتهاء ومدة استقرار العبوة بعد الفتح (`openVialDays`).
- `/financials` و`/debts` و`/expenses` و`/doctors` و`/dashboard` — الورديات والصندوق (`CashDrawerShift`)، قيود الديون والسداد وكشوف الحساب، المصروفات، نسب وعمولات الأطباء المحيلين، وتحليلات الأداء.
- `/connect` — بوابة اقتران أجهزة الشبكة المحلية عبر رمز `6` أرقام أو `QR` مع بث لحظي `SSE` عبر `/api/network/events` (`NetworkSyncProvider`).
- `/settings`، `/staff`، `/license`، `/verify/[id]` — الإعدادات ومصمم الورق الحي (`PaperDesignerV2`)، إدارة الموظفين، التفعيل، وبوابة التحقق العام من التقارير عبر `QR`.
- `/admin/*` — لوحة الإدارة بما تشمله من إدارة النظام والموظفين والكتالوج والمالية وسجل التدقيق الشامل (`/admin/audit`).
- `/showcase` — صفحة عرض توضيحية للنظام ومميزاته.

---

## 5. الذكاء السريري وضبط الجودة (`@lab-manager/domain`)

1. **محرك الحسابات السريرية (`clinicalIntelligence.ts`):**
   - حساب `eGFR` وفق معادلة `2021 CKD-EPI` مع تصنيف المراحل (`KDIGO G1-G5`).
   - حساب `LDL` بمعادلة `Friedewald` مع قاعدة الإبطال التلقائي عند `TG >= 400 mg/dL`، إضافة إلى `VLDL` و`Non-HDL` و`Cardiac Risk Ratio`.
   - حساب `Indirect Bilirubin` (مع رفض الحساب إذا كان المباشر أكبر من الكلي)، `Serum Anion Gap`، `Corrected Calcium`، `A/G Ratio`، `De Ritis Ratio (AST/ALT)`، `eAG`، `HOMA-IR`، و`Mentzer Index`.
   - حساب مؤشرات `CBC` التلقائية (`MCV`, `MCH`, `MCHC`) وفحص توازن نسبة الكريات البيض التفريقية (`sum = 100%`).
2. **محرك المقارنة التاريخية (`deltaCheck.ts`):** مقارنة النتائج الحالية بالزيارات السابقة لنفس المريض وتوليد تنبيهات (`NORMAL`, `SIGNIFICANT`, `CRITICAL`) حسب العتبات المعيارية لكل تحليل (مثل الهيموغلوبين، الصفيحات، الكرياتينين، البوتاسيوم، الصوديوم).
3. **محرك ضبط الجودة الداخلي (`qualityControl.ts`):** حساب المتوسط والانحراف المعياري ومعامل الاختلاف `CV%`، وتطبيق قواعد **Westgard** (`1_2s`, `1_3s`, `2_2s`, `R_4s`, `4_1s`, `10_x`)، وتوليد بيانات مخطط **Levey-Jennings**.

---

## 6. التكامل مع الأجهزة، الطباعة، والواتساب

- **تكامل أجهزة المختبر:** يدعم بروتوكولات `ASTM E1381/E1394` و`HL7 v2 MLLP` و`CSV`. يعمل جسر الأجهزة (`deviceBridgeService.js` في سطح المكتب و`tcpDeviceServer.ts` في الخادم) بوضعين متزامنين: خادم TCP يستقبل من الأجهزة على المنفذ `5000`، وعميل TCP يتصل استباقياً بأجهزة مثل `Mindray BC-30 / BC-30s` على المنفذ `5100` مع إرسال `ACK^R01` الفوري وتمرير النتائج إلى `/api/devices/ingest`.
- **الطباعة وتصدير PDF والوصولات:**
  - قوالب تقارير طبية متعددة تدعم ورق `A4` و`A5` والترويسة الجاهزة (`Pre-printed Letterhead`) بالهوامش المليمترية، والعلامة المائية، ورمز التحقق `QR`.
  - مسار وصل الضمان الاجتماعي والشركات (`/api/samples/[id]/receipt`) مع تفقيط المبالغ بالدينار العراقي، ومسار طباعة باركود الأنابيب الحرارية (`/api/samples/[id]/barcode`)، وطباعة الاستمارات الفارغة (`/api/templates/blank/print`).
  - تحويل التقارير إلى `PDF` أو بطاقات صور متعددة (`/api/samples/[id]/images`) عبر `Puppeteer`.
- **واتساب (`WhatsApp`):** ربط مباشر عبر `@whiskeysockets/baileys` أو الإرسال التلقائي عبر واتساب سطح المكتب لإرسال النتائج والصور وملفات PDF للمريض.

---

## 7. الأمان، الترخيص، التدقيق، والنسخ الاحتياطي

- **الترخيص غير المتماثل (`Ed25519`):** صيغة التراخيص المعتمدة `LIC2-` الموقعة بمفتاح خاص خارج المستودع (`scripts/license-keygen.mjs`)، مع التحقق في العميل والخادم بالمفتاح العام فقط، وتسريع الفحص عبر ختم بصمة العتاد `HMAC-SHA256` في `.hwid_seal.json` (`licensing.ts`).
- **أمن الشبكة والمصادقة (`middleware.ts` و`apps/server/src/index.ts`):**
  - في الخادم المستقل (`Fastify`): نمط `fail-closed` يتحقق من توقيع `JWT` ومن صلاحية الجلسة (`sid`) غير الملغاة في جدول `Session`.
  - في `Next.js middleware`: سماح كامل للاتصال المحلي (`loopback`) فقط؛ أما أجهزة الشبكة المحلية فتتطلب توكن جهاز موقّعاً (`lab_<48 hex>` عبر `HMAC-SHA256`) وإلا تُوجَّه لصفحة `/connect`.
  - حماية مسارات `/api/backup/*` بحيث يقتصر إصدار جلسة النسخ الاحتياطي (`/api/backup/session`) على `loopback` فقط مع التحقق الصارم من `BACKUP_ADMIN_SECRET` أو توكن الجلسة الموقّع (`lbs1.`).
- **سجل التدقيق (`auditContext.ts` و`/api/audit-logs`):** تمرير هوية المستخدم وعنوان `IP` عبر `AsyncLocalStorage` لتسجيل العمليات الحساسة في `AuditLog` دون تغيير عقود الدوال.
- **حماية بيانات المرضى (`PHI`) في البناء:** يستبعد `apps/web/next.config.js` مجلدات `data/` وقواعد `.db` وملفات `.env` عبر `outputFileTracingIgnores` و`outputFileTracingExcludes` لضمان خلو حزم التوزيع منها.

---

## 8. أوامر التشغيل، الاختبارات، والبناء (`package.json`)

| الأمر | الغرض |
|---|---|
| `npm run dev:web` / `npm run dev:server` / `npm run desktop:dev` | تشغيل الواجهة، الخادم المستقل، أو تطبيق سطح المكتب في وضع التطوير. |
| `npm run typecheck` | فحص أنواع `TypeScript` لـ `apps/server` و`apps/web`. |
| `npm run lint:boundaries` | فحص حدود الطبقات المعمارية بين الحزم والتطبيقات (`tools/lint_boundaries.js`). |
| `npm run check:scope -- <module>` | التحقق من بقاء التعديلات ضمن نطاق وحدة محددة (`tools/check_scope.js`). |
| `npm test` | تشغيل حزمة اختبارات `E2E` الشاملة (`tests/e2e/run_all.ts`). |
| `npm run test:golden` | تشغيل اختبارات الانحدار الذهبية (`tests/golden/run_golden.ts`). |
| `npm run test:devices` | تشغيل اختبار تكامل أجهزة `ASTM` بلغة Python (`tests/integration/test_astm_analyzer.py`). |
| `npm run build` | توليد عميل `Prisma` وبناء نسخة الإنتاج من `Next.js`. |
| `npm run verify` | بوابة التحقق الشاملة (`typecheck` + `lint:boundaries` + `test:golden` + `build`). |
| `npm run build:installer` / `npm run release` | بناء ونشر مثبّت سطح المكتب المستقل. |

تتوفر داخل المجلد `tests/` كذلك حزم اختبارات إضافية متخصصة: `tests/unit/` (اختبارات الوحدة)، `tests/security/` (اختبارات الصلابة والأمان والنسخ الاحتياطي)، `tests/acceptance/` (معايير القبول المعماري)، `tests/integration/` (تكامل التدفقات والأجهزة والواتساب)، `tests/ui-e2e/`، و`tests/challengers/`.

---

## 9. خريطة الوثائق المرجعية في المستودع

للتعمق في أي جانب من المشروع، يمكن الرجوع إلى الملفات التالية في الجذر ومجلد `docs/`:
- `PROJECT_CONTEXT.md` — الخريطة السريعة للمسارات والبيانات والـ Baseline وآخر التحديثات.
- `ARCHITECTURE.md` — مخطط الاعتماديات العام وحالة الحزم.
- `CHANGE_GUIDE.md` — دليل سريع يوضح الملف الصحيح لكل نوع تعديل.
- `DECISIONS.md` — سجل القرارات المعمارية (`ADR-001` الخاص بالانتقال إلى `SQLite WAL`).
- `CHANGELOG.md` — السجل التاريخي المفصل للترقيات والإصدارات.
- `docs/LAB_DEVICE_INTERFACING_CATALOG.md` — الكتالوج الهندسي لربط أجهزة المختبر.
- `OWNER_GUIDE.md` — الدليل المبسط لصاحب المختبر لفحص جاهزية التحديث.

</div>
