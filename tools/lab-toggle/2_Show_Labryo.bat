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
$hiddenAttr = [System.IO.FileAttributes]::Hidden -bor [System.IO.FileAttributes]::System

$exeOrigPaths = @{}
$lnkPaths     = @{}
$dirPaths     = @{}
$svcNames     = @{}

function Has-Text($v) {
    return ($null -ne $v -and ([string]$v).Trim().Length -gt 0)
}

# 1. Load saved state file (handles custom install paths accurately)
if (Test-Path -LiteralPath $stateFile) {
    foreach ($line in [System.IO.File]::ReadAllLines($stateFile, [System.Text.Encoding]::UTF8)) {
        if (-not (Has-Text $line)) { continue }
        $idx = $line.IndexOf('|')
        if ($idx -le 0) { continue }
        $kind = $line.Substring(0, $idx).Trim()
        $val  = $line.Substring($idx + 1).Trim()
        if (-not (Has-Text $val)) { continue }
        switch ($kind) {
            'EXE' { $exeOrigPaths[$val] = $true }
            'LNK' { $lnkPaths[$val] = $true }
            'DIR' { $dirPaths[$val] = $true }
            'SVC' { $svcNames[$val] = $true }
        }
    }
}

# 2. Fallback scan in standard directories & Uninstall Registry (in case state file is missing)
$scanDirs = @{}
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
            $scanDirs[$_.FullName] = $true
        }
    }
}

$regPaths = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($rp in $regPaths) {
    Get-ItemProperty -Path $rp | Where-Object {
        $_.DisplayName -like '*Labryo*' -or $_.DisplayName -like '*لابريو*'
    } | ForEach-Object {
        if ((Has-Text $_.InstallLocation) -and (Test-Path -LiteralPath $_.InstallLocation)) {
            $scanDirs[$_.InstallLocation.Trim().Trim('"').TrimEnd('\')] = $true
        }
    }
}

foreach ($d in @($scanDirs.Keys)) {
    Get-ChildItem -LiteralPath $d -Filter '*.exe.frozen' -Force | Where-Object { -not $_.PSIsContainer } | ForEach-Object {
        $orig = $_.FullName.Substring(0, $_.FullName.Length - 7)
        $exeOrigPaths[$orig] = $true
    }
}

$shortcutRoots = @(
    [Environment]::GetFolderPath('Desktop'),
    [Environment]::GetFolderPath('CommonDesktopDirectory'),
    [Environment]::GetFolderPath('StartMenu'),
    [Environment]::GetFolderPath('CommonStartMenu'),
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
)
foreach ($sr in $shortcutRoots) {
    if ((Has-Text $sr) -and (Test-Path -LiteralPath $sr)) {
        Get-ChildItem -LiteralPath $sr -Filter '*.lnk' -Recurse -Force | Where-Object {
            (-not $_.PSIsContainer) -and ($_.Name -like '*Labryo*' -or $_.Name -like '*لابريو*')
        } | ForEach-Object {
            $lnkPaths[$_.FullName] = $true
        }
    }
}

foreach ($mr in @([Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'))) {
    if ((Has-Text $mr) -and (Test-Path -LiteralPath $mr)) {
        Get-ChildItem -LiteralPath $mr -Recurse -Force | Where-Object {
            $_.PSIsContainer -and ($_.Name -like '*Labryo*' -or $_.Name -like '*لابريو*')
        } | ForEach-Object {
            $dirPaths[$_.FullName] = $true
        }
    }
}

# 3. Restore frozen executables (.exe.frozen -> .exe)
$restoredCount   = 0
$remainingFrozen = 0

foreach ($origPath in @($exeOrigPaths.Keys)) {
    $frozenPath = $origPath + '.frozen'
    if (Test-Path -LiteralPath $frozenPath) {
        $item = Get-Item -LiteralPath $frozenPath -Force
        $item.Attributes = $item.Attributes -band (-bnot $hiddenAttr)
        $origName = Split-Path -Path $origPath -Leaf
        Rename-Item -LiteralPath $frozenPath -NewName $origName -Force
        if (Test-Path -LiteralPath $origPath) {
            $restoredCount++
        } else {
            $remainingFrozen++
        }
    } elseif (Test-Path -LiteralPath $origPath) {
        $item = Get-Item -LiteralPath $origPath -Force
        $item.Attributes = $item.Attributes -band (-bnot $hiddenAttr)
    }
}

# 4. Unhide Start Menu folders and shortcuts (.lnk)
foreach ($dirPath in @($dirPaths.Keys)) {
    if (Test-Path -LiteralPath $dirPath) {
        $item = Get-Item -LiteralPath $dirPath -Force
        $item.Attributes = $item.Attributes -band (-bnot $hiddenAttr)
    }
}

foreach ($lnkPath in @($lnkPaths.Keys)) {
    if (Test-Path -LiteralPath $lnkPath) {
        $item = Get-Item -LiteralPath $lnkPath -Force
        $item.Attributes = $item.Attributes -band (-bnot $hiddenAttr)
        $restoredCount++
    }
}

# 5. Restart any Windows Services that were stopped during hide
foreach ($svcName in @($svcNames.Keys)) {
    $svc = Get-Service -Name $svcName
    if ($svc -and $svc.Status -ne 'Running') {
        Start-Service -Name $svcName
    }
}

# 6. Clean up state file once everything is restored
if ($remainingFrozen -eq 0 -and (Test-Path -LiteralPath $stateFile)) {
    Remove-Item -LiteralPath $stateFile -Force
}

# 7. Refresh Windows desktop icons immediately
try {
    Add-Type -Namespace LabryoShell -Name Native -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);'
    [LabryoShell.Native]::SHChangeNotify(0x8000000, 0x0, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}

# 8. Notify lab owner in Arabic
Add-Type -AssemblyName System.Windows.Forms
$rtlOpts = [System.Windows.Forms.MessageBoxOptions]::RightAlign -bor [System.Windows.Forms.MessageBoxOptions]::RtlReading
if ($restoredCount -gt 0) {
    [System.Windows.Forms.MessageBox]::Show(
        "تم إظهار أيقونة برنامج Labryo LIMS وإعادة تفعيله بنجاح.`r`n`r`nيمكنك الآن تشغيل البرنامج كالمعتاد من سطح المكتب.",
        "تم الإظهار والتفعيل",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Information,
        [System.Windows.Forms.MessageBoxDefaultButton]::Button1,
        $rtlOpts
    ) | Out-Null
} else {
    [System.Windows.Forms.MessageBox]::Show(
        "البرنامج ظاهر ومفعّل بالفعل، أو لم يتم العثور على ملفات مجمّدة على هذا الجهاز.",
        "معلومة",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Information,
        [System.Windows.Forms.MessageBoxDefaultButton]::Button1,
        $rtlOpts
    ) | Out-Null
}
