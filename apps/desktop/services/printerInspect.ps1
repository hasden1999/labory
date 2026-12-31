# ==============================================================================
# Labryo LIMS - Read-Only Windows Printer Configuration Inspector
#
# Compatible with Windows 7 SP1 through Windows 11 (PowerShell 2.0+ / 5.1+,
# .NET 2.0-4.8, zero external dependencies, ZERO PHI).
#
# Reads active paper size, orientation, DPI, and hard margins directly from
# System.Drawing.Printing.PrinterSettings so Labryo can warn labs immediately
# if Windows driver settings (e.g. 100x150mm) mismatch the configured label size.
# ==============================================================================
param(
    [string]$PrinterName = ""
)

$ErrorActionPreference = 'Stop'

try {
    $OutputEncoding = [System.Text.Encoding]::UTF8
    if ([Console]::OutputEncoding -ne $null) {
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    }
} catch {}

function Escape-JsonString {
    param([string]$Value)
    if ($null -eq $Value) { return "" }
    $sb = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt $Value.Length; $i++) {
        $ch = $Value[$i]
        $code = [int][char]$ch
        if ($ch -eq '\') { [void]$sb.Append('\\') }
        elseif ($ch -eq '"') { [void]$sb.Append('\"') }
        elseif ($code -eq 8) { [void]$sb.Append('\b') }
        elseif ($code -eq 12) { [void]$sb.Append('\f') }
        elseif ($code -eq 10) { [void]$sb.Append('\n') }
        elseif ($code -eq 13) { [void]$sb.Append('\r') }
        elseif ($code -eq 9) { [void]$sb.Append('\t') }
        elseif ($code -lt 32 -or $code -gt 127) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
        else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function Format-Num {
    param([double]$Val)
    return ([Math]::Round($Val, 1)).ToString([System.Globalization.CultureInfo]::InvariantCulture)
}

function Emit-ErrorJson {
    param([string]$Message)
    $msgEsc = Escape-JsonString $Message
    [Console]::Out.WriteLine('{"ok":false,"message":"' + $msgEsc + '"}')
}

try {
    if ([string]::IsNullOrEmpty($PrinterName) -or ($PrinterName.Trim().Length -eq 0)) {
        Emit-ErrorJson "PrinterName is required"
        exit 1
    }

    $trimmedPrinter = $PrinterName.Trim()
    Add-Type -AssemblyName System.Drawing

    $ps = New-Object System.Drawing.Printing.PrinterSettings
    $ps.PrinterName = $trimmedPrinter

    if (-not $ps.IsValid) {
        Emit-ErrorJson "Printer is not valid or unavailable in Windows Print Spooler"
        exit 1
    }

    $dps = $ps.DefaultPageSettings
    $paperSize = $dps.PaperSize
    $paperName = if ($paperSize -and $paperSize.PaperName) { [string]$paperSize.PaperName } else { "" }
    $widthMm = if ($paperSize) { [double]$paperSize.Width * 0.254 } else { 0.0 }
    $heightMm = if ($paperSize) { [double]$paperSize.Height * 0.254 } else { 0.0 }
    $isLandscapeBool = [bool]$dps.Landscape
    $isLandscape = if ($isLandscapeBool) { "true" } else { "false" }
    $boundsWidthMm = if ($isLandscapeBool) { $heightMm } else { $widthMm }
    $boundsHeightMm = if ($isLandscapeBool) { $widthMm } else { $heightMm }
    try {
        $bounds = $dps.Bounds
        if ($bounds -and $bounds.Width -gt 0 -and $bounds.Height -gt 0) {
            $boundsWidthMm = [double]$bounds.Width * 0.254
            $boundsHeightMm = [double]$bounds.Height * 0.254
        }
    } catch {}

    $dpiX = 0
    $dpiY = 0
    try {
        if ($dps.PrinterResolution) {
            if ($dps.PrinterResolution.X -gt 0) { $dpiX = [int]$dps.PrinterResolution.X }
            if ($dps.PrinterResolution.Y -gt 0) { $dpiY = [int]$dps.PrinterResolution.Y }
        }
    } catch {}

    $hardMarginXMm = 0.0
    $hardMarginYMm = 0.0
    try {
        $hardMarginXMm = [double]$dps.HardMarginX * 0.254
        $hardMarginYMm = [double]$dps.HardMarginY * 0.254
    } catch {}

    $nameEsc = Escape-JsonString $trimmedPrinter
    $paperEsc = Escape-JsonString $paperName

    $json = '{"ok":true' +
        ',"printerName":"' + $nameEsc + '"' +
        ',"paperName":"' + $paperEsc + '"' +
        ',"paperWidthMm":' + (Format-Num $widthMm) +
        ',"paperHeightMm":' + (Format-Num $heightMm) +
        ',"boundsWidthMm":' + (Format-Num $boundsWidthMm) +
        ',"boundsHeightMm":' + (Format-Num $boundsHeightMm) +
        ',"landscape":' + $isLandscape +
        ',"dpiX":' + $dpiX +
        ',"dpiY":' + $dpiY +
        ',"hardMarginXMm":' + (Format-Num $hardMarginXMm) +
        ',"hardMarginYMm":' + (Format-Num $hardMarginYMm) +
        '}'
    [Console]::Out.WriteLine($json)
    exit 0
} catch {
    $errMsg = if ($_.Exception -and $_.Exception.Message) { $_.Exception.Message } else { "Failed to inspect printer" }
    Emit-ErrorJson $errMsg
    exit 1
}
