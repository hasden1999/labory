# المرحلة 0: تقرير الاستكشاف الفني للمشروع (Project Discovery)

**تاريخ الاستكشاف:** 29 سبتمبر 2026  
**المشرف العام:** Chief Project Supervisor  
**مسار المشروع:** `c:\Users\azzez\Documents\antigravity\delightful-borg`  
**مستودع الكود:** `https://github.com/hasden1999/dalal.git`

---

## 1. بطاقة تعريف المشروع
- **اسم المشروع:** سَنَدْ العقاري (Sanad Real Estate Management System)
- **طبيعة النظام:** منصة ويب وتطبيق ويب تقدمي (PWA) متكامل لإدارة مكاتب الوساطة العقارية، التثمين، السندات القانونية، وحسابات الدلالية في العراق.
- **نمط المعمارية:** Monorepo (Next.js Fullstack App Router) يجمع بين الواجهة الأمامية والـ Backend APIs وقاعدة البيانات المحلية.
- **اللغات:** TypeScript (98%)، CSS/Tailwind (2%).
- **إطار العمل الرئيسي:** Next.js 14.2.21 (React 18.3.1).
- **قاعدة البيانات:** SQLite 3 مع Prisma ORM v5.22.0 (تشمل دعم WAL mode ومحاكاة Serverless عبر `/tmp` في منصة Vercel).
- **نظام التصميم:** Tailwind CSS 3.4.16 مع لوحة ألوان مستوحاة من العمارة العراقية (رخام، طابوق فرشي، ذهب، ونخيل) وخطوط عربية مخصصة (Readex Pro, Amiri, Cairo).
- **التشغيل بدون إنترنت (PWA):** يدعم التثبيت على الهاتف وسطح المكتب عبر Service Worker (`/sw.js`)، مع Manifest وأيقونات PNG مطابقة لمعايير Chromium و iOS.

---

## 2. إحصائيات الكود المصدري
- **إجمالي ملفات المصدر النشطة:** 37 ملفاً برمجياً (داخل `src/` و `prisma/`).
- **إجمالي أسطر الكود:** 7,146 سطراً برمجياً.
- **توزيع الملفات:**
  - واجهات ومكونات (Components): 7 مكونات رئيسية (`Header`, `Sidebar`, `MobileBottomNav`, `MobileDrawer`, `PwaInstallBanner`, `PwaInstallModal`, etc.).
  - صفحات ومسارات الواجهة (App Router Pages): 8 صفحات (`/`, `/properties`, `/properties/new`, `/properties/[id]`, `/requests`, `/deals`, `/receipts`, `/settings`, `/backup`).
  - نقاط نهاية خلفية (API Routes): 9 مسارات (`/api/properties`, `/api/properties/[id]`, `/api/requests`, `/api/requests/[id]`, `/api/deals`, `/api/receipts`, `/api/settings`, `/api/matching`, `/api/backup`).
  - سياقات الحالة (Contexts): 2 (`MobileNavContext`, `PwaContext`).
  - نماذج قاعدة البيانات (Prisma Models): 5 نماذج (`Property`, `ClientRequest`, `Deal`, `Receipt`, `OfficeSettings`).

---

## 3. بيئة التشغيل والنشر (DevOps & Hosting)
- **منصة النشر:** Vercel (Production URL مربوط بـ GitHub `hasden1999/dalal`).
- **النشر التلقائي:** مفعل عبر Git Webhook (Branch: `main`).
- **حزم إدارة الاعتماديات:** `npm` مع Node.js v20+.
- **التغطية الاختبارية الأولية:** 0% (لا توجد أي اختبارات Unit أو E2E مسبقة في المشروع).
