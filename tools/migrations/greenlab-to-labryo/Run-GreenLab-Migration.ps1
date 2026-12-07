<#
.SYNOPSIS
  Portable Green Lab System (.accdb / .zip) -> Labryo LIMS (Windows 10/11 64-bit) Migration Runner.

.DESCRIPTION
  Runs identically on ANY Windows 10/11 64-bit PC with Labryo LIMS installed.
  Requires NO Node.js, NO Microsoft Access, and NO external packages.
  Uses Labryo's own installed Electron runtime (ELECTRON_RUN_AS_NODE=1) and bundled Prisma engine.

.EXAMPLE
  .\Run-GreenLab-Migration.ps1 -Source "C:\path\to\lab_database.accdb" -DryRun
  .\Run-GreenLab-Migration.ps1 -Source "C:\path\to\backup.zip"
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Source,

  [string]$InstallDir = "",
  [string]$DataDir = "",
  [switch]$DryRun,
  [switch]$NoRestart
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Resolve-LabryoInstallDir([string]$ExplicitDir) {
  $candidates = @()
  if ($ExplicitDir) { $candidates += $ExplicitDir }
  $candidates += @(
    (Join-Path $env:ProgramFiles "@lab-managerdesktop"),
    (Join-Path $env:LOCALAPPDATA "Programs\@lab-managerdesktop"),
    (Join-Path ${env:ProgramFiles(x86)} "@lab-managerdesktop")
  )
  foreach ($dir in $candidates) {
    if (-not $dir -or -not (Test-Path $dir)) { continue }
    $prismaPath = Join-Path $dir "resources\engine\standalone\node_modules\@prisma\client"
    if (Test-Path $prismaPath) {
      $exe = Get-ChildItem -Path $dir -Filter "*.exe" -File |
        Where-Object { $_.Name -notlike "Uninstall*" -and $_.Name -notlike "elevate*" } |
        Select-Object -First 1
      if ($exe) {
        return @{
          InstallDir = $dir
          ExePath    = $exe.FullName
          PrismaPath = $prismaPath
        }
      }
    }
  }
  throw "Could not find an installed 64-bit Labryo LIMS application. Pass -InstallDir explicitly if installed in a custom path."
}

function Resolve-LabryoDataDir([string]$ExplicitDataDir) {
  $candidates = @()
  if ($ExplicitDataDir) { $candidates += $ExplicitDataDir }
  $candidates += @(
    (Join-Path $env:APPDATA "@lab-manager\desktop\data"),
    (Join-Path $env:APPDATA "lab-manager-desktop\data")
  )
  foreach ($dir in $candidates) {
    if ($dir -and (Test-Path (Join-Path $dir "lab.db"))) {
      return $dir
    }
  }
  throw "Could not find Labryo lab.db under %APPDATA%\@lab-manager\desktop\data. Open Labryo once first or pass -DataDir."
}

function Stop-LabryoSafely([string]$InstallDirPath) {
  # Try graceful internal shutdown first if running
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Path -and $_.Path.StartsWith($InstallDirPath, [System.StringComparison]::OrdinalIgnoreCase)
  }
  if (-not $procs) { return $false }

  Write-Host "[*] Stopping running Labryo LIMS processes gracefully..." -ForegroundColor Yellow
  foreach ($p in $procs) {
    try { $null = $p.CloseMainWindow() } catch {}
  }
  Start-Sleep -Seconds 3

  $remaining = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Path -and $_.Path.StartsWith($InstallDirPath, [System.StringComparison]::OrdinalIgnoreCase)
  }
  if ($remaining) {
    foreach ($p in $remaining) {
      try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
    }
    Start-Sleep -Seconds 2
  }
  return $true
}

# 1. Resolve paths
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$bundlePath = Join-Path $scriptDir "migrate-greenlab.cjs"
if (-not (Test-Path $bundlePath)) {
  throw "Migration bundle not found: $bundlePath"
}

$resolvedSource = (Resolve-Path $Source).Path
if (Test-Path -Path $resolvedSource -PathType Container) {
  $foundInDir = Get-ChildItem -Path $resolvedSource -File |
    Where-Object { $_.Extension -in ".accdb", ".zip" } |
    Sort-Object { if ($_.Extension -eq ".accdb") { 0 } else { 1 } } |
    Select-Object -First 1
  if (-not $foundInDir) {
    throw "No .accdb or .zip file found inside folder: $resolvedSource"
  }
  $resolvedSource = $foundInDir.FullName
}
$labryo = Resolve-LabryoInstallDir $InstallDir
$resolvedDataDir = Resolve-LabryoDataDir $DataDir
$liveDbPath = Join-Path $resolvedDataDir "lab.db"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Labryo LIMS - Portable Green Lab System Migration Tool" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "Install Dir : $($labryo.InstallDir)"
Write-Host "Data Dir    : $resolvedDataDir"
Write-Host "Source File : $resolvedSource"
Write-Host "Mode        : $(if ($DryRun) { 'DRY-RUN (Isolated Copy - Live DB Untouched)' } else { 'LIVE APPLY (With Automatic Safety Backup)' })"
Write-Host ""

# 2. If source is a .zip archive, extract .accdb into an isolated temp folder
$tempWorkDir = Join-Path ([System.IO.Path]::GetTempPath()) ("labryo_greenlab_mig_" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $tempWorkDir -Force | Out-Null

$accdbPath = $resolvedSource
$wasRunning = $false
$targetDbPath = $liveDbPath
$backupDir = ""

try {
  if ($resolvedSource.ToLower().EndsWith(".zip")) {
    Write-Host "[*] Extracting .accdb from ZIP archive..." -ForegroundColor Cyan
    $extractDir = Join-Path $tempWorkDir "zip"
    Expand-Archive -Path $resolvedSource -DestinationPath $extractDir -Force
    $foundAccdb = Get-ChildItem -Path $extractDir -Recurse -File -Filter "*.accdb" | Select-Object -First 1
    if (-not $foundAccdb) {
      throw "No .accdb file found inside ZIP archive: $resolvedSource"
    }
    $accdbPath = $foundAccdb.FullName
    Write-Host "    Found: $($foundAccdb.Name) ($([Math]::Round($foundAccdb.Length / 1MB, 2)) MB)"
  }

  $timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
  $reportPath = Join-Path $resolvedDataDir "backups\greenlab_migration_report_$timestamp.json"
  New-Item -ItemType Directory -Path (Split-Path -Parent $reportPath) -Force | Out-Null

  if ($DryRun) {
    # Copy live DB (and WAL/SHM if present) into temp dir for 100% isolated testing
    $targetDbPath = Join-Path $tempWorkDir "lab_test_copy.db"
    Copy-Item -Path $liveDbPath -Destination $targetDbPath -Force
    foreach ($ext in @("-wal", "-shm")) {
      $side = "$liveDbPath$ext"
      if (Test-Path $side) { Copy-Item -Path $side -Destination "$targetDbPath$ext" -Force }
    }
    $reportPath = Join-Path $tempWorkDir "dryrun_report.json"
  } else {
    # Stop Labryo cleanly before touching live SQLite files
    $wasRunning = Stop-LabryoSafely $labryo.InstallDir

    # Take full safety backup of live DB before any write
    $backupDir = Join-Path $resolvedDataDir "backups\pre_greenlab_migration_$timestamp"
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    Write-Host "[*] Creating safety backup in: $backupDir" -ForegroundColor Green
    foreach ($fname in @("lab.db", "lab.db-wal", "lab.db-shm", "config_lock_snapshot.json")) {
      $srcFile = Join-Path $resolvedDataDir $fname
      if (Test-Path $srcFile) {
        Copy-Item -Path $srcFile -Destination (Join-Path $backupDir $fname) -Force
      }
    }
  }

  # 3. Execute bundled migration engine using Labryo's own Electron binary as Node.js
  $outLog = Join-Path $tempWorkDir "stdout.log"
  $errLog = Join-Path $tempWorkDir "stderr.log"

  $argList = @(
    "`"$bundlePath`"",
    "--source", "`"$accdbPath`"",
    "--db", "`"$targetDbPath`"",
    "--prisma", "`"$($labryo.PrismaPath)`"",
    "--report", "`"$reportPath`""
  )
  # Note: In DryRun we actually execute the full SQLite transaction against the isolated copy
  # so we verify 100% of SQL constraints, FTS5 rebuild, and PRAGMA quick_check without touching live DB!

  $prevElectronNode = $env:ELECTRON_RUN_AS_NODE
  $env:ELECTRON_RUN_AS_NODE = "1"
  try {
    Write-Host "[*] Running migration engine via Labryo runtime..." -ForegroundColor Cyan
    $proc = Start-Process -FilePath $labryo.ExePath `
      -ArgumentList ($argList -join " ") `
      -NoNewWindow -Wait -PassThru `
      -RedirectStandardOutput $outLog `
      -RedirectStandardError $errLog
  } finally {
    if ($null -eq $prevElectronNode) {
      Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    } else {
      $env:ELECTRON_RUN_AS_NODE = $prevElectronNode
    }
  }

  if (Test-Path $outLog) {
    Get-Content -Path $outLog -Encoding UTF8 | ForEach-Object { Write-Host $_ }
  }
  if (Test-Path $errLog) {
    $errContent = Get-Content -Path $errLog -Raw -Encoding UTF8
    if ($errContent -and $errContent.Trim().Length -gt 0) {
      Write-Host "--- STDERR ---" -ForegroundColor Red
      Write-Host $errContent -ForegroundColor Red
    }
  }

  if ($proc.ExitCode -ne 0) {
    if (-not $DryRun -and $backupDir) {
      Write-Host "[!] Migration failed (ExitCode $($proc.ExitCode)). Your safety backup is intact at: $backupDir" -ForegroundColor Red
    }
    exit $proc.ExitCode
  }

  if (-not $DryRun) {
    # Remove stale file-side ConfigLock snapshot so Labryo captures fresh snapshot with migrated Normal Ranges on boot
    $cfgLockFile = Join-Path $resolvedDataDir "config_lock_snapshot.json"
    if (Test-Path $cfgLockFile) {
      Remove-Item -Path $cfgLockFile -Force -ErrorAction SilentlyContinue
    }
    Write-Host ""
    Write-Host "[OK] Live migration succeeded!" -ForegroundColor Green
    Write-Host "     Safety backup saved at : $backupDir" -ForegroundColor Green
    Write-Host "     Migration report saved : $reportPath" -ForegroundColor Green

    if (-not $NoRestart) {
      Write-Host "[*] Restarting Labryo LIMS..." -ForegroundColor Cyan
      Start-Process -FilePath $labryo.ExePath
    }
  } else {
    Write-Host ""
    Write-Host "[OK] DRY-RUN on isolated copy succeeded 100%! Live lab.db was NOT modified." -ForegroundColor Green
  }
} finally {
  try { Remove-Item -Path $tempWorkDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
}
