# تقرير مراجعة الأمن السيبراني وحماية البيانات (Security Agent Report)

**المشرف العام:** Chief Project Supervisor  
**الوكيل الفاحص:** 🔐 وكيل الأمن وحماية البيانات (Security Agent)  
**رمز التقرير:** `01-security.md`  
**تاريخ الفحص:** 5 نوفمبر 2026  
**حالة الفحص:** مكتمل بدقة وأدلة كودية مثبتة

---

## 1. الملخص الأمني التنفيذي

أظهر الفحص الأمني الشامل لكافة مسارات الـ API وإعدادات النشر وقاعدة البيانات وجود نقاط ضعف حرجة تتعلق بغياب طبقة المصادقة والتحقق من الهوية (Authentication & Authorization) بشكل كامل، مما يجعل التطبيق المرفوع على الإنترنت عرضة لسحب كامل بيانات العملاء وسجلات الصفقات، بالإضافة لإمكانية التلاعب بقاعدة البيانات عبر مسار النسخ الاحتياطي غير المحمي ومسارات الحذف والتعديل.

---

## 2. جدول الملاحظات الأمنية

| المعرّف | العنوان | مستوى الخطورة | الملف / المسار | الجهد |
|---|---|---|---|---|
| **SEC-001** | غياب المصادقة والتحقق من الصلاحيات على كافة نقاط الـ API | 🔴 حرج (Critical) | `src/app/api/**` | متوسط |
| **SEC-002** | إمكانية استبدال قاعدة البيانات واختراق المسارات (Path Traversal) في مسار الاستعادة | 🔴 حرج (Critical) | `src/app/api/backup/route.ts:82` | صغير |
| **SEC-003** | تسريب بيانات المالك السرية وأرقام الهواتف (PII Leakage) في استجابات الـ API | 🟠 عالٍ (High) | `src/app/api/properties/route.ts:60` | صغير |
| **SEC-004** | انعدام تحديد معدل الطلبات (Missing Rate Limiting) وخطر حجب الخدمة (DoS) | 🟠 عالٍ (High) | `src/app/api/matching/route.ts:6` | متوسط |
| **SEC-005** | غياب ترويسات الأمان الأساسية (Security Headers & CSP) في Next.js | 🟡 متوسط (Medium) | `next.config.mjs:1` | صغير |
| **SEC-006** | غياب فحص حمولات الإدخال الصارمة (Schema Validation / Zod) | 🟡 متوسط (Medium) | `src/app/api/properties/route.ts:83` | متوسط |
| **SEC-007** | تتبع ملف قاعدة البيانات الحي `sanad.db` في مستودع Git العام | 🟢 منخفض (Low) | `prisma/sanad.db` | صغير |

---

## 3. تفاصيل الملاحظات والأدلة التقنية

### [SEC-001] غياب المصادقة والتحقق من الصلاحيات على كافة نقاط الـ API
- **الخطورة:** 🔴 حرج (Critical)
- **الموقع:** `src/app/api/properties/route.ts:83` و `src/app/api/properties/[id]/route.ts:77` و `src/app/api/deals/route.ts:43` و `src/app/api/requests/route.ts:43`
- **المشكلة:**  
  جميع نقاط النهاية (Endpoints) مفتوحة بالكامل للعامة بدون أي جلسة تحقق (Session/JWT) أو مفتاح وصول (API Key). يستطيع أي زائر أو أداة مسح عبر الإنترنت تنفيذ عمليات الحذف والتعديل والإنشاء وسحب السجلات المالية وصفقات الدلالية.
  ```typescript
  // src/app/api/properties/[id]/route.ts:77-87
  export async function DELETE(
    request: Request,
    { params }: { params: { id: string } }
  ) {
    try {
      await ensureSqlitePragmas();
      await prisma.property.delete({
        where: { id: params.id },
      });
      return NextResponse.json({ success: true });
    }
  ```
- **الأثر:** حذف غير مصرح به للعقارات، العبث بحسابات الصفقات والوصولات، وإتلاف سجلات المكتب.
- **الحل:** إنشاء Middleware أو تفعيل جلسة إدارية موحدة (مثل `NextAuth.js` أو جلسة JWT Cookie مع كلمة مرور مشفرة للمكتب) تمنع الوصول لجميع مسارات الـ API إلا للمستخدم المصرح له.
- **الجهد:** متوسط.

---

### [SEC-002] إمكانية استبدال قاعدة البيانات واختراق المسارات (Path Traversal) في مسار الاستعادة
- **الخطورة:** 🔴 حرج (Critical)
- **الموقع:** `src/app/api/backup/route.ts:82-104`
- **المشكلة:**  
  يقبل مسار استعادة النسخة الاحتياطية اسم الملف `filename` مباشرة من جسم الطلب (Request Body) ويقوم بدمجه عبر `path.join` دون التحقق من خلوه من محارف القفز بين المسارات (مثل `../`) أو التحقق من وجوده الفعلي داخل مجلد النسخ فقط، كما أنه متاح بدون كلمة مرور.
  ```typescript
  // src/app/api/backup/route.ts:86-90
  const sourcePath = path.join(BACKUPS_DIR, filename);
  if (!fs.existsSync(sourcePath)) {
    return NextResponse.json({ error: 'Backup file does not exist' }, { status: 404 });
  }
  fs.copyFileSync(sourcePath, DB_PATH);
  ```
- **الأثر:** يستطيع أي مخترق إرسال طلب `POST /api/backup` لاستبدال ملف قاعدة بيانات التطبيق بملف آخر ملوث أو إتلاف قاعدة البيانات تماماً مما يؤدي لتوقف المنظومة.
- **الحل:**
  1. حصر `filename` باستخدام `path.basename(filename)` والتحقق من أنه ينتهي بـ `.db`.
  2. فرض حماية برمز مرور إداري سري على مسار الـ Backup.
- **الجهد:** صغير.

---

### [SEC-003] تسريب بيانات المالك السرية وأرقام الهواتف (PII Leakage) في استجابات الـ API
- **الخطورة:** 🟠 عالٍ (High)
- **الموقع:** `src/app/api/properties/route.ts:60-75`
- **المشكلة:**  
  تسترجع استعلامات الـ API نموذج الـ Property بالكامل متضمناً `ownerName` و `ownerPhone` و `ownerNotes` وترسلها في استجابة JSON للواجهة. في أنظمة الوساطة العقارية، هذه البيانات سرية للغاية وحرقها يعني تمكين أي شخص يفحص الـ Network Payload من تجاوز المكتب والوصول المباشر للمالك.
  ```typescript
  // src/app/api/properties/route.ts:60-63
  const properties = await prisma.property.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    // يرجع كافة حقول المالك ownerPhone و ownerNotes تلقائياً
  ```
- **الأثر:** انتهاك خصوصية الملاك والزبائن، وخسارة عمولة الدلالية عبر الالتفاف على المكتب العقاري.
- **الحل:** استخدام `select` في Prisma لاستبعاد `ownerPhone` و `ownerNotes` في استعراض القوائم العامة، وتوفير مسار منفصل محمي بصلاحية مدير المكتب فقط لعرض هاتف المالك.
- **الجهد:** صغير.

---

### [SEC-004] انعدام تحديد معدل الطلبات (Missing Rate Limiting) وخطر حجب الخدمة (DoS)
- **الخطورة:** 🟠 عالٍ (High)
- **الموقع:** `src/app/api/matching/route.ts:6-45`
- **المشكلة:**  
  محرك المطابقة يجري حسابات في الذاكرة ومطابقات نصية مركبة لكل عقار وطلب بدون ترقيم صفحات (Pagination) وبدون حماية ضد الإغراق (Rate Limiting). يمكن لطلب متكرر استهلاك موارد المعالج وذاكرة السيرفرلس والتسبب في قفل ملف SQLite.
- **الأثر:** استنزاف موارد السيرفر، وتجميد قاعدة البيانات المحلية بسبب كثرة استدعاءات الـ Read/Write المتزامنة.
- **الحل:** دمج مكتبة تحديد المعدل مثل `@upstash/ratelimit` أو Rate Limiter محلي معتمد على الذاكرة أو `lru-cache` في مسارات الـ API.
- **الجهد:** متوسط.

---

### [SEC-005] غياب ترويسات الأمان الأساسية (Security Headers & CSP) في Next.js
- **الخطورة:** 🟡 متوسط (Medium)
- **الموقع:** `next.config.mjs:1-9`
- **المشكلة:**  
  ملف `next.config.mjs` لا يحدد أي ترويسات أمان HTTP Headers مثل `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, أو `Permissions-Policy`.
  ```javascript
  // next.config.mjs
  const nextConfig = {
    reactStrictMode: true,
    experimental: {
      serverComponentsExternalPackages: ['@prisma/client', 'prisma'],
    },
  };
  ```
- **الأثر:** تعرض التطبيق لهجمات Clickjacking وتضمين الواجهة داخل iframes خبيثة، وهجمات MIME-sniffing.
- **الحل:** إضافة دالة `headers()` في `next.config.mjs` لتطبيق المعايير الأمنية الموصى بها من OWASP.
- **الجهد:** صغير.

---

### [SEC-006] غياب فحص حمولات الإدخال الصارمة (Schema Validation / Zod)
- **الخطورة:** 🟡 متوسط (Medium)
- **الموقع:** `src/app/api/properties/route.ts:83-118` و `src/app/api/requests/route.ts:43-69`
- **المشكلة:**  
  الاعتماد على تحويل يدوي للقيم `parseFloat` دون فحص أطوال النصوص أو وجود محارف غير متوقعة أو حمولات ضخمة (Payload Overload) في حقول مثل `description` و `landmark` و `features`.
- **الأثر:** تلوث قاعدة البيانات بنصوص تالفة أو محاولات حقن مدخلات ضخمة تتجاوز حدود الأداء.
- **الحل:** إدخال مكتبة `zod` للتحقق الصارم من الحقول (Type Safety & Validation) قبل تمريرها لـ Prisma.
- **الجهد:** متوسط.

---

### [SEC-007] تتبع ملف قاعدة البيانات الحي `sanad.db` في مستودع Git العام
- **الخطورة:** 🟢 منخفض (Low)
- **الموقع:** `prisma/sanad.db` و `.gitignore`
- **المشكلة:**  
  ملف قاعدة البيانات `prisma/sanad.db` متتبع داخل المستودع العام على GitHub. على الرغم من احتوائه حالياً على بيانات تجريبية، إلا أن رفع بيانات حقيقية لاحقاً سيعرض أرقام وأسماء الزبائن لكشف علني في تاريخ Git.
- **الأثر:** كشف محتمل لبيانات العملاء في حال تم إدخال بيانات إنتاجية حية.
- **الحل:** إضافة `*.db`, `*.db-journal`, `*.db-wal`, `*.db-shm` إلى `.gitignore` واستخدام سكربت Seeding لتوليد البيانات التجريبية.
- **الجهد:** صغير.

---

## 4. إثبات التغطية الفاحصة (Audit Coverage)
- **الملفات والمجلدات التي تم فحصها بالكامل:**
  - `src/app/api/properties/route.ts` و `[id]/route.ts`
  - `src/app/api/requests/route.ts` و `[id]/route.ts`
  - `src/app/api/deals/route.ts`
  - `src/app/api/receipts/route.ts`
  - `src/app/api/matching/route.ts`
  - `src/app/api/backup/route.ts`
  - `src/app/api/settings/route.ts`
  - `src/lib/prisma.ts`
  - `prisma/schema.prisma`
  - `next.config.mjs`
  - `.env`
- **ما لم يتم فحصه والسبب:** لا يوجد؛ تم فحص كافة المسارات الخلفية وقاعدة البيانات وملفات التهيئة.
