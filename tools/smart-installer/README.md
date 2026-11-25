<div dir="rtl" style="text-align: right; direction: rtl;">

# المثبّت الذكي لنظام `Labryo LIMS` (`Labryo-LIMS-Smart-Installer.exe`)

أداة تثبيت أصلية خفيفة جداً (`< 100 KB`) مبنية بلغة `C#` (.NET Framework 4.0 Client Profile، `/platform:x86`) تعمل مباشرة على كافة أنظمة **Windows 7 SP1 / 8 / 8.1 / 10 / 11** (بمعماريتي **32-bit** و**64-bit**) دون الحاجة لتحميل أي مكتبات تشغيل إضافية.

## آلية الاختيار الذكي

يفحص المثبّت نظام التشغيل الحقيقي عبر استدعاء `RtlGetVersion` من `ntdll.dll` (بدلاً من `Environment.OSVersion`) ومعمارية النظام الحقيقية (`Is64BitOperatingSystem` / `IsWow64Process`) مع الذاكرة `RAM` والمساحة الحرة على القرص `C:`:

| نظام التشغيل والمعمارية | القناة المختارة | النسخة المثبّتة |
| --- | --- | --- |
| Windows 10 / 11 (64-bit) (`Major >= 10 && Is64BitOS`) | `modern` | **النسخة الحديثة السريعة** (`Labryo.LIMS.Setup.<ver>.exe`) |
| Windows 7 / 8 / 8.1 أو أي نظام 32-bit (`Major < 10 || !Is64BitOS`) | `legacy` | **النسخة المتوافقة للأجهزة القديمة** (`Labryo.LIMS.Universal.Setup.<ver>.exe` / `Labryo_LIMS_v2_Universal_All_Windows_32-64bit_Setup.exe`) |

## وضعا العمل (أوفلاين USB ثم أونلاين GitHub Releases)

1. **وضع بدون إنترنت (`Offline USB`):** يفحص المجلد الذي يعمل منه المثبّت تلقائياً؛ فإذا وجد المثبّت المطابق لقناة الجهاز (يختار أعلى إصدار `semver` عند وجود أكثر من ملف)، يعرض رسالة `"تم العثور على ملف التثبيت المحلي (وضع بدون إنترنت)"`، ويتحقق من ملف `.sha256` المرافق إن وُجد، ثم يشغّله مباشرة.
2. **وضع عبر الإنترنت (`Online GitHub Releases`):** يفعّل بروتوكول `TLS 1.2` صراحةً (لضمان عمل `HTTPS` على Windows 7 SP1)، ويجلب `latest.json`، ويحمّل ملف القناة المناسبة إلى `%TEMP%\LabryoSmartInstaller\` مع شريط تقدم عربي حي (`MB / %`)، ويتحقق بشكل إلزامي من **بصمة `SHA-256` المطابقة تماماً** قبل التشغيل (ويحظر التشغيل ويحذف الملف فوراً عند أي تضارب).

## أمر البناء

```bash
node tools/smart-installer/build-smart-installer.js
```

ينتج الملفات التالية:
- `apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe`
- `apps/desktop/dist/Labryo-LIMS-Smart-Installer.exe.sha256`

## أوضاع الفحص والاختبار البرمجي (`CLI`)

- `--inspect-json` — طباعة خصائص الجهاز الحالي والقناة والوضع بصيغة `JSON` بدون فتح الواجهة الرسومية.
- `--test-decision --os-major=X --os-minor=Y --is64=true|false [--usb-dir=<dir>] [--verify-offline]` — اختبار حتمي لمصفوفة الأنظمة ووضع `USB` المحلي.
- `--test-verify-download --manifest-url=<url> [--os-major=X --is64=true|false] [--download-dir=<dir>] [--no-cache]` — اختبار التحميل والتحقق الأمني `SHA-256` عبر خادم محلي بدون تشغيل الملف المحمّل.

</div>
