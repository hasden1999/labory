# تقرير معمارية النظام وجودة الكود (Architecture Agent Report)

**المشرف العام:** Chief Project Supervisor  
**الوكيل الفاحص:** 🏗️ وكيل المعمارية وجودة الكود (Architecture & Code Quality Agent)  
**رمز التقرير:** `02-architecture.md`  
**تاريخ الفحص:** 5 نوفمبر 2026  
**حالة الفحص:** مكتمل بدقة وأدلة كودية مثبتة

---

## 1. الملخص المعماري التنفيذي

يتميز مشروع «سَنَدْ» بتصميم واجهة متقدم وبناء محلي قوي، إلا أنه يعاني من فجوة معمارية حادة بين نموذج التشغيل المحلي (Offline SQLite) ونموذج النشر السحابي غير الموزع (Vercel Serverless)، بالإضافة لتحويل كافة صفحات Next.js 14 إلى Client Components مع جلب بيانات يدوي عبر `useEffect`، مما يلغي المزايا المعمارية لـ React Server Components وتدفق البيانات (Streaming).

---

## 2. جدول الملاحظات المعمارية وهندسة الكود

| المعرّف | العنوان | مستوى الخطورة | الملف / المسار | الجهد |
|---|---|---|---|---|
| **ARC-001** | الاعتماد على تخزين مؤقت متلاشٍ (Ephemeral /tmp) لـ SQLite في بيئة Serverless | 🔴 حرج (Critical) | `src/lib/prisma.ts:10` | كبير |
| **ARC-002** | نمط SPA أحادي يفرغ Next.js App Router من مزايا Server Components | 🟠 عالٍ (High) | `src/app/**/page.tsx` | متوسط |
| **ARC-003** | تضخم المكونات واختلاط منطق الأعمال بالواجهة (Mega-Components) | 🟠 عالٍ (High) | `src/app/properties/[id]/page.tsx` | متوسط |
| **DB-001** | غياب الفهارس (Indexes) على الحقول شائعة الفلترة والبحث | 🟡 متوسط (Medium) | `prisma/schema.prisma:13` | صغير |
| **DB-002** | ضعف الترابط العلائقي وغياب المفاتيح الأجنبية (Foreign Keys) بين الكيانات | 🟡 متوسط (Medium) | `prisma/schema.prisma:68` | صغير |
| **API-001** | غياب توحيد هيكل استجابات الـ API ومعالجة الأخطاء (Response Envelopes) | 🟡 متوسط (Medium) | `src/app/api/**` | صغير |
| **CODE-001** | تكرار دوال تحويل العملات وتفقيط المبالغ وعدم استخدام Custom Hooks | 🟢 منخفض (Low) | `src/app/page.tsx:63` | صغير |

---

## 3. تفاصيل الملاحظات والأدلة التقنية

### [ARC-001] الاعتماد على تخزين مؤقت متلاشٍ (Ephemeral /tmp) لـ SQLite في بيئة Serverless
- **الخطورة:** 🔴 حرج (Critical)
- **الموقع:** `src/lib/prisma.ts:8-33`
- **المشكلة:**  
  يقوم الكود بنسخ ملف قاعدة البيانات إلى مجلد `/tmp/sanad.db` عند تشغيله على Vercel:
  ```typescript
  // src/lib/prisma.ts:10-18
  const tmpDbPath = '/tmp/sanad.db';
  if (!fs.existsSync(tmpDbPath)) {
    // نسخ ملف sanad.db إلى /tmp
  ```
  في بيئات السيرفرلس (Vercel Lambdas)، مجلد `/tmp` هو مساحة مؤقتة تختفي عند إغلاق الـ Container، وتكون منعزلة لكل Instance! إذا أضاف مستخدم عقاراً جديداً، فلن يظهر لمستخدم آخر يتصل بـ Container مختلف، وستضيع كل التعديلات عند حدوث Cold Start أو إعادة نشر.
- **الأثر:** فقدان حتمي للبيانات، وتشتت السجلات بين عدة حاويات سيرفرلس مع استحالة استقرار النظام السحابي.
- **الحل:**
  - إذا كان المشروع سيبقى محلياً للمكتب: تشغيله عبر `Docker` أو حزمة سطح مكتب محلي (`Electron` / `Tauri`) أو خادم محلي ثابت (VPS/Node.js).
  - إذا كان سيعمل على Vercel: نقل الـ Database إلى **Turso LibSQL** (قاعدة بيانات SQLite سحابية موزعة تدعم Edge و Serverless) أو **PostgreSQL / Supabase**.
- **الجهد:** كبير.

---

### [ARC-002] نمط SPA أحادي يفرغ Next.js App Router من مزايا Server Components
- **الخطورة:** 🟠 عالٍ (High)
- **الموقع:** `src/app/page.tsx:1`, `src/app/properties/page.tsx:1`, `src/app/deals/page.tsx:1`, `src/app/receipts/page.tsx:1`
- **المشكلة:**  
  كل صفحة في المشروع تبدأ بـ `'use client'` وتعتمد على `useState` + `useEffect` + `fetch('/api/...')` لجلب البيانات من المتصفح:
  ```typescript
  // src/app/page.tsx:1-48
  'use client';
  ...
  useEffect(() => {
    async function loadDashboard() {
      const [propsRes, reqsRes, dealsRes, settingsRes] = await Promise.all([...
  ```
  هذا الأسلوب يُلغي ميزة Server-Side Rendering (SSR) الأساسية في Next.js 14، ويتسبب في ظاهرة وميض التحميل (Loading Waterfall) وبطء تجميع الـ JS Bundle على أجهزة الهواتف الضعيفة.
- **الأثر:** تراجع أداء التحميل الأول، ظهور شاشات تحميل رمادية فارغة باستمرار، وتكلفة عالية في معالجة واجهات العميل.
- **الحل:** إعادة كتابة الصفحات كـ Server Components تقوم بالاستعلام المباشر عبر Prisma في السيرفر، مع تمرير البيانات إلى Client Components تفاعلية فقط عند الحاجة.
- **الجهد:** متوسط.

---

### [ARC-003] تضخم المكونات واختلاط منطق الأعمال بالواجهة (Mega-Components)
- **الخطورة:** 🟠 عالٍ (High)
- **الموقع:** `src/app/properties/[id]/page.tsx:1-656`
- **المشكلة:**  
  الملف يتجاوز 656 سطراً ويجمع داخله: جلب العقار، محرك المطابقة، حساب العمولات، إدارة نافذة الصفقات (Modal)، التحويل المالي، ونماذج الطباعة A4 في مكون واحد غير مجزأ.
- **الأثر:** صعوبة بالغة في الصيانة والاختبار، وتكرار إعادة الرسم (Re-renders) لكافة أجزاء الصفحة عند تغيير حقل واحد داخل النافذة المنبثقة.
- **الحل:** تفكيك الصفحة إلى مكونات فرعية:
  - `PropertySpecsCard.tsx`
  - `PropertyDealModal.tsx`
  - `PropertyPrintTemplate.tsx`
  - `PropertyMatchingRadar.tsx`
- **الجهد:** متوسط.

---

### [DB-001] غياب الفهارس (Indexes) على الحقول شائعة الفلترة والبحث
- **الخطورة:** 🟡 متوسط (Medium)
- **الموقع:** `prisma/schema.prisma:13-48`
- **المشكلة:**  
  نموذج `Property` ونموذج `ClientRequest` لا يحتويان على أي فهرس `@index` باستثناء الحقول الفريدة `propertyCode` و `requestCode`.
  ```prisma
  // prisma/schema.prisma:13-48
  model Property {
    id              String   @id @default(cuid())
    propertyCode    String   @unique
    operationType   String   // بدون فهرس
    propertyType    String   // بدون فهرس
    city            String   // بدون فهرس
    district        String   // بدون فهرس
    price           Float    // بدون فهرس
    status          String   @default("AVAILABLE") // بدون فهرس
  ```
- **الأثر:** عند زيادة عدد العقارات والطلبات إلى بضعة آلاف، سيتحول كل بحث إلى Full Table Scan، مما يبطئ استعلامات البحث والمطابقة بشكل ملحوظ.
- **الحل:** إضافة فهارس مركبة وفردية:
  `@@index([status, operationType])` و `@@index([city, district])` و `@@index([price])`.
- **الجهد:** صغير.

---

### [DB-002] ضعف الترابط العلائقي وغياب المفاتيح الأجنبية (Foreign Keys) بين الكيانات
- **الخطورة:** 🟡 متوسط (Medium)
- **الموقع:** `prisma/schema.prisma:93-107`
- **المشكلة:**  
  نموذج `Receipt` يحتوي على حقول `dealCode` و `propertyCode` كنصوص مجردة دون علاقة `@relation` بجدول `Deal` أو `Property`. وكذلك في جدول `Deal` حيث يتم تخزين اسم وهاتف المشتري كنص مجرد دون ربطه بـ `ClientRequest`.
- **الأثر:** عدم ضمان تكامل البيانات (Referential Integrity)، مما يسمح بوجود وصولات تشير إلى صفقات محذوفة أو غير موجودة (Orphan Records).
- **الحل:** تفعيل العلاقات الحقيقية في Prisma مع `onDelete: Cascade` أو `SetNull`.
- **الجهد:** صغير.

---

### [API-001] غياب توحيد هيكل استجابات الـ API ومعالجة الأخطاء (Response Envelopes)
- **الخطورة:** 🟡 متوسط (Medium)
- **الموقع:** `src/app/api/**`
- **المشكلة:**  
  تباين شكل الاستجابات بين المسارات؛ بعضها يرجع كائناً مجرداً `{ ... }`، وبعضها يرجع `{ data, success }`، والبعض يرجع `{ error: '...' }` دون رمز خطأ قياسي (Error Code).
- **الأثر:** صعوبة معالجة الأخطاء في الواجهة الأمامية بشكل موحد واضطرار كل مكون لكتابة منطق معالجة خاص به.
- **الحل:** إنشاء مغلف استجابة موحد (Response Envelope) في `src/lib/api-response.ts`.
- **الجهد:** صغير.

---

### [CODE-001] تكرار دوال تحويل العملات وتفقيط المبالغ وعدم استخدام Custom Hooks
- **الخطورة:** 🟢 منخفض (Low)
- **الموقع:** `src/app/page.tsx:63` و `src/app/api/matching/route.ts:19`
- **المشكلة:**  
  دالة `toUSD` مكررة داخل محرك المطابقة وداخل كود الواجهات بدلاً من تصديرها كدالة قياسية في `src/lib/utils.ts`.
- **الأثر:** تكرار الكود واحتمال حدوث تفاوت في احتساب أسعار الصرف إذا تم تحديث أحد الطرفين دون الآخر.
- **الحل:** توحيد جميع دوال الحسابات المالية في `src/lib/currency.ts`.
- **الجهد:** صغير.

---

## 4. إثبات التغطية الفاحصة (Audit Coverage)
- **الملفات والمجلدات التي تم فحصها بالكامل:**
  - `src/app/**/page.tsx` (كافة الصفحات: 8 ملفات)
  - `src/app/api/**/route.ts` (كافة المسارات: 9 ملفات)
  - `src/lib/prisma.ts` و `src/lib/utils.ts`
  - `prisma/schema.prisma`
  - `package.json`
- **ما لم يتم فحصه والسبب:** لا يوجد؛ تم فحص كامل معمارية الكود وتكامل البيانات.
