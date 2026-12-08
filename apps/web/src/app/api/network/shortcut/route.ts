import fs from 'node:fs';
import { Readable } from 'node:stream';
import { NextRequest } from 'next/server';
import { getServerStatus } from '@/lib/networkDeviceManager';
import { buildClientInstallerExe } from './clientLauncherBuilder';
import {
  getThinClientAvailabilityAsync,
  locateThinClientInstallers,
  resolvePublishedOnlineThinClientInfo,
  type ThinClientVariant,
} from './thinClientLocator';

export const dynamic = 'force-dynamic';

function sanitizeHttpUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'http://127.0.0.1:8080';
    }
    return parsed.origin.replace(/["'`$&|;<>%\r\n]/g, '');
  } catch {
    return 'http://127.0.0.1:8080';
  }
}

const PS1_MARKER_HEAD = '#LABRYO';
const PS1_MARKER_TAIL = '_PS1#';

function toBase64Utf8(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

/**
 * PowerShell body of the client icon installer (PowerShell 2.0+ / Windows 7-11, pure ASCII; Arabic UI text is base64).
 * - Creates "Labryo LIMS" shortcuts on the Desktop and in the Start Menu with the official icon.
 * - Launches Edge/Chrome in --app mode, reads the real AppUserModelID of the app window and stamps it
 *   on the shortcuts, so pinning to the taskbar keeps the Labryo icon instead of the browser icon.
 */
function buildClientInstallerPs1(primaryUrl: string, fallbackUrl: string): string {
  const doneMsg = toBase64Utf8(
    'تم تثبيت أيقونة Labryo LIMS على سطح المكتب وفي قائمة ابدأ بنجاح.\n\n' +
      'لتثبيت البرنامج على شريط المهام: انقر بزر الفأرة الأيمن على أيقونة البرنامج في شريط المهام (أسفل الشاشة) واختر "تثبيت على شريط المهام".\n\n' +
      'ملاحظة: إذا كانت هناك أيقونة قديمة مثبتة على شريط المهام بشعار متصفح Edge فقم بإلغاء تثبيتها أولاً.'
  );
  const noBrowserMsg = toBase64Utf8(
    'تم إنشاء أيقونة Labryo LIMS على سطح المكتب، لكن لم يتم العثور على متصفح Microsoft Edge أو Google Chrome، لذا سيفتح البرنامج في المتصفح الافتراضي.'
  );
  const failMsg = toBase64Utf8(
    'تعذر الاتصال بجهاز الخادم الرئيسي. تأكد من تشغيل البرنامج على الجهاز الرئيسي وأن هذا الجهاز متصل بنفس الشبكة، ثم أعد تشغيل الملف.'
  );

  return String.raw`$ErrorActionPreference = 'Continue'
$Primary = '${primaryUrl}'
$Fallback = '${fallbackUrl}'
$AppName = 'Labryo LIMS'
$AppDir = Join-Path $env:LOCALAPPDATA 'LabryoClient'
$ProfileDir = Join-Path $AppDir 'Profile'
$IconPath = Join-Path $AppDir 'labryo.ico'
try { Add-Type -AssemblyName System.Windows.Forms } catch {}
function Dec($b) { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) }
function Show-Msg($text, $iconName) {
  try {
    [void][System.Windows.Forms.MessageBox]::Show($text, $AppName, [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]$iconName, [System.Windows.Forms.MessageBoxDefaultButton]::Button1, [System.Windows.Forms.MessageBoxOptions]'RtlReading, RightAlign')
  } catch { Write-Host $text }
}
foreach ($d in @($AppDir, $ProfileDir)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }

Write-Host '[1/5] Checking connection to the Labryo server...'
function Test-Server($u) {
  try {
    $req = [Net.WebRequest]::Create($u + '/ready'); $req.Timeout = 3000
    $resp = $req.GetResponse(); $ok = ([int]$resp.StatusCode -eq 200); $resp.Close(); return $ok
  } catch { return $false }
}
$Target = $null
foreach ($u in @($Primary, $Fallback)) { if ($u -and -not $Target -and (Test-Server $u)) { $Target = $u } }
if (-not $Target) { Show-Msg (Dec '${failMsg}') 'Warning'; exit 2 }
Write-Host ('      Server: ' + $Target)
Set-Content -Path (Join-Path $AppDir 'target_url.txt') -Value $Target -Encoding ASCII

Write-Host '[2/5] Downloading the official Labryo icon...'
$tmpIcon = $IconPath + '.tmp'
try {
  $wc = New-Object Net.WebClient
  $wc.DownloadFile($Target + '/favicon.ico', $tmpIcon)
  $bytes = [IO.File]::ReadAllBytes($tmpIcon)
  if ($bytes.Length -gt 6 -and $bytes[0] -eq 0 -and $bytes[1] -eq 0 -and $bytes[2] -eq 1) { Copy-Item $tmpIcon $IconPath -Force }
} catch { Write-Host '      Icon download failed, a default icon will be used.' }
if (Test-Path $tmpIcon) { Remove-Item $tmpIcon -Force -ErrorAction SilentlyContinue }

Write-Host '[3/5] Locating Microsoft Edge / Google Chrome...'
$Browser = $null
$ProxyBrowser = $null
$roots = @(${'$'}{env:ProgramFiles(x86)}, $env:ProgramW6432, $env:ProgramFiles, $env:LOCALAPPDATA) | Where-Object { $_ }
foreach ($pair in @(@('Microsoft\Edge\Application\msedge.exe','Microsoft\Edge\Application\msedge_proxy.exe'), @('Google\Chrome\Application\chrome.exe','Google\Chrome\Application\chrome_proxy.exe'))) {
  foreach ($root in $roots) {
    $p = Join-Path $root $pair[0]
    if (-not $Browser -and (Test-Path $p)) {
      $Browser = $p
      $pp = Join-Path $root $pair[1]
      if (Test-Path $pp) { $ProxyBrowser = $pp }
    }
  }
}
$ShortcutTarget = if ($ProxyBrowser) { $ProxyBrowser } else { $Browser }
$LaunchArgs = '--app=' + $Target + ' --user-data-dir="' + $ProfileDir + '" --no-first-run --no-default-browser-check'

Write-Host '[4/5] Creating the Labryo LIMS icon on the Desktop and Start Menu...'
$Desktop = [Environment]::GetFolderPath('Desktop')
$Programs = [Environment]::GetFolderPath('Programs')
$Links = @()
foreach ($dir in @($Desktop, $Programs)) { if ($dir -and (Test-Path $dir)) { $Links += (Join-Path $dir ($AppName + '.lnk')) } }
$oldUrl = Join-Path $Desktop 'Labryo_LIMS.url'
if (Test-Path $oldUrl) { Remove-Item $oldUrl -Force -ErrorAction SilentlyContinue }
if (-not $Browser) {
  $urlBody = '[InternetShortcut]' + [Environment]::NewLine + 'URL=' + $Target + [Environment]::NewLine
  if (Test-Path $IconPath) { $urlBody += 'IconFile=' + $IconPath + [Environment]::NewLine + 'IconIndex=0' + [Environment]::NewLine }
  [IO.File]::WriteAllText((Join-Path $Desktop ($AppName + '.url')), $urlBody)
  Start-Process $Target
  Show-Msg (Dec '${noBrowserMsg}') 'Information'
  exit 0
}
$ws = New-Object -ComObject WScript.Shell
foreach ($l in $Links) {
  $sc = $ws.CreateShortcut($l)
  $sc.TargetPath = $ShortcutTarget
  $sc.Arguments = $LaunchArgs
  $sc.WorkingDirectory = (Split-Path $ShortcutTarget)
  $sc.Description = 'Labryo LIMS - Lab Management System'
  if (Test-Path $IconPath) { $sc.IconLocation = $IconPath + ',0' }
  $sc.Save()
}

Write-Host '[5/5] Opening Labryo LIMS and linking the taskbar icon...'
$src = @'
using System;
using System.Runtime.InteropServices;
public static class LabryoShell {
  private static readonly Guid Fmt = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Sequential)]
  public struct PROPVARIANT { public ushort vt; public ushort r1; public ushort r2; public ushort r3; public IntPtr ptr; public IntPtr pad; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    [PreserveSig] int GetCount(out uint c);
    [PreserveSig] int GetAt(uint i, out PROPERTYKEY k);
    [PreserveSig] int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
    [PreserveSig] int SetValue(ref PROPERTYKEY k, ref PROPVARIANT v);
    [PreserveSig] int Commit();
  }
  [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPersistFile {
    [PreserveSig] int GetClassID(out Guid g);
    [PreserveSig] int IsDirty();
    [PreserveSig] int Load([MarshalAs(UnmanagedType.LPWStr)] string f, uint mode);
    [PreserveSig] int Save([MarshalAs(UnmanagedType.LPWStr)] string f, [MarshalAs(UnmanagedType.Bool)] bool remember);
    [PreserveSig] int SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string f);
    [PreserveSig] int GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string f);
  }
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
  private class CShellLink { }
  [DllImport("shell32.dll")]
  private static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
  [DllImport("ole32.dll")]
  private static extern int PropVariantClear(ref PROPVARIANT pv);
  private static PROPERTYKEY MakeKey(uint pid) { PROPERTYKEY k = new PROPERTYKEY(); k.fmtid = Fmt; k.pid = pid; return k; }
  private static bool PutStr(IPropertyStore store, uint pid, string val) {
    if (string.IsNullOrEmpty(val)) return true;
    PROPERTYKEY k = MakeKey(pid); PROPVARIANT pv = new PROPVARIANT();
    pv.vt = 31; pv.ptr = Marshal.StringToCoTaskMemUni(val);
    int hr = store.SetValue(ref k, ref pv); PropVariantClear(ref pv); return hr == 0;
  }
  public static bool SetShortcutAumid(string lnk, string aumid, string relaunchCmd, string displayName, string iconRes) {
    object link = new CShellLink();
    try {
      IPersistFile pf = (IPersistFile)link;
      if (pf.Load(lnk, 2) != 0) return false;
      IPropertyStore store = (IPropertyStore)link;
      PutStr(store, 5, aumid); PutStr(store, 2, relaunchCmd); PutStr(store, 4, displayName); PutStr(store, 3, iconRes);
      if (store.Commit() != 0) return false;
      return pf.Save(lnk, true) == 0;
    } finally { Marshal.ReleaseComObject(link); }
  }
  public static bool StampWindowAumid(IntPtr hwnd, string aumid, string relaunchCmd, string displayName, string iconRes) {
    Guid iid = typeof(IPropertyStore).GUID; IPropertyStore store;
    if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) != 0 || store == null) return false;
    try {
      PutStr(store, 5, aumid); PutStr(store, 2, relaunchCmd); PutStr(store, 4, displayName); PutStr(store, 3, iconRes);
      return store.Commit() == 0;
    } finally { Marshal.ReleaseComObject(store); }
  }
}
'@
$aumid = 'Labryo.LIMS.Client'
$relaunchCmd = '"' + $ShortcutTarget + '" ' + $LaunchArgs
$iconRes = if (Test-Path $IconPath) { $IconPath + ',0' } else { $ShortcutTarget + ',0' }
try {
  Add-Type -TypeDefinition $src -Language CSharp
  foreach ($l in $Links) { [void][LabryoShell]::SetShortcutAumid($l, $aumid, $relaunchCmd, $AppName, $iconRes) }
  Start-Process -FilePath $Browser -ArgumentList $LaunchArgs | Out-Null
  $exe = [IO.Path]::GetFileName($Browser)
  $hwnd = [IntPtr]::Zero
  for ($i = 0; $i -lt 40 -and $hwnd -eq [IntPtr]::Zero; $i++) {
    Start-Sleep -Milliseconds 300
    $procs = Get-WmiObject Win32_Process -Filter ("Name='" + $exe + "'") | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf('LabryoClient') -ge 0 -and $_.CommandLine.IndexOf('--type=') -lt 0 }
    foreach ($p in $procs) {
      $pr = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
      if ($pr -and $pr.MainWindowHandle -ne [IntPtr]::Zero) { $hwnd = $pr.MainWindowHandle }
    }
  }
  if ($hwnd -ne [IntPtr]::Zero) {
    [void][LabryoShell]::StampWindowAumid($hwnd, $aumid, $relaunchCmd, $AppName, $iconRes)
    Start-Sleep -Milliseconds 1200
    [void][LabryoShell]::StampWindowAumid($hwnd, $aumid, $relaunchCmd, $AppName, $iconRes)
  }
} catch { Write-Host ('      Taskbar linking skipped: ' + $_.Exception.Message) }
try { Start-Process -FilePath 'ie4uinit.exe' -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue } catch {}
Show-Msg (Dec '${doneMsg}') 'Information'
exit 0
`;
}

/**
 * Self-contained .cmd: one PowerShell line reads this same file and runs the embedded script after the marker.
 * Replaces the old multi-line "^" continuations inside quotes, which cmd cannot parse and which silently
 * skipped icon download and Desktop shortcut creation.
 */
function buildStandaloneAppInstallerCmd(primaryUrl: string, fallbackIpUrl: string): string {
  const safePrimary = sanitizeHttpUrl(primaryUrl);
  const safeFallback = sanitizeHttpUrl(fallbackIpUrl);
  const ps1 = buildClientInstallerPs1(safePrimary, safeFallback);
  const header = [
    '@echo off',
    'setlocal EnableExtensions',
    'title Labryo LIMS - Desktop Icon Installer',
    'echo ============================================================',
    'echo   Labryo LIMS - Installing the program icon, please wait...',
    'echo ============================================================',
    'echo.',
    'set "LABRYO_SELF=%~f0"',
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:LABRYO_SELF); $m='${PS1_MARKER_HEAD}'+'${PS1_MARKER_TAIL}'; $i=$t.IndexOf($m); if ($i -lt 0) { exit 3 }; & ([ScriptBlock]::Create($t.Substring($i + $m.Length)))"`,
    'if errorlevel 1 (',
    '  echo.',
    '  echo Installation did not complete. Make sure the main Labryo computer is ON and on the same network.',
    '  pause',
    ')',
    'endlocal',
    'exit /b',
    `${PS1_MARKER_HEAD}${PS1_MARKER_TAIL}`,
  ];
  return (header.join('\n') + '\n' + ps1).replace(/\r?\n/g, '\r\n');
}

function buildLanFirewallFixCmd(activePort: number): string {
  const safePort = Number.isInteger(activePort) && activePort >= 1 && activePort <= 65535 ? activePort : 8080;
  const lines = [
    '@echo off',
    'setlocal EnableExtensions',
    'title Labryo LIMS - Safe LAN Firewall Repair Tool',
    '',
    'net session >nul 2>&1',
    'if %errorLevel% neq 0 (',
    '  echo Requesting Administrator approval (UAC) to configure Windows Firewall...',
    '  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath \'%~f0\' -Verb RunAs"',
    '  exit /b',
    ')',
    '',
    'echo ====================================================================',
    'echo   Labryo LIMS - Safe LAN Firewall Repair (Local Subnet Only)',
    'echo   * Keeps Ethernet Static IPs & Medical Analyzer Cables Untouched *',
    'echo ====================================================================',
    'echo.',
    'echo [1/3] Adding Private + LocalSubnet rules for Labryo Web Ports...',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server (8080)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server (8080)" dir=in action=allow protocol=TCP localport=8080 profile=private remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" >nul 2>&1',
    `netsh advfirewall firewall add rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" dir=in action=allow protocol=TCP localport=${safePort},8080,8085,8088,8090,8180,3080,3880 profile=private,public remoteip=localsubnet >nul`,
    '',
    'echo [2/3] Adding Private + LocalSubnet rules for Medical Analyzers (TCP 5000) & Discovery (UDP 41234)...',
    'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Listener (5000)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Listener (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Subnet (5000)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Subnet (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private,public remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery (41234)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery Subnet (41234)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery Subnet (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private,public remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router LAN (RFC1918)" >nul 2>&1',
    `netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router LAN (RFC1918)" dir=in action=allow protocol=TCP localport=${safePort},8080,8085,8088,8090,8180,3080,3880 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet >nul`,
    'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Discovery (RFC1918)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router Discovery (RFC1918)" dir=in action=allow protocol=UDP localport=41234 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet >nul',
    '',
    'echo [3/3] Active Network Interfaces on this Server:',
    'powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike \'127.*\' -and $_.IPAddress -notlike \'169.254.*\' } | Select-Object InterfaceAlias, IPAddress | Format-Table -AutoSize"',
    'echo.',
    `echo SUCCESS! Clients on the same Wi-Fi/Router can now connect on port ${safePort}.`,
    'echo Medical analyzer cables and static IPs were NOT modified.',
    'echo.',
    'pause',
    'endlocal',
    '',
  ];
  return lines.join('\r\n');
}

export async function GET(req: NextRequest) {
  try {
    const status = getServerStatus();
    const format = (req.nextUrl?.searchParams?.get('format') || 'url').toLowerCase();
    const useIp = req.nextUrl?.searchParams?.get('mode') === 'ip';

    if (format === 'thin_client_status') {
      const availability = await getThinClientAvailabilityAsync();
      return new Response(JSON.stringify({ success: true, ...availability }), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'thin_client') {
      const rawVariant = (req.nextUrl?.searchParams?.get('variant') || 'modern').toLowerCase();
      const source = (req.nextUrl?.searchParams?.get('source') || 'auto').toLowerCase();
      const variant: ThinClientVariant =
        rawVariant === 'win7-ia32' ? 'win7-ia32' : rawVariant === 'win7' ? 'win7' : 'modern';

      if (source === 'remote' && variant !== 'win7-ia32') {
        const published = await resolvePublishedOnlineThinClientInfo();
        const remote = variant === 'win7' ? published.win7 : published.modern;
        return new Response(null, {
          status: 302,
          headers: {
            Location: remote.downloadUrl,
            'Cache-Control': 'no-store',
          },
        });
      }

      const located = locateThinClientInstallers();
      const artifact = located[variant] || (source === 'local' ? null : located.modern || located.win7 || located['win7-ia32']);
      if (!artifact) {
        if (source !== 'local' && variant !== 'win7-ia32') {
          const published = await resolvePublishedOnlineThinClientInfo();
          const remote = variant === 'win7' ? published.win7 : published.modern;
          return new Response(null, {
            status: 302,
            headers: {
              Location: remote.downloadUrl,
              'Cache-Control': 'no-store',
            },
          });
        }
        return new Response(
          JSON.stringify({
            success: false,
            error:
              'النسخة المحلية من تطبيق العميل النحيف (Labryo Thin Client) غير موجودة على هذا الخادم. استخدم رابط التحميل المباشر من الإنترنت (GitHub Releases).',
          }),
          {
            status: 404,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          }
        );
      }
      const nodeStream = Reflect.apply(fs.createReadStream, fs, [artifact.fullPath]) as fs.ReadStream;
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new Response(webStream, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${artifact.fileName}"`,
          'Content-Length': String(artifact.sizeBytes),
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'firewall_fix') {
      const script = buildLanFirewallFixCmd(status.port);
      return new Response(script, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="Labryo_Fix_LAN_Firewall.cmd"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'app' || format === 'exe') {
      const primaryUrl = sanitizeHttpUrl(!useIp && status.hostUrl ? status.hostUrl : status.lanUrl);
      const fallbackUrl = sanitizeHttpUrl(status.lanUrl);
      const exeBuffer = buildClientInstallerExe(primaryUrl, fallbackUrl);
      if (exeBuffer) {
        return new Response(new Uint8Array(exeBuffer), {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="Install_Labryo_LIMS.exe"',
            'Content-Length': String(exeBuffer.length),
            'Cache-Control': 'no-store',
          },
        });
      }
      // Graceful fallback to self-contained .cmd if csc.exe is unavailable (e.g. non-Windows server)
      const script = buildStandaloneAppInstallerCmd(primaryUrl, fallbackUrl);
      return new Response(script, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="Install_Labryo_App_Icon.cmd"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (format === 'cmd') {
      const primaryUrl = sanitizeHttpUrl(!useIp && status.hostUrl ? status.hostUrl : status.lanUrl);
      const fallbackUrl = sanitizeHttpUrl(status.lanUrl);
      const script = buildStandaloneAppInstallerCmd(primaryUrl, fallbackUrl);
      return new Response(script, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="Install_Labryo_App_Icon.cmd"',
          'Cache-Control': 'no-store',
        },
      });
    }

    // Default (.url): Prefer hostUrl (http://<COMPUTER-NAME>:<port>) on Windows LANs so daily DHCP IP changes don't break shortcuts
    const url = !useIp && status.hostUrl ? status.hostUrl : status.lanUrl;
    const safeUrl = sanitizeHttpUrl(url);
    const content = `[InternetShortcut]\r\nURL=${safeUrl}\r\nIconFile=${safeUrl}/favicon.ico\r\nIconIndex=0\r\n`;

    return new Response(content, {
      headers: {
        'Content-Type': 'application/internet-shortcut',
        'Content-Disposition': 'attachment; filename="Labryo_LIMS.url"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ success: false, error: err?.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
