# ==============================================================================
# Labryo LIMS - Safe ESC/POS Cash Drawer Kick via Windows Print Spooler
#
# Compatible with Windows 7 SP1 through Windows 11 (PowerShell 2.0+ / 5.1+,
# .NET 2.0-4.8, Electron 22 & 45, zero external/native npm dependencies).
#
# Security: Sends ONLY hardcoded ESC/POS pulse byte sequences (pin2/pin5/both).
# Automatically falls back from "RAW" to "XPS_PASS" on Win32 error 1804
# (ERROR_INVALID_DATATYPE) for Windows V4 printer drivers.
# ==============================================================================
param(
    [string]$PrinterName = "",
    [ValidateSet('pin2', 'pin5', 'both')]
    [string]$Pin = 'pin2'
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
        elseif ($code -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
        else { [void]$sb.Append($ch) }
    }
    return $sb.ToString()
}

function Emit-ResultJson {
    param(
        [bool]$Ok,
        [string]$Datatype = "",
        [int]$Win32Error = 0,
        [string]$Message = ""
    )
    $okLiteral = if ($Ok) { "true" } else { "false" }
    $dtEsc = Escape-JsonString $Datatype
    $msgEsc = Escape-JsonString $Message
    $json = '{"ok":' + $okLiteral + ',"datatype":"' + $dtEsc + '","win32Error":' + $Win32Error + ',"message":"' + $msgEsc + '"}'
    [Console]::Out.WriteLine($json)
}

try {
    if ([string]::IsNullOrEmpty($PrinterName) -or ($PrinterName.Trim().Length -eq 0)) {
        Emit-ResultJson -Ok $false -Datatype "" -Win32Error 0 -Message "PrinterName is required"
        exit 1
    }

    $trimmedPrinter = $PrinterName.Trim()

    # Hardcoded ESC/POS cash drawer pulse commands ONLY (no arbitrary raw bytes accepted)
    $pinKey = if ([string]::IsNullOrEmpty($Pin)) { 'pin2' } else { $Pin.Trim().ToLowerInvariant() }
    [byte[]]$drawerBytes = $null
    switch ($pinKey) {
        'pin2' {
            $drawerBytes = [byte[]](0x1B, 0x70, 0x00, 0x19, 0xFA)
        }
        'pin5' {
            $drawerBytes = [byte[]](0x1B, 0x70, 0x01, 0x19, 0xFA)
        }
        'both' {
            $drawerBytes = [byte[]](0x1B, 0x70, 0x00, 0x19, 0xFA, 0x1B, 0x70, 0x01, 0x19, 0xFA)
        }
        default {
            Emit-ResultJson -Ok $false -Datatype "" -Win32Error 0 -Message "Unsupported pin selection"
            exit 1
        }
    }

    if (-not ([System.Management.Automation.PSTypeName]'LabryoWinSpoolCashDrawer').Type) {
        Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class LabryoWinSpoolCashDrawerResult
{
    public bool Ok;
    public string Datatype;
    public int Win32Error;
    public string Message;
}

public class LabryoWinSpoolCashDrawer
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOC_INFO_1W
    {
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pDatatype;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool OpenPrinterW([MarshalAs(UnmanagedType.LPWStr)] string pPrinterName, out IntPtr phPrinter, IntPtr pDefault);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern uint StartDocPrinterW(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOC_INFO_1W di);

    [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    public static LabryoWinSpoolCashDrawerResult SendBytes(string printerName, byte[] data)
    {
        LabryoWinSpoolCashDrawerResult res = new LabryoWinSpoolCashDrawerResult();
        res.Ok = false;
        res.Datatype = "";
        res.Win32Error = 0;
        res.Message = "";

        if (string.IsNullOrEmpty(printerName) || printerName.Trim().Length == 0)
        {
            res.Message = "PrinterName is empty";
            return res;
        }
        if (data == null || data.Length == 0)
        {
            res.Message = "Command buffer is empty";
            return res;
        }

        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinterW(printerName, out hPrinter, IntPtr.Zero) || hPrinter == IntPtr.Zero)
        {
            int err = Marshal.GetLastWin32Error();
            res.Win32Error = err;
            res.Message = "OpenPrinterW failed (Win32 error " + err + ")";
            return res;
        }

        bool docStarted = false;
        bool pageStarted = false;
        IntPtr pUnmanagedBytes = IntPtr.Zero;

        try
        {
            string activeDatatype = "RAW";
            DOC_INFO_1W docInfo = new DOC_INFO_1W();
            docInfo.pDocName = "Labryo Cash Drawer";
            docInfo.pOutputFile = null;
            docInfo.pDatatype = activeDatatype;

            uint jobId = StartDocPrinterW(hPrinter, 1, docInfo);
            if (jobId == 0)
            {
                int err = Marshal.GetLastWin32Error();
                if (err == 1804)
                {
                    activeDatatype = "XPS_PASS";
                    docInfo.pDatatype = activeDatatype;
                    jobId = StartDocPrinterW(hPrinter, 1, docInfo);
                    if (jobId == 0)
                    {
                        int retryErr = Marshal.GetLastWin32Error();
                        res.Datatype = activeDatatype;
                        res.Win32Error = retryErr;
                        res.Message = "StartDocPrinterW failed after XPS_PASS fallback (Win32 error " + retryErr + ")";
                        return res;
                    }
                }
                else
                {
                    res.Datatype = activeDatatype;
                    res.Win32Error = err;
                    res.Message = "StartDocPrinterW failed (Win32 error " + err + ")";
                    return res;
                }
            }

            docStarted = true;
            res.Datatype = activeDatatype;

            if (!StartPagePrinter(hPrinter))
            {
                int err = Marshal.GetLastWin32Error();
                res.Win32Error = err;
                res.Message = "StartPagePrinter failed (Win32 error " + err + ")";
                return res;
            }
            pageStarted = true;

            pUnmanagedBytes = Marshal.AllocCoTaskMem(data.Length);
            Marshal.Copy(data, 0, pUnmanagedBytes, data.Length);

            int written = 0;
            bool writeOk = WritePrinter(hPrinter, pUnmanagedBytes, data.Length, out written);
            if (!writeOk || written < data.Length)
            {
                int err = Marshal.GetLastWin32Error();
                res.Win32Error = err;
                res.Message = "WritePrinter failed (written=" + written + "/" + data.Length + ", Win32 error " + err + ")";
                return res;
            }

            res.Ok = true;
            res.Win32Error = 0;
            res.Message = "OK";
            return res;
        }
        finally
        {
            if (pUnmanagedBytes != IntPtr.Zero)
            {
                Marshal.FreeCoTaskMem(pUnmanagedBytes);
            }
            if (pageStarted)
            {
                EndPagePrinter(hPrinter);
            }
            if (docStarted)
            {
                EndDocPrinter(hPrinter);
            }
            if (hPrinter != IntPtr.Zero)
            {
                ClosePrinter(hPrinter);
            }
        }
    }
}
"@
    }

    $sendResult = [LabryoWinSpoolCashDrawer]::SendBytes($trimmedPrinter, $drawerBytes)
    if ($sendResult -and $sendResult.Ok) {
        Emit-ResultJson -Ok $true -Datatype $sendResult.Datatype -Win32Error 0 -Message $sendResult.Message
        exit 0
    } else {
        $dt = if ($sendResult -and $sendResult.Datatype) { [string]$sendResult.Datatype } else { "" }
        $errCode = if ($sendResult) { [int]$sendResult.Win32Error } else { 0 }
        $msg = if ($sendResult -and $sendResult.Message) { [string]$sendResult.Message } else { "Cash drawer pulse failed" }
        Emit-ResultJson -Ok $false -Datatype $dt -Win32Error $errCode -Message $msg
        exit 1
    }
} catch {
    $errMsg = if ($_.Exception -and $_.Exception.Message) { $_.Exception.Message } else { "Unexpected PowerShell error" }
    Emit-ResultJson -Ok $false -Datatype "" -Win32Error 0 -Message $errMsg
    exit 1
}
