import { NextRequest } from 'next/server';
import { getServerStatus } from '@/lib/networkDeviceManager';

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

function buildStandaloneAppInstallerCmd(primaryUrl: string, fallbackIpUrl: string): string {
  const safePrimary = sanitizeHttpUrl(primaryUrl);
  const safeFallback = sanitizeHttpUrl(fallbackIpUrl);
  const lines = [
    '@echo off',
    'setlocal EnableExtensions',
    'title Labryo LIMS - Standalone Desktop Icon Installer',
    'echo ============================================================',
    'echo   Labryo LIMS - Official Desktop App Icon Installer (LAN)',
    'echo ============================================================',
    'echo.',
    `set "TARGET_URL=${safePrimary}"`,
    `set "FALLBACK_URL=${safeFallback}"`,
    'set "APP_DIR=%LOCALAPPDATA%\\LabryoClient"',
    'if not exist "%APP_DIR%" mkdir "%APP_DIR%"',
    'set "ICON_PATH=%APP_DIR%\\labryo.ico"',
    'set "PROFILE_DIR=%APP_DIR%\\Profile"',
    '',
    'echo [1/3] Checking server reachability and downloading official Labryo icon...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command ^',
    '  "$u1 = $env:TARGET_URL; $u2 = $env:FALLBACK_URL; $chosen = $u2; ^',
    '   foreach ($u in @($u1, $u2)) { ^',
    '     try { $r = Invoke-WebRequest -Uri ($u + \'/ready\') -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { $chosen = $u; break } } catch {} ^',
    '   }; ^',
    '   try { Invoke-WebRequest -Uri ($chosen + \'/favicon.ico\') -OutFile $env:ICON_PATH -UseBasicParsing -TimeoutSec 4 } catch {}; ^',
    '   Set-Content -Path ($env:APP_DIR + \'\\target_url.txt\') -Value $chosen -Encoding ASCII"',
    '',
    'if exist "%APP_DIR%\\target_url.txt" (',
    '  set /p TARGET_URL=<"%APP_DIR%\\target_url.txt"',
    ')',
    '',
    'echo [2/3] Locating Microsoft Edge or Google Chrome for standalone App Mode...',
    'set "BROWSER_EXE="',
    'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER_EXE if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER_EXE=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER_EXE if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER_EXE=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER_EXE if exist "%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER_EXE=%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe"',
    '',
    'echo [3/3] Creating official Labryo LIMS Desktop App Icon...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command ^',
    '  "$desktop = [Environment]::GetFolderPath(\'Desktop\'); ^',
    '   $lnkPath = Join-Path $desktop \'Labryo LIMS.lnk\'; ^',
    '   $ws = New-Object -ComObject WScript.Shell; ^',
    '   $sc = $ws.CreateShortcut($lnkPath); ^',
    '   if ($env:BROWSER_EXE -and (Test-Path $env:BROWSER_EXE)) { ^',
    '     $sc.TargetPath = $env:BROWSER_EXE; ^',
    '     $sc.Arguments = (\'--app=\' + $env:TARGET_URL + \' --user-data-dir=\"\' + $env:PROFILE_DIR + \'\"\'); ^',
    '   } else { ^',
    '     $sc.TargetPath = $env:TARGET_URL; ^',
    '   }; ^',
    '   $sc.Description = \'Labryo LIMS - Lab Management System\'; ^',
    '   if (Test-Path $env:ICON_PATH) { $sc.IconLocation = ($env:ICON_PATH + \',0\') }; ^',
    '   $sc.Save()"',
    '',
    'echo.',
    'echo Done! Official "Labryo LIMS" icon has been installed on your Desktop.',
    'echo Launching Labryo LIMS in Standalone App Mode...',
    'if defined BROWSER_EXE (',
    '  start "" "%BROWSER_EXE%" --app=%TARGET_URL% --user-data-dir="%PROFILE_DIR%"',
    ') else (',
    '  start "" "%TARGET_URL%"',
    ')',
    'timeout /t 3 >nul',
    'endlocal',
    '',
  ];
  return lines.join('\r\n');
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
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server (8080)" dir=in action=allow protocol=TCP localport=8080 profile=private >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" >nul 2>&1',
    `netsh advfirewall firewall add rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" dir=in action=allow protocol=TCP localport=${safePort},8080,8085,8088,8090,8180,3080,3880 profile=private,public remoteip=localsubnet >nul`,
    '',
    'echo [2/3] Adding Private + LocalSubnet rules for Medical Analyzers (TCP 5000) & Discovery (UDP 41234)...',
    'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Listener (5000)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Listener (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private >nul',
    'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Subnet (5000)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Subnet (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private,public remoteip=localsubnet >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery (41234)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private >nul',
    'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery Subnet (41234)" >nul 2>&1',
    'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery Subnet (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private,public remoteip=localsubnet >nul',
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

    if (format === 'app') {
      const primaryUrl = !useIp && status.hostUrl ? status.hostUrl : status.lanUrl;
      const script = buildStandaloneAppInstallerCmd(primaryUrl, status.lanUrl);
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
    const content = `[InternetShortcut]\r\nURL=${sanitizeHttpUrl(url)}\r\nIconIndex=0\r\n`;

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
