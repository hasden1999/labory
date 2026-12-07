<div dir="rtl" style="text-align: right; direction: rtl;">

# أداة ترحيل بيانات Green Lab System إلى برنامج لابريو (`Labryo LIMS`)

أداة محمولة بالكامل تعمل على **أي جهاز Windows 10 / 11 (64-bit)** مثبّت عليه برنامج لابريو، **دون الحاجة لتثبيت `Node.js` أو `Microsoft Access`**.

## الملفات المطلوب نقلها إلى جهاز المختبر (3 ملفات فقط)
انسخ هذه الملفات الثلاثة إلى أي مجلد مؤقت على جهاز المختبر (مثلاً `C:\LabryoMigration\`):
1. `migrate-greenlab.cjs`
2. `Run-GreenLab-Migration.ps1`
3. `Run_Migration.bat`

## طريقة التشغيل عبر التيرمنال (`PowerShell`)

### 1. اختبار آمن أولاً (على نسخة معزولة بدون لمس القاعدة الحية):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Run-GreenLab-Migration.ps1 -Source "C:\path\to\lab_database.accdb" -DryRun
```

### 2. التطبيق الفعلي (يوقف البرنامج بأمان + يأخذ نسخة احتياطية + يرحّل البيانات + يعيد التشغيل):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Run-GreenLab-Migration.ps1 -Source "C:\path\to\lab_database.accdb"
```
*(يمكن تمرير ملف `.zip` مباشرة بدلاً من `.accdb` وسيقوم بفكه مؤقتاً وتنظيفه تلقائياً.)*

## ضمانات الأمان
- يقرأ ملف `lab_database.accdb` بوضع **القراءة فقط** ولا يعدّل عليه إطلاقاً.
- يأخذ نسخة أمان تلقائية كاملة قبل أي كتابة في `%APPDATA%\@lab-manager\desktop\data\backups\pre_greenlab_migration_<timestamp>\`.
- يحافظ على **الترخيص (`License`)، تصميم الفورمة والشعار (`Settings`)، وحسابات الكادر (`Staff`)** كما هي.
- يقفِل جميع الـ `Normal Ranges` المنقولة (`isUserEdited = true` + `catalog:userRangeEditedIds`) حتى لا تستبدلها التحديثات المستقبلية.
- قابل لإعادة التشغيل بأمان دون تكرار المرضى أو الزيارات.

</div>
