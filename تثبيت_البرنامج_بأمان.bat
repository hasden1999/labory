@echo off
chcp 65001 >nul
title مثبت برنامج Labryo LIMS - التثبيت الآمن

echo ========================================================================
echo   نظام إدارة المختبرات الطبية والسريرية (Labryo LIMS)
echo   أداة الإطلاق والتثبيت الآمن المباشر (Safe Installer Launcher)
echo ========================================================================
echo.
echo [1/2] جاري فك حظر ملفات التثبيت وإزالة قيود الحماية من التحميل (Unblocking)...

powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Filter '*.exe' | ForEach-Object { Unblock-File -Path $_.FullName -ErrorAction SilentlyContinue }"

echo.
echo [2/2] جاري البحث عن ملف التثبيت وتشغيله...

set "INSTALLER="
for %%F in ("%~dp0Labryo*.exe") do (
    set "INSTALLER=%%~nxF"
    goto :Found
)
for %%F in ("%~dp0*Setup*.exe") do (
    set "INSTALLER=%%~nxF"
    goto :Found
)
for %%F in ("%~dp0*.exe") do (
    if not "%%~nxF"=="Uninstall.exe" (
        set "INSTALLER=%%~nxF"
        goto :Found
    )
)

:Found
if defined INSTALLER (
    echo ✅ تم العثور على مثبت البرنامج: %INSTALLER%
    echo 🚀 جاري بدء التثبيت الآن...
    echo.
    echo ------------------------------------------------------------------------
    echo 💡 تنبيه هام لمستخدمي Windows 10 و Windows 11:
    echo    إذا ظهرت لك شاشة زرقاء تحمل عنوان "Windows protected your PC":
    echo    1. انقر على: "مزيد من المعلومات" (More info)
    echo    2. انقر على: "تشغيل على أية حال" (Run anyway)
    echo ------------------------------------------------------------------------
    start "" "%~dp0%INSTALLER%"
) else (
    echo ❌ لم يتم العثور على ملف التثبيت (.exe) في هذا المجلد!
    echo يرجى التأكد من وضع هذا الملف بجانب ملف تثبيت Labryo LIMS Setup.
    pause
)

exit /b 0
