; ==============================================================================
; Labryo LIMS - Lightweight Atomic Patch Installer (NSIS Unicode 3.x)
; Updates ONLY app.asar, app.asar.unpacked, and standalone web app layer
; inside C:\Program Files after strict `baseRuntimeHash` verification.
;
; Power-loss & Rollback Safety:
;   1. Verifies 64-bit Windows 10+ and exact base-runtime.json hash BEFORE
;      stopping services or touching any installed file.
;   2. Extracts all new files to `$INSTDIR\resources\_patch_staging` first
;      (power loss during extraction leaves existing installation 100% intact).
;   3. Atomically swaps old -> `_patch_prev` and `_patch_staging` -> live paths
;      on the same NTFS volume; rolls back immediately if any rename fails.
;   4. Updates Windows Programs & Features `DisplayVersion` and relaunches app.
;   5. App cleans `_patch_prev` automatically after healthy `/ready` boot.
; ==============================================================================

Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 32

!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifndef PATCH_VERSION
  !error "PATCH_VERSION must be defined via /DPATCH_VERSION=x.y.z"
!endif
!ifndef REQUIRED_BASE_HASH
  !error "REQUIRED_BASE_HASH must be defined via /DREQUIRED_BASE_HASH=<sha256>"
!endif
!ifndef STAGE_ROOT
  !error "STAGE_ROOT must be defined via /DSTAGE_ROOT=<path>"
!endif
!ifndef OUT_FILE
  !error "OUT_FILE must be defined via /DOUT_FILE=<path>"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "assets\app.ico"
!endif
!ifndef VI_VERSION
  !define VI_VERSION "${PATCH_VERSION}.0"
!endif

Name "Labryo LIMS Patch ${PATCH_VERSION}"
OutFile "${OUT_FILE}"
RequestExecutionLevel admin
InstallDir "$PROGRAMFILES64\Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية"
ShowInstDetails show
AutoCloseWindow true

VIProductVersion "${VI_VERSION}"
VIAddVersionKey "ProductName" "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية"
VIAddVersionKey "FileDescription" "Labryo LIMS Lightweight Patch Updater (${PATCH_VERSION})"
VIAddVersionKey "FileVersion" "${PATCH_VERSION}"
VIAddVersionKey "ProductVersion" "${PATCH_VERSION}"
VIAddVersionKey "CompanyName" "Labryo Clinical Systems"
VIAddVersionKey "LegalCopyright" "Copyright (C) Labryo Clinical Systems"

!define MUI_ICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

Var InstalledExeName
Var NoRunFlag
Var SwapFailed

Function DetectInstallDir
  ; If caller passed /D=<path> explicitly and it already contains the app, keep it.
  IfFileExists "$INSTDIR\resources\engine\base-runtime.json" doneDetect 0

  SetRegView 64
  StrCpy $0 ""
  ; Scan HKLM Uninstall keys for com.labryo.lims / Labryo LIMS InstallLocation
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$found = $$null; foreach ($$root in @(\"HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*\",\"HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*\")) { $$items = Get-ItemProperty $$root -ErrorAction SilentlyContinue | Where-Object { ($$_.DisplayName -like \"*Labryo LIMS*\" -and $$_.DisplayName -notlike \"*Client*\" -and $$_.DisplayName -notlike \"*Legacy*\") -or $$_.PSChildName -like \"*com.labryo.lims*\" }; foreach ($$it in $$items) { if ($$it.InstallLocation -and (Test-Path -LiteralPath (Join-Path $$it.InstallLocation \"resources\engine\base-runtime.json\"))) { $$found = $$it.InstallLocation.TrimEnd(\"\\\"); break } }; if ($$found) { break } }; if ($$found) { [Console]::Write($$found) }"'
  Pop $1
  Pop $0
  ${If} $1 == 0
  ${AndIf} $0 != ""
    StrCpy $INSTDIR "$0"
  ${EndIf}

  doneDetect:
FunctionEnd

Function .onInit
  StrCpy $InstalledExeName "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"
  StrCpy $NoRunFlag "0"
  StrCpy $SwapFailed "0"

  ; Parse optional /NORUN flag (used by automated tests / CI)
  ${GetParameters} $R0
  ${GetOptions} $R0 "/NORUN" $R1
  ${IfNot} ${Errors}
    StrCpy $NoRunFlag "1"
  ${EndIf}

  ${IfNot} ${RunningX64}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "عذراً، هذا التحديث الخفيف مخصص لأنظمة ويندوز 64-bit فقط."
    ${EndIf}
    SetErrorLevel 11
    Abort
  ${EndIf}

  ${IfNot} ${AtLeastWin10}
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "عذراً، هذا التحديث الخفيف يتطلب Windows 10 أو أحدث. يرجى استخدام المثبّت الكامل لنسختك."
    ${EndIf}
    SetErrorLevel 12
    Abort
  ${EndIf}

  Call DetectInstallDir

  ; Ensure target installation and immutable node_modules exist
  IfFileExists "$INSTDIR\resources\engine\standalone\node_modules\next\package.json" 0 missingInstall
  IfFileExists "$INSTDIR\resources\engine\base-runtime.json" 0 missingRuntimeManifest

  ; Strict baseRuntimeHash verification BEFORE stopping services or modifying any file
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $$j = Get-Content -LiteralPath \"$INSTDIR\resources\engine\base-runtime.json\" -Raw -Encoding UTF8 | ConvertFrom-Json; if ($$j.baseRuntimeHash -and $$j.baseRuntimeHash.ToString().Trim().ToLower() -eq \"${REQUIRED_BASE_HASH}\".ToLower()) { exit 0 } else { exit 3 } } catch { exit 4 }"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "يتطلب الإصدار ${PATCH_VERSION} تحديث المحرك الأساسي (Electron / المكتبات).$\r$\n$\r$\nسيتم تثبيت التحديث عبر المثبّت الكامل تلقائياً ولن تتأثر بيانات المختبر."
    ${EndIf}
    SetErrorLevel 10
    Abort
  ${EndIf}
  Return

  missingInstall:
  missingRuntimeManifest:
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "تعذر العثور على تثبيت مطابق لبرنامج Labryo LIMS في المسار:$\r$\n$INSTDIR$\r$\n$\r$\nيرجى استخدام المثبّت الكامل لتثبيت الإصدار ${PATCH_VERSION}."
    ${EndIf}
    SetErrorLevel 13
    Abort
FunctionEnd

Section "Apply Atomic Patch ${PATCH_VERSION}" SecPatch
  SetOutPath "$INSTDIR\resources"

  ; ----------------------------------------------------------------------------
  ; 1. Stop running Labryo LIMS processes and Windows services cleanly
  ; ----------------------------------------------------------------------------
  DetailPrint "إغلاق العمليات والخدمات الجارية بأمان..."
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /T /IM "LabryoLIMS.exe"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo.exe"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':8080\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[1] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':(8085|8088|8090|8180|3080|3880)\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[2] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like $\'*\resources\engine\*$\' } | Stop-Process -Force -ErrorAction SilentlyContinue"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.Status -eq \"Running\" } | Stop-Service -Force -ErrorAction SilentlyContinue"'
  Sleep 1000

  ; ----------------------------------------------------------------------------
  ; 2. Stage new files completely into `_patch_staging` FIRST (power-loss safe)
  ; ----------------------------------------------------------------------------
  DetailPrint "استخراج ملفات التحديث الخفيف (${PATCH_VERSION}) في منطقة التجهيز المؤقتة..."
  RMDir /r "$INSTDIR\resources\_patch_staging"
  CreateDirectory "$INSTDIR\resources\_patch_staging"
  SetOutPath "$INSTDIR\resources\_patch_staging"
  File /r "${STAGE_ROOT}\*.*"

  ; Sanity check critical staged artifacts before touching live files
  IfFileExists "$INSTDIR\resources\_patch_staging\app.asar" 0 stagingCorrupt
  IfFileExists "$INSTDIR\resources\_patch_staging\web\server.js" 0 stagingCorrupt

  ; ----------------------------------------------------------------------------
  ; 3. Atomic Same-Volume NTFS Swap (Live -> `_patch_prev`, Staging -> Live)
  ; ----------------------------------------------------------------------------
  DetailPrint "تبديل ملفات التطبيق ذرياً مع الاحتفاظ بنسخة استرجاع فورية..."
  RMDir /r "$INSTDIR\resources\_patch_prev"
  CreateDirectory "$INSTDIR\resources\_patch_prev"
  CreateDirectory "$INSTDIR\resources\_patch_prev\web"

  ClearErrors
  ; Move current live artifacts to `_patch_prev`
  Rename "$INSTDIR\resources\app.asar" "$INSTDIR\resources\_patch_prev\app.asar"
  IfErrors swapRollback

  IfFileExists "$INSTDIR\resources\app.asar.unpacked\*.*" 0 skipBackupUnpacked
    Rename "$INSTDIR\resources\app.asar.unpacked" "$INSTDIR\resources\_patch_prev\app.asar.unpacked"
    IfErrors swapRollback
  skipBackupUnpacked:

  IfFileExists "$INSTDIR\resources\engine\standalone\apps\web\.next\*.*" 0 skipBackupNext
    Rename "$INSTDIR\resources\engine\standalone\apps\web\.next" "$INSTDIR\resources\_patch_prev\web\.next"
    IfErrors swapRollback
  skipBackupNext:

  IfFileExists "$INSTDIR\resources\engine\standalone\apps\web\public\*.*" 0 skipBackupPublic
    Rename "$INSTDIR\resources\engine\standalone\apps\web\public" "$INSTDIR\resources\_patch_prev\web\public"
    IfErrors swapRollback
  skipBackupPublic:

  IfFileExists "$INSTDIR\resources\engine\standalone\apps\web\prisma\*.*" 0 skipBackupPrisma
    Rename "$INSTDIR\resources\engine\standalone\apps\web\prisma" "$INSTDIR\resources\_patch_prev\web\prisma"
    IfErrors swapRollback
  skipBackupPrisma:

  IfFileExists "$INSTDIR\resources\engine\standalone\apps\web\server.js" 0 skipBackupServerJs
    Rename "$INSTDIR\resources\engine\standalone\apps\web\server.js" "$INSTDIR\resources\_patch_prev\web\server.js"
    IfErrors swapRollback
  skipBackupServerJs:

  IfFileExists "$INSTDIR\resources\engine\standalone\apps\web\package.json" 0 skipBackupWebPkg
    Rename "$INSTDIR\resources\engine\standalone\apps\web\package.json" "$INSTDIR\resources\_patch_prev\web\package.json"
    IfErrors swapRollback
  skipBackupWebPkg:

  ; Move staged new artifacts into live locations
  Rename "$INSTDIR\resources\_patch_staging\app.asar" "$INSTDIR\resources\app.asar"
  IfErrors swapRollback

  IfFileExists "$INSTDIR\resources\_patch_staging\app.asar.unpacked\*.*" 0 skipPromoteUnpacked
    Rename "$INSTDIR\resources\_patch_staging\app.asar.unpacked" "$INSTDIR\resources\app.asar.unpacked"
    IfErrors swapRollback
  skipPromoteUnpacked:

  Rename "$INSTDIR\resources\_patch_staging\web\.next" "$INSTDIR\resources\engine\standalone\apps\web\.next"
  IfErrors swapRollback

  IfFileExists "$INSTDIR\resources\_patch_staging\web\public\*.*" 0 skipPromotePublic
    Rename "$INSTDIR\resources\_patch_staging\web\public" "$INSTDIR\resources\engine\standalone\apps\web\public"
    IfErrors swapRollback
  skipPromotePublic:

  IfFileExists "$INSTDIR\resources\_patch_staging\web\prisma\*.*" 0 skipPromotePrisma
    Rename "$INSTDIR\resources\_patch_staging\web\prisma" "$INSTDIR\resources\engine\standalone\apps\web\prisma"
    IfErrors swapRollback
  skipPromotePrisma:

  Rename "$INSTDIR\resources\_patch_staging\web\server.js" "$INSTDIR\resources\engine\standalone\apps\web\server.js"
  IfErrors swapRollback

  IfFileExists "$INSTDIR\resources\_patch_staging\web\package.json" 0 skipPromoteWebPkg
    Rename "$INSTDIR\resources\_patch_staging\web\package.json" "$INSTDIR\resources\engine\standalone\apps\web\package.json"
    IfErrors swapRollback
  skipPromoteWebPkg:

  ; Optional monorepo packages/ & root standalone package.json
  IfFileExists "$INSTDIR\resources\_patch_staging\standalone_root\package.json" 0 skipPromoteRootPkg
    CopyFiles /SILENT "$INSTDIR\resources\_patch_staging\standalone_root\package.json" "$INSTDIR\resources\engine\standalone\package.json"
  skipPromoteRootPkg:

  IfFileExists "$INSTDIR\resources\_patch_staging\standalone_root\packages\*.*" 0 skipPromotePackages
    IfFileExists "$INSTDIR\resources\engine\standalone\packages\*.*" 0 skipBackupPackages
      Rename "$INSTDIR\resources\engine\standalone\packages" "$INSTDIR\resources\_patch_prev\packages"
    skipBackupPackages:
    Rename "$INSTDIR\resources\_patch_staging\standalone_root\packages" "$INSTDIR\resources\engine\standalone\packages"
  skipPromotePackages:

  ; Write pending-verification marker so main.js deletes `_patch_prev` after healthy `/ready` boot
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$m = @{ patchedVersion = \"${PATCH_VERSION}\"; baseRuntimeHash = \"${REQUIRED_BASE_HASH}\"; appliedAt = (Get-Date).ToUniversalTime().ToString(\"o\") } | ConvertTo-Json; [System.IO.File]::WriteAllText(\"$INSTDIR\resources\_patch_pending.json\", $$m, (New-Object System.Text.UTF8Encoding($$false)))"'

  ; Clean staging directory
  RMDir /r "$INSTDIR\resources\_patch_staging"

  ; ----------------------------------------------------------------------------
  ; 4. Update Windows Programs & Features DisplayVersion to match PATCH_VERSION
  ; ----------------------------------------------------------------------------
  DetailPrint "تحديث رقم الإصدار (${PATCH_VERSION}) في سجل ويندوز..."
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$inst = \"$INSTDIR\".TrimEnd(\"\\\").ToLower(); foreach ($$root in @(\"HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*\",\"HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*\")) { Get-ItemProperty $$root -ErrorAction SilentlyContinue | ForEach-Object { $$loc = if ($$_.InstallLocation) { $$_.InstallLocation.ToString().TrimEnd(\"\\\").ToLower() } else { \"\" }; if ($$loc -eq $$inst -or ($$_.DisplayName -like \"*Labryo LIMS*\" -and $$_.DisplayName -notlike \"*Client*\" -and $$_.DisplayName -notlike \"*Legacy*\")) { Set-ItemProperty -LiteralPath $$_.PSPath -Name DisplayVersion -Value \"${PATCH_VERSION}\" -ErrorAction SilentlyContinue; if ($$_.DisplayName -match \"\d+\.\d+\.\d+\") { $$newDisp = [Regex]::Replace($$_.DisplayName, \"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\", \"${PATCH_VERSION}\"); Set-ItemProperty -LiteralPath $$_.PSPath -Name DisplayName -Value $$newDisp -ErrorAction SilentlyContinue } } } }"'

  ; ----------------------------------------------------------------------------
  ; 5. Restart active Windows services and relaunch Labryo LIMS
  ; ----------------------------------------------------------------------------
  DetailPrint "إعادة تشغيل الخدمات وتشغيل الإصدار ${PATCH_VERSION}..."
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.StartType -ne \"Disabled\" } | Start-Service -ErrorAction SilentlyContinue"'

  ${If} $NoRunFlag == "0"
    IfFileExists "$INSTDIR\$InstalledExeName" 0 skipLaunch
      Exec '"$INSTDIR\$InstalledExeName"'
    skipLaunch:
  ${EndIf}
  Return

  stagingCorrupt:
    RMDir /r "$INSTDIR\resources\_patch_staging"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "تعذر استخراج ملفات التحديث الخفيف بشكل سليم. لم يتم تعديل أي ملف في النظام."
    ${EndIf}
    SetErrorLevel 21
    Abort

  swapRollback:
    StrCpy $SwapFailed "1"
    DetailPrint "فشل تبديل أحد الملفات؛ جاري الاسترجاع الفوري للنسخة السابقة..."
    ; Restore any partially replaced targets cleanly from `_patch_prev`
    IfFileExists "$INSTDIR\resources\_patch_prev\app.asar" 0 rb1
      Delete "$INSTDIR\resources\app.asar"
      Rename "$INSTDIR\resources\_patch_prev\app.asar" "$INSTDIR\resources\app.asar"
    rb1:
    IfFileExists "$INSTDIR\resources\_patch_prev\app.asar.unpacked\*.*" 0 rb2
      RMDir /r "$INSTDIR\resources\app.asar.unpacked"
      Rename "$INSTDIR\resources\_patch_prev\app.asar.unpacked" "$INSTDIR\resources\app.asar.unpacked"
    rb2:
    IfFileExists "$INSTDIR\resources\_patch_prev\web\.next\*.*" 0 rb3
      RMDir /r "$INSTDIR\resources\engine\standalone\apps\web\.next"
      Rename "$INSTDIR\resources\_patch_prev\web\.next" "$INSTDIR\resources\engine\standalone\apps\web\.next"
    rb3:
    IfFileExists "$INSTDIR\resources\_patch_prev\web\public\*.*" 0 rb4
      RMDir /r "$INSTDIR\resources\engine\standalone\apps\web\public"
      Rename "$INSTDIR\resources\_patch_prev\web\public" "$INSTDIR\resources\engine\standalone\apps\web\public"
    rb4:
    IfFileExists "$INSTDIR\resources\_patch_prev\web\prisma\*.*" 0 rb5
      RMDir /r "$INSTDIR\resources\engine\standalone\apps\web\prisma"
      Rename "$INSTDIR\resources\_patch_prev\web\prisma" "$INSTDIR\resources\engine\standalone\apps\web\prisma"
    rb5:
    IfFileExists "$INSTDIR\resources\_patch_prev\web\server.js" 0 rb6
      Delete "$INSTDIR\resources\engine\standalone\apps\web\server.js"
      Rename "$INSTDIR\resources\_patch_prev\web\server.js" "$INSTDIR\resources\engine\standalone\apps\web\server.js"
    rb6:
    IfFileExists "$INSTDIR\resources\_patch_prev\web\package.json" 0 rb7
      Delete "$INSTDIR\resources\engine\standalone\apps\web\package.json"
      Rename "$INSTDIR\resources\_patch_prev\web\package.json" "$INSTDIR\resources\engine\standalone\apps\web\package.json"
    rb7:
    RMDir /r "$INSTDIR\resources\_patch_staging"
    RMDir /r "$INSTDIR\resources\_patch_prev"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "تعذر استكمال التحديث الخفيف بسبب انشغال أحد الملفات، وتم استرجاع النسخة السابقة بأمان تام."
    ${EndIf}
    SetErrorLevel 20
    Abort
SectionEnd
