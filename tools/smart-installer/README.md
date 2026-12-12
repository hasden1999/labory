<div dir="rtl" style="text-align: right; direction: rtl;">

# المثبّت الذكي لنظام `Labryo LIMS` (`Labryo-LIMS-Smart-Installer.exe` — `v2.0` Native Win32)

أداة تثبيت أصلية خفيفة جداً (`~130 KB`) مبنية بلغة `C++` الأصلي (`Native Win32 x86`، `/NODEFAULTLIB`، `Subsystem 6.0`) تعمل مباشرة على كافة أنظمة **Windows 7 (RTM/SP1) / 8 / 8.1 / 10 / 11** (بمعماريتي **32-bit** و**64-bit**) **بصفر اعتماديات خارجية**:
- **بدون `.NET Framework`** (لا يطلب `v4.0.30319` على ويندوز 7 ولا `v3.5` على ويندوز 10/11).
- **بدون `Visual C++ Redistributable`** (`vcruntime140.dll` / `msvcp140.dll` / `api-ms-win-crt-*`).
- يستورد فقط `8` مكتبات نظام أساسية موجودة في كل نسخة ويندوز منذ Windows 7 RTM (`kernel32.dll`, `advapi32.dll`, `shell32.dll`, `version.dll`, `winhttp.dll`, `comctl32.dll`, `user32.dll`, `gdi32.dll`) مع فحص `PE` تلقائي في وقت البناء والاختبار.

## آلية الاختيار الذكي (القنوات الثلاث)

يفحص المثبّت نظام التشغيل الحقيقي عبر استدعاء `RtlGetVersion` من `ntdll.dll` (بدلاً من `Environment.OSVersion`) ومعمارية النظام الحقيقي (`Is64BitOperatingSystem` / `IsWow64Process`) مع الذاكرة `RAM` والمساحة الحرة على القرص `C:`:

| نظام التشغيل والمعمارية | القناة المختارة | النسخة المثبّتة |
| --- | --- | --- |
| Windows 10 / 11 (64-bit) (`Major >= 10 && Is64BitOS`) | `modern` | **النسخة الحديثة السريعة** (`Labryo.LIMS.Setup.<ver>.exe`) |
| Windows 7 SP1 / 8 / 8.1 (64-bit) (`Major < 10 && Is64BitOS`) | `win7x64` | **النسخة الحديثة لويندوز 7/8 (64-bit)** (`Labryo.LIMS.Win7x64.Setup.<ver>.exe` مع تراجع آمن إلى `legacy` عند غياب القناة) |
| أي نظام 32-bit (`!Is64BitOS`) | `legacy` | **النسخة المتوافقة للأجهزة القديمة** (`Labryo.LIMS.Universal.Setup.2.4.6.exe` — `LTS`) |

*(يُستثنى مثبّت العميل النحيف `Labryo.LIMS.Client.Setup.*.exe` تلقائياً في وضع الـ `USB` حتى لا يُلتقط كنسخة خادم).*

## الحماية الأمنية وسلامة الترقية (`v1.1`)

1. **فرض مفتاح الإيقاف الفوري `rollout` (`AUD-114`):** يقرأ قسم `rollout` في `latest.json` (`globalPaused`، `paused`، `blockedVersions` لكل قناة) ويوقف التنزيل والتثبيت فوراً برسالة عربية واضحة إذا أوقفت الإدارة الإصدار طارئاً.
2. **إغلاق فجوة `TOCTOU` وعزل مجلد التحميل (`AUD-114`):** يحفظ الملفات المحمّلة في مجلد خاص بالمستخدم (`%LOCALAPPDATA%\LabryoSmartInstaller\Verified`) محصّن بصلاحيات `NTFS ACL` (`SYSTEM` + `Administrators` + المستخدم الحالي فقط) مع رفض الروابط الرمزية (`ReparsePoint`)، ويبقي مقبض قراءة مقفول (`FileShare.Read` دون السماح بالكتابة أو الحذف) متصلاً منذ إعادة فحص `SHA-256` وحتى تشغيل معالج التثبيت بـ `UAC`.
3. **إغلاق نظيف ونسخة أمان تلقائية لقاعدة البيانات قبل الترقية (`AUD-72`):** عند وجود قاعدة `lab.db` أو `lab_store.json` مسبقاً في `%APPDATA%\@lab-manager\desktop\data`، يكشف تشغيل `Labryo LIMS` و`lab.db.lock` الحي ويطلب الإغلاق النظيف أولاً، ويرفض النسخ الممزق إذا بقي القفل حياً، ثم ينشئ نسخة أمان ذرّية `pre_update_<timestamp>_*` مع بيان `SHA-256` (`pre_update_<timestamp>_manifest.json`) متوافق 100% مع `recoveryService.js` قبل إطلاق `NSIS`.
4. **وضع `USB` الأوفلاين بلا تخطٍّ صامت (`AUD-08`):** يتحقق تلقائياً من `.sha256` المرافق أو من بصمة `latest.json` الرسمية المطابقة لنفس الإصدار؛ وعند غياب كليهما لا يتخطى التحقق صامتاً بل يوقف التشغيل في وضع `CLI` (`--verify-offline`) ويعرض تحذيراً أمنياً صريحاً بالواجهة الرسومية (خياره الافتراضي الرفض).

## أمر البناء

```bash
node tools/smart-installer/build-smart-installer.js
```

ينتج الملفات التالية:
- `apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe`
- `apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe.sha256`

## أوضاع الفحص والاختبار البرمجي (`CLI`)

- `--inspect-json [--usb-dir=<dir>] [--manifest-url=<url>] [--check-online]` — طباعة خصائص الجهاز الحالي والقناة والوضع بصيغة `JSON`.
- `--test-decision --os-major=X --os-minor=Y --is64=true|false [--usb-dir=<dir>] [--verify-offline] [--check-online --manifest-url=<url>]` — اختبار حتمي لمصفوفة الأنظمة ووضع `USB` المحلي وسياسة `rollout`.
- `--test-verify-download --manifest-url=<url> [--os-major=X --is64=true|false] [--download-dir=<dir>] [--no-cache]` — اختبار التحميل وسياسة `rollout` وتقسية `ACL` والتحقق `SHA-256` تحت قفل `TOCTOU`.
- `--test-toctou-lock --target-file=<path> --expected-sha256=<hex>` — التحقق الحي على `Windows NTFS` من منع الكتابة والحذف المتزامن مع بقاء القراءة مسموحة تحت قفل `FileShare.Read`.
- `--test-pre-backup --data-dir=<dir> [--channel=<ch>] [--target-version=<ver>]` — اختبار حارس قفل `lab.db.lock` الحي والنسخ الاحتياطي الذري `pre_update_*` المتوافق مع `recoveryService.js`.

</div>
