@echo off
set "SCRIPT_PATH=%~f0"
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath $env:SCRIPT_PATH -Verb RunAs"
    exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = [System.IO.File]::ReadAllText($env:SCRIPT_PATH, [System.Text.Encoding]::UTF8); $m = '#===' + 'PS_START==='; $i = $s.IndexOf($m); if ($i -ge 0) { Invoke-Expression $s.Substring($i + $m.Length) }"
exit /b

#===PS_START===
$ErrorActionPreference = 'SilentlyContinue'

$stateDir   = Join-Path $env:ProgramData 'LabryoToggle'
$stateFile  = Join-Path $stateDir 'state.txt'
$utf8NoBom  = New-Object System.Text.UTF8Encoding($false)
$hiddenAttr = [System.IO.FileAttributes]::Hidden -bor [System.IO.FileAttributes]::System

$installDirs = @{}
$lnkFiles    = @{}
$menuDirs    = @{}
$savedLines  = @{}

function Has-Text($v) {
    return ($null -ne $v -and ([string]$v).Trim().Length -gt 0)
}

function Test-SafeAppDir([string]$path) {
    if (-not (Has-Text $path)) { return $false }
    $clean = $path.Trim().Trim('"').TrimEnd('\')
    if (-not (Test-Path -LiteralPath $clean -PathType Container)) { return $false }
    $blocked = @(
        'C:', 'C:\Windows', 'C:\Windows\System32',
        'C:\Program Files', 'C:\Program Files (x86)',
        $env:USERPROFILE, $env:LOCALAPPDATA, $env:APPDATA
    )
    foreach ($b in $blocked) {
        if ((Has-Text $b) -and $clean.Equals($b.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
    }
    return $true
}

# 1. Load any existing state (safe if clicked more than once)
if (Test-Path -LiteralPath $stateFile) {
    foreach ($line in [System.IO.File]::ReadAllLines($stateFile, [System.Text.Encoding]::UTF8)) {
        if (Has-Text $line) {
            $savedLines[$line.Trim()] = $true
        }
    }
}

# 2. Discover installation directories from standard locations
$baseRoots = @(
    'C:\Program Files',
    'C:\Program Files (x86)',
    (Join-Path $env:LOCALAPPDATA 'Programs')
)
foreach ($root in $baseRoots) {
    if ((Has-Text $root) -and (Test-Path -LiteralPath $root)) {
        Get-ChildItem -LiteralPath $root -Force | Where-Object {
            $_.PSIsContainer -and ($_.Name -like '*Labryo*' -or $_.Name -like '*لابريو*')
        } | ForEach-Object {
            if (Test-SafeAppDir $_.FullName) { $installDirs[$_.FullName] = $true }
        }
    }
}

# 3. Discover installation directories from Windows Uninstall Registry
$regPaths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($rp in $regPaths) {
    Get-ItemProperty -Path $rp | Where-Object {
        $_.DisplayName -like '*Labryo*' -or $_.DisplayName -like '*لابريو*'
    } | ForEach-Object {
        if ((Has-Text $_.InstallLocation) -and (Test-SafeAppDir $_.InstallLocation)) {
            $installDirs[$_.InstallLocation.Trim().Trim('"').TrimEnd('\')] = $true
        } elseif (Has-Text $_.UninstallString) {
            $u = ([string]$_.UninstallString).Trim()
            if ($u.StartsWith('"')) {
                $endIdx = $u.IndexOf('"', 1)
                if ($endIdx -gt 1) { $u = $u.Substring(1, $endIdx - 1) }
            } else {
                $u = ($u -split '\s+')[0]
            }
            $parent = Split-Path -Path $u -Parent
            if (Test-SafeAppDir $parent) { $installDirs[$parent] = $true }
        }
    }
}

# 4. Discover shortcuts (Desktop, Public Desktop, Start Menu, Taskbar)
$shortcutRoots = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('StartMenu'),
    [Environment]::GetFolderPath('CommonStartMenu'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
)

$wsh = New-Object -ComObject WScript.Shell
foreach ($sr in $shortcutRoots) {
    if ((Has-Text $sr) -and (Test-Path -LiteralPath $sr)) {
        Get-ChildItem -LiteralPath $sr -Filter '*.lnk' -Recurse -Force | Where-Object { -not $_.PSIsContainer } | ForEach-Object {
            $lnk = $_
            $matched = ($lnk.Name -like '*Labryo*' -or $lnk.Name -like '*لابريو*')
            $target = ''
            try {
                $sc = $wsh.CreateShortcut($lnk.FullName)
                $target = [string]$sc.TargetPath
            } catch {}

            if (-not $matched -and (Has-Text $target)) {
                if ($target -like '*Labryo*' -or $target -like '*لابريو*') {
                    $matched = $true
                } else {
                    foreach ($d in @($installDirs.Keys)) {
                        if ($target.StartsWith($d + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
                            $matched = $true
                            break
                        }
                    }
                }
            }

            if ($matched) {
                $lnkFiles[$lnk.FullName] = $true
                if (Has-Text $target) {
                    $tDir = Split-Path -Path $target -Parent
                    if (Test-SafeAppDir $tDir) { $installDirs[$tDir] = $true }
                }
            }
        }
    }
}

# Start Menu folders dedicated to Labryo
$menuRoots = @(
    [Environment]::GetFolderPath('StartMenu'),
    [Environment]::GetFolderPath('CommonStartMenu')
)
foreach ($mr in $menuRoots) {
    if ((Has-Text $mr) -and (Test-Path -LiteralPath $mr)) {
        Get-ChildItem -LiteralPath $mr -Recurse -Force | Where-Object {
            $_.PSIsContainer -and ($_.Name -like '*Labryo*' -or $_.Name -like '*لابريو*')
        } | ForEach-Object {
            $menuDirs[$_.FullName] = $true
        }
    }
}

# 5. Stop running Labryo Windows Services cleanly
foreach ($svcName in @('LabryoLIMS', 'LabryoService', 'LabManager')) {
    $svc = Get-Service -Name $svcName
    if ($svc -and $svc.Status -eq 'Running') {
        Stop-Service -Name $svcName -Force
        $savedLines["SVC|$svcName"] = $true
    }
}

# 6. Close Labryo processes gracefully first (protects SQLite WAL), then force if needed
$ignoredProcs = @('cmd', 'powershell', 'pwsh', 'conhost', 'explorer')
$procsToClose = @()
Get-Process | ForEach-Object {
    $p = $_
    if ($p.Id -eq $PID) { return }
    if ($ignoredProcs -contains $p.ProcessName) { return }
    $pPath = ''
    try { $pPath = [string]$p.Path } catch {}
    $isLabryo = ($p.ProcessName -like '*Labryo*' -or $p.ProcessName -like '*لابريو*')
    if (-not $isLabryo -and (Has-Text $pPath)) {
        foreach ($d in @($installDirs.Keys)) {
            if ($pPath.StartsWith($d + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
                $isLabryo = $true
                break
            }
        }
        if (-not $isLabryo -and $p.ProcessName -eq 'node' -and $pPath -like '*\resources\engine\*') {
            $isLabryo = $true
        }
    }
    if ($isLabryo) { $procsToClose += $p }
}

if ($procsToClose.Count -gt 0) {
    foreach ($p in $procsToClose) {
        try { [void]$p.CloseMainWindow() } catch {}
    }
    Start-Sleep -Seconds 3
    foreach ($p in $procsToClose) {
        try {
            if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
        } catch {}
    }
    Start-Sleep -Seconds 1
}

# 7. Freeze executable files (.exe -> .exe.frozen + Hidden/System) without deleting anything
$affectedCount = 0

foreach ($d in @($installDirs.Keys)) {
    Get-ChildItem -LiteralPath $d -Filter '*.exe' -Force | Where-Object {
        (-not $_.PSIsContainer) -and ($_.Name -notlike 'Uninstall*') -and ($_.Name -notlike 'unins*')
    } | ForEach-Object {
        $origPath   = $_.FullName
        $frozenPath = $origPath + '.frozen'
        if (-not (Test-Path -LiteralPath $frozenPath)) {
            Rename-Item -LiteralPath $origPath -NewName ($_.Name + '.frozen') -Force
        }
        if (Test-Path -LiteralPath $frozenPath) {
            $item = Get-Item -LiteralPath $frozenPath -Force
            $item.Attributes = $item.Attributes -bor $hiddenAttr
            $savedLines["EXE|$origPath"] = $true
            $affectedCount++
        }
    }
}

# 8. Hide shortcuts (.lnk) and Start Menu folders
foreach ($lnkPath in @($lnkFiles.Keys)) {
    if (Test-Path -LiteralPath $lnkPath) {
        $item = Get-Item -LiteralPath $lnkPath -Force
        $item.Attributes = $item.Attributes -bor $hiddenAttr
        $savedLines["LNK|$lnkPath"] = $true
        $affectedCount++
    }
}

foreach ($dirPath in @($menuDirs.Keys)) {
    if (Test-Path -LiteralPath $dirPath) {
        $item = Get-Item -LiteralPath $dirPath -Force
        $item.Attributes = $item.Attributes -bor $hiddenAttr
        $savedLines["DIR|$dirPath"] = $true
    }
}

# 9. Persist state file safely
if ($savedLines.Count -gt 0) {
    if (-not (Test-Path -LiteralPath $stateDir)) {
        New-Item -Path $stateDir -ItemType Directory -Force | Out-Null
    }
    $dirItem = Get-Item -LiteralPath $stateDir -Force
    $dirItem.Attributes = $dirItem.Attributes -bor $hiddenAttr
    [string[]]$outLines = @($savedLines.Keys)
    [System.IO.File]::WriteAllLines($stateFile, $outLines, $utf8NoBom)
}

# 10. Refresh Windows desktop icons immediately
try {
    Add-Type -Namespace LabryoShell -Name Native -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);'
    [LabryoShell.Native]::SHChangeNotify(0x8000000, 0x0, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}

# 11. Notify lab owner in Arabic
Add-Type -AssemblyName System.Windows.Forms
$rtlOpts = [System.Windows.Forms.MessageBoxOptions]::RightAlign -bor [System.Windows.Forms.MessageBoxOptions]::RtlReading
if ($affectedCount -gt 0 -or $savedLines.Count -gt 0) {
    [System.Windows.Forms.MessageBox]::Show(
        "تم إخفاء أيقونة برنامج Labryo LIMS وتجميده مؤقتاً بنجاح.`r`n`r`nبيانات المختبر محفوظة بأمان تام، ولإعادة فتح البرنامج اضغط على ملف الإظهار (2_Show_Labryo.bat).",
        "تم الإخفاء والتجميد",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Information,
        [System.Windows.Forms.MessageBoxDefaultButton]::Button1,
        $rtlOpts
    ) | Out-Null
} else {
    [System.Windows.Forms.MessageBox]::Show(
        "لم يتم العثور على برنامج Labryo LIMS مثبّتاً على هذا الجهاز.",
        "تنبيه",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Warning,
        [System.Windows.Forms.MessageBoxDefaultButton]::Button1,
        $rtlOpts
    ) | Out-Null
}
