@echo off
chcp 65001 >nul
setlocal

if "%~1"=="" (
  echo ============================================================
  echo   Labryo LIMS - Green Lab System Migration Tool (Win 10 64-bit)
  echo ============================================================
  echo.
  echo Usage:
  echo   Run_Migration.bat "C:\path\to\lab_database.accdb"
  echo   Run_Migration.bat "C:\path\to\backup.zip"
  echo   Run_Migration.bat "C:\path\to\lab_database.accdb" -DryRun
  echo.
  echo Or drag and drop the .accdb or .zip file onto Run_Migration.bat.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Run-GreenLab-Migration.ps1" -Source "%~1" %2 %3 %4
set ERR=%ERRORLEVEL%
echo.
if %ERR%==0 (
  echo [DONE] Migration finished successfully.
) else (
  echo [ERROR] Migration exited with code %ERR%.
)
pause
exit /b %ERR%
