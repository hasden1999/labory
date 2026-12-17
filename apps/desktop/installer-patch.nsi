; ==============================================================================
; Labryo LIMS - Lightweight Atomic Patch Installer (NSIS Unicode 3.x)
; Updates ONLY app.asar, app.asar.unpacked, and standalone web app layer
; inside the existing Labryo LIMS installation directory after strict
; `baseRuntimeHash` verification.
;
; Power-loss & Rollback Safety:
;   1. Verifies 64-bit Windows 10+ and exact base-runtime.json hash BEFORE
;      stopping services or touching any installed file.
;   2. Detects the real electron-builder install directory reliably
;      (default `$PROGRAMFILES64\@lab-managerdesktop`, `/D=<dir>`,
;      `HKLM/HKCU\SOFTWARE\939165ad-9c45-5906-a12c-e4586bfaffee`, and
;      Uninstall registry `InstallLocation` / `UninstallString` / `DisplayIcon`).
;   3. Extracts all new files to `$INSTDIR\resources\_patch_staging` first
;      (power loss during extraction leaves existing installation 100% intact).
;   4. Atomically swaps old -> `_patch_prev` and `_patch_staging` -> live paths
;      on the same NTFS volume; rolls back immediately if any rename fails.
;   5. Updates Windows Programs & Features `DisplayVersion` and relaunches app.
;   6. App cleans `_patch_prev` automatically after healthy `/ready` boot.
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

!define LABRYO_APP_GUID "939165ad-9c45-5906-a12c-e4586bfaffee"

Name "Labryo LIMS Patch ${PATCH_VERSION}"
OutFile "${OUT_FILE}"
RequestExecutionLevel admin
InstallDir "$PROGRAMFILES64\@lab-managerdesktop"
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
Var TestModeFlag
Var SwapFailed
Var DetectedFile

Function DetectInstallDir
  ; 1. If caller passed /D=<path> explicitly OR default `$PROGRAMFILES64\@lab-managerdesktop`
  ;    already contains the app, keep it immediately (0ms, zero PowerShell overhead).
  IfFileExists "$INSTDIR\resources\engine\base-runtime.json" doneDetect 0

  SetRegView 64

  ; 2. Direct native NSIS registry reads from electron-builder's canonical App GUID key
  ;    (100% Unicode/Arabic path safe, zero codepage conversion).
  ReadRegStr $0 HKLM "SOFTWARE\${LABRYO_APP_GUID}" "InstallLocation"
  ${If} $0 != ""
    IfFileExists "$0\resources\engine\base-runtime.json" 0 +3
      StrCpy $INSTDIR "$0"
      Goto doneDetect
  ${EndIf}

  ReadRegStr $0 HKCU "SOFTWARE\${LABRYO_APP_GUID}" "InstallLocation"
  ${If} $0 != ""
    IfFileExists "$0\resources\engine\base-runtime.json" 0 +3
      StrCpy $INSTDIR "$0"
      Goto doneDetect
  ${EndIf}

  ; 3. Direct native NSIS checks on well-known fallback install folders
  IfFileExists "$PROGRAMFILES64\@lab-managerdesktop\resources\engine\base-runtime.json" 0 +3
    StrCpy $INSTDIR "$PROGRAMFILES64\@lab-managerdesktop"
    Goto doneDetect

  IfFileExists "$PROGRAMFILES64\Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية\resources\engine\base-runtime.json" 0 +3
    StrCpy $INSTDIR "$PROGRAMFILES64\Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية"
    Goto doneDetect

  IfFileExists "$LOCALAPPDATA\Programs\@lab-managerdesktop\resources\engine\base-runtime.json" 0 +3
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\@lab-managerdesktop"
    Goto doneDetect

  ; 4. Deep Uninstall registry scan (supports custom user-selected install directories,
  ;    empty InstallLocation via UninstallString/DisplayIcon parsing, HKLM+WOW6432Node+HKCU).
  ;    Writes result as BOM-less UTF-16LE file so Arabic/Unicode paths are 100% lossless.
  InitPluginsDir
  StrCpy $DetectedFile "$PLUGINSDIR\detected_instdir.txt"
  Delete "$DetectedFile"
  System::Call 'Kernel32::SetEnvironmentVariable(t "LABRYO_PATCH_DETECT_OUT", t "$DetectedFile")'

  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$outFile = $$env:LABRYO_PATCH_DETECT_OUT; $$found = $$null; $$resolveDir = { param($$raw) if (-not $$raw) { return $$null }; $$s = $$raw.ToString().Trim(); if ($$s.StartsWith([char]34)) { $$idx = $$s.IndexOf([char]34, 1); if ($$idx -gt 1) { $$s = $$s.Substring(1, $$idx - 1) } } else { $$m = [Regex]::Match($$s, $\'^(.+?\.exe)\b$\', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase); if ($$m.Success) { $$s = $$m.Groups[1].Value } }; $$s = $$s.Trim([char]34).Split($\',$\')[0].Trim(); if (-not $$s) { return $$null }; try { if ($$s.EndsWith($\'.exe$\', [System.StringComparison]::OrdinalIgnoreCase)) { return (Split-Path -Parent $$s) }; return $$s } catch { return $$null } }; $$roots = @($\'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*$\', $\'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*$\', $\'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*$\'); foreach ($$root in $$roots) { $$items = Get-ItemProperty $$root -ErrorAction SilentlyContinue | Where-Object { ($$_.DisplayName -like $\'*Labryo LIMS*$\' -and $$_.DisplayName -notlike $\'*Client*$\' -and $$_.DisplayName -notlike $\'*Legacy*$\') -or $$_.PSChildName -eq $\'${LABRYO_APP_GUID}$\' -or $$_.PSChildName -like $\'*com.labryo.lims*$\' }; foreach ($$it in $$items) { $$cands = New-Object System.Collections.ArrayList; if ($$it.InstallLocation) { [void]$$cands.Add($$it.InstallLocation.ToString()) }; foreach ($$hive in @($\'HKLM:\SOFTWARE\$\', $\'HKCU:\SOFTWARE\$\')) { try { $$g = (Get-ItemProperty ($$hive + $$it.PSChildName) -ErrorAction SilentlyContinue).InstallLocation; if ($$g) { [void]$$cands.Add($$g.ToString()) } } catch {} }; $$uDir = & $$resolveDir $$it.UninstallString; if ($$uDir) { [void]$$cands.Add($$uDir) }; $$iDir = & $$resolveDir $$it.DisplayIcon; if ($$iDir) { [void]$$cands.Add($$iDir) }; foreach ($$c in $$cands) { $$clean = $$c.Trim().TrimEnd($\'\$\'); if ($$clean -and (Test-Path -LiteralPath (Join-Path $$clean $\'resources\engine\base-runtime.json$\'))) { $$found = $$clean; break } }; if ($$found) { break } }; if ($$found) { break } }; if ($$found -and $$outFile) { [System.IO.File]::WriteAllText($$outFile, $$found, (New-Object System.Text.UnicodeEncoding($$false, $$false))) }"'

  IfFileExists "$DetectedFile" 0 doneDetect
    ClearErrors
    FileOpen $2 "$DetectedFile" r
    IfErrors doneDetect
    FileReadUTF16LE $2 $0
    FileClose $2
    Delete "$DetectedFile"
    ${If} $0 != ""
      IfFileExists "$0\resources\engine\base-runtime.json" 0 doneDetect
        StrCpy $INSTDIR "$0"
    ${EndIf}

  doneDetect:
FunctionEnd

Function .onInit
  StrCpy $InstalledExeName "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"
  StrCpy $NoRunFlag "0"
  StrCpy $TestModeFlag "0"
  StrCpy $SwapFailed "0"

  ; Parse optional /NORUN and /TESTMODE flags (used by automated tests / CI)
  ${GetParameters} $R0
  ${GetOptions} $R0 "/NORUN" $R1
  ${IfNot} ${Errors}
    StrCpy $NoRunFlag "1"
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/TESTMODE" $R1
  ${IfNot} ${Errors}
    StrCpy $TestModeFlag "1"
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

  ; Export resolved install dir via Unicode process environment variable so PowerShell
  ; commands never suffer from quoting, `@`, `$`, or Arabic path corruption.
  System::Call 'Kernel32::SetEnvironmentVariable(t "LABRYO_PATCH_INSTDIR", t "$INSTDIR")'

  ; Strict baseRuntimeHash verification BEFORE stopping services or modifying any file
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $$p = Join-Path $$env:LABRYO_PATCH_INSTDIR $\'resources\engine\base-runtime.json$\'; $$j = Get-Content -LiteralPath $$p -Raw -Encoding UTF8 | ConvertFrom-Json; if ($$j.baseRuntimeHash -and $$j.baseRuntimeHash.ToString().Trim().ToLower() -eq $\'${REQUIRED_BASE_HASH}$\'.ToLower()) { exit 0 } else { exit 3 } } catch { exit 4 }"'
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
  System::Call 'Kernel32::SetEnvironmentVariable(t "LABRYO_PATCH_INSTDIR", t "$INSTDIR")'

  ; ----------------------------------------------------------------------------
  ; 1. Stop running Labryo LIMS processes and Windows services cleanly
  ; ----------------------------------------------------------------------------
  ${If} $TestModeFlag == "0"
    DetailPrint "إغلاق العمليات والخدمات الجارية بأمان..."
    nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
    nsExec::Exec 'taskkill /F /T /IM "LabryoLIMS.exe"'
    nsExec::Exec 'taskkill /F /T /IM "Labryo.exe"'
    nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$dir = $$env:LABRYO_PATCH_INSTDIR.TrimEnd($\'\$\') + $\'\$\'; Get-Process -ErrorAction SilentlyContinue | Where-Object { try { $$_.Path -and $$_.Path.StartsWith($$dir, [System.StringComparison]::OrdinalIgnoreCase) } catch { $$false } } | Stop-Process -Force -ErrorAction SilentlyContinue"'
    nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':8080\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[1] -Force -ErrorAction SilentlyContinue } }"'
    nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':(8085|8088|8090|8180|3080|3880)\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[2] -Force -ErrorAction SilentlyContinue } }"'
    nsExec::Exec 'powershell -NoProfile -Command "Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like $\'*\resources\engine\*$\' } | Stop-Process -Force -ErrorAction SilentlyContinue"'
    nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.Status -eq \"Running\" } | Stop-Service -Force -ErrorAction SilentlyContinue"'
    Sleep 1200
  ${EndIf}

  ; ----------------------------------------------------------------------------
  ; 2. Stage new files completely into `_patch_staging` FIRST (power-loss safe)
  ; ----------------------------------------------------------------------------
  DetailPrint "استخراج ملفات التحديث الخفيف (${PATCH_VERSION}) في منطقة التجهيز المؤقتة..."
  SetOutPath "$INSTDIR\resources"
  RMDir /r "$INSTDIR\resources\_patch_staging"
  CreateDirectory "$INSTDIR\resources\_patch_staging"
  SetOutPath "$INSTDIR\resources\_patch_staging"
  File /r "${STAGE_ROOT}\*.*"
  SetOutPath "$INSTDIR\resources"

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
      IfErrors swapRollback
    skipBackupPackages:
    Rename "$INSTDIR\resources\_patch_staging\standalone_root\packages" "$INSTDIR\resources\engine\standalone\packages"
    IfErrors swapRollback
  skipPromotePackages:

  ; Write pending-verification marker so main.js deletes `_patch_prev` after healthy `/ready` boot
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$m = @{ patchedVersion = $\'${PATCH_VERSION}$\'; baseRuntimeHash = $\'${REQUIRED_BASE_HASH}$\'; appliedAt = (Get-Date).ToUniversalTime().ToString($\'o$\') } | ConvertTo-Json; $$dst = Join-Path $$env:LABRYO_PATCH_INSTDIR $\'resources\_patch_pending.json$\'; [System.IO.File]::WriteAllText($$dst, $$m, (New-Object System.Text.UTF8Encoding($$false)))"'

  ; Clean staging directory
  RMDir /r "$INSTDIR\resources\_patch_staging"

  ; ----------------------------------------------------------------------------
  ; 4. Update Windows Programs & Features DisplayVersion to match PATCH_VERSION
  ; ----------------------------------------------------------------------------
  ${If} $TestModeFlag == "0"
    DetailPrint "تحديث رقم الإصدار (${PATCH_VERSION}) في سجل ويندوز..."
    nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$inst = $$env:LABRYO_PATCH_INSTDIR.TrimEnd($\'\$\').ToLower(); foreach ($$root in @($\'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*$\', $\'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*$\', $\'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*$\')) { Get-ItemProperty $$root -ErrorAction SilentlyContinue | ForEach-Object { $$loc = if ($$_.InstallLocation) { $$_.InstallLocation.ToString().TrimEnd($\'\$\').ToLower() } else { $\'$\' }; $$uninst = if ($$_.UninstallString) { $$_.UninstallString.ToString().ToLower() } else { $\'$\' }; $$icon = if ($$_.DisplayIcon) { $$_.DisplayIcon.ToString().ToLower() } else { $\'$\' }; $$matchesInst = ($$loc -eq $$inst) -or ($$uninst.Contains($$inst)) -or ($$icon.Contains($$inst)); $$matchesApp = ($$_.PSChildName -eq $\'${LABRYO_APP_GUID}$\') -or ($$_.DisplayName -like $\'*Labryo LIMS*$\' -and $$_.DisplayName -notlike $\'*Client*$\' -and $$_.DisplayName -notlike $\'*Legacy*$\'); if ($$matchesInst -or $$matchesApp) { Set-ItemProperty -LiteralPath $$_.PSPath -Name DisplayVersion -Value $\'${PATCH_VERSION}$\' -ErrorAction SilentlyContinue; if ($$_.DisplayName -match $\'\d+\.\d+\.\d+$\') { $$newDisp = [Regex]::Replace($$_.DisplayName, $\'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$\', $\'${PATCH_VERSION}$\'); Set-ItemProperty -LiteralPath $$_.PSPath -Name DisplayName -Value $$newDisp -ErrorAction SilentlyContinue } } } }"'

    ; ----------------------------------------------------------------------------
    ; 5. Restart active Windows services and relaunch Labryo LIMS
    ; ----------------------------------------------------------------------------
    DetailPrint "إعادة تشغيل الخدمات وتشغيل الإصدار ${PATCH_VERSION}..."
    nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.StartType -ne \"Disabled\" } | Start-Service -ErrorAction SilentlyContinue"'
  ${EndIf}

  ${If} $NoRunFlag == "0"
    IfFileExists "$INSTDIR\$InstalledExeName" 0 fallbackExeSearch
      Exec '"$INSTDIR\$InstalledExeName"'
      Goto skipLaunch
    fallbackExeSearch:
      nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Get-ChildItem -LiteralPath $$env:LABRYO_PATCH_INSTDIR -Filter $\'*Labryo*.exe$\' -File -ErrorAction SilentlyContinue | Where-Object { $$_.Name -notlike $\'Uninstall*$\' } | Select-Object -First 1 -ExpandProperty FullName; if ($$exe) { Start-Process -FilePath $$exe }"'
    skipLaunch:
  ${EndIf}
  Return

  stagingCorrupt:
    SetOutPath "$INSTDIR\resources"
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
    IfFileExists "$INSTDIR\resources\_patch_prev\packages\*.*" 0 rb8
      RMDir /r "$INSTDIR\resources\engine\standalone\packages"
      Rename "$INSTDIR\resources\_patch_prev\packages" "$INSTDIR\resources\engine\standalone\packages"
    rb8:
    SetOutPath "$INSTDIR\resources"
    RMDir /r "$INSTDIR\resources\_patch_staging"
    RMDir /r "$INSTDIR\resources\_patch_prev"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "تعذر استكمال التحديث الخفيف بسبب انشغال أحد الملفات، وتم استرجاع النسخة السابقة بأمان تام."
    ${EndIf}
    SetErrorLevel 20
    Abort
SectionEnd
