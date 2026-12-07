import { execFile } from 'node:child_process';
import { resolveActiveServerPort } from './networkDeviceManager';

export interface ThirdPartyFirewallInfo {
  name: string;
  vendor: string;
  hintAr: string;
}

export interface ServerFirewallDiagnostics {
  supported: boolean;
  rulesPresent: boolean;
  missingRules: string[];
  activePortCovered: boolean;
  rfc1918Subnets: string;
  thirdPartyFirewalls: ThirdPartyFirewallInfo[];
  hasThirdPartyFirewall: boolean;
  checkedAt: number;
}

const RFC1918_REMOTE_IPS = '192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet';
const HOST_MULTI_ROUTER_TCP_RULE = 'Labryo LIMS Multi-Router LAN (RFC1918)';
const HOST_MULTI_ROUTER_UDP_RULE = 'Labryo LIMS Multi-Router Discovery (RFC1918)';
const CACHE_TTL_MS = 25_000;

let cachedDiag: ServerFirewallDiagnostics | null = null;

function execFileAsync(file: string, args: string[], timeoutMs = 4500): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', windowsHide: true, timeout: timeoutMs },
      (err, stdout) => {
        resolve({ ok: !err, stdout: String(stdout || '') });
      }
    );
  });
}

export function classifyThirdPartyFirewallVendor(displayName: string): ThirdPartyFirewallInfo | null {
  const name = String(displayName || '').trim();
  const lower = name.toLowerCase();
  if (!name) return null;

  if (
    lower.includes('windows firewall') ||
    lower.includes('windows defender') ||
    lower.includes('microsoft defender') ||
    lower === 'جدار حماية windows'
  ) {
    return null;
  }

  if (lower.includes('eset')) {
    return {
      name,
      vendor: 'ESET',
      hintAr:
        'افتح برنامج ESET ← اضغط F5 ← حماية الشبكة (Network Protection) ← الشبكات المتصلة (Connected Networks) ← حوّل شبكة المختبر إلى «Trusted network / Home or office network».',
    };
  }
  if (lower.includes('kaspersky')) {
    return {
      name,
      vendor: 'Kaspersky',
      hintAr:
        'افتح Kaspersky ← الإعدادات ← الحماية ← الجدار الناري (Firewall) ← الشبكات (Networks) ← غيّر شبكة المختبر من Public إلى «Local network» أو «Trusted network».',
    };
  }
  if (lower.includes('bitdefender')) {
    return {
      name,
      vendor: 'Bitdefender',
      hintAr:
        'افتح Bitdefender ← Protection ← Firewall ← Network Adapters ← غيّر نوع شبكة المختبر إلى «Home/Office».',
    };
  }
  if (lower.includes('norton') || lower.includes('symantec')) {
    return {
      name,
      vendor: 'Norton',
      hintAr:
        'افتح Norton ← Settings ← Firewall ← Network Trust ← اضبط شبكة المختبر على «Private / Full Trust».',
    };
  }
  if (lower.includes('avast') || lower.includes('avg')) {
    return {
      name,
      vendor: lower.includes('avg') ? 'AVG' : 'Avast',
      hintAr:
        'افتح البرنامج ← Protection ← Firewall ← فعّل وضع الشبكة الخاصة «Private / I trust this network» لشبكة المختبر.',
    };
  }
  if (lower.includes('mcafee')) {
    return {
      name,
      vendor: 'McAfee',
      hintAr:
        'افتح McAfee ← Firewall ← My Network Connections ← غيّر نوع شبكة المختبر إلى «Home / Work».',
    };
  }

  return {
    name,
    vendor: 'ExternalFirewall',
    hintAr: `تم رصد جدار ناري خارجي (${name}): تأكد من تصنيف شبكة المختبر كشبكة موثوقة (Private / Home-Office) داخل إعدادات البرنامج.`,
  };
}

export function invalidateFirewallDiagnosticsCache(): void {
  cachedDiag = null;
}

export async function getServerFirewallDiagnostics(forceRefresh = false): Promise<ServerFirewallDiagnostics> {
  if (!forceRefresh && cachedDiag && Date.now() - cachedDiag.checkedAt < CACHE_TTL_MS) {
    return cachedDiag;
  }

  if (process.platform !== 'win32') {
    const nonWin: ServerFirewallDiagnostics = {
      supported: false,
      rulesPresent: true,
      missingRules: [],
      activePortCovered: true,
      rfc1918Subnets: RFC1918_REMOTE_IPS,
      thirdPartyFirewalls: [],
      hasThirdPartyFirewall: false,
      checkedAt: Date.now(),
    };
    cachedDiag = nonWin;
    return nonWin;
  }

  const activePort = resolveActiveServerPort();
  const psCmd =
    'try { $p = Get-CimInstance -Namespace root/SecurityCenter2 -ClassName FirewallProduct -ErrorAction Stop } ' +
    'catch { try { $p = Get-WmiObject -Namespace root\\SecurityCenter2 -Class FirewallProduct -ErrorAction Stop } catch { $p = @() } }; ' +
    'if ($p) { $p | Select-Object displayName | ConvertTo-Json -Compress }';

  const [tcpRes, udpRes, wmiRes] = await Promise.all([
    execFileAsync('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', `name=${HOST_MULTI_ROUTER_TCP_RULE}`], 4000),
    execFileAsync('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', `name=${HOST_MULTI_ROUTER_UDP_RULE}`], 4000),
    execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd], 5000),
  ]);

  const missingRules: string[] = [];
  const hasTcp =
    tcpRes.ok &&
    tcpRes.stdout.includes('192.168.0.0/16') &&
    tcpRes.stdout.includes(String(activePort));
  if (!hasTcp) {
    missingRules.push(HOST_MULTI_ROUTER_TCP_RULE);
  }

  const hasUdp =
    udpRes.ok &&
    udpRes.stdout.includes('192.168.0.0/16') &&
    udpRes.stdout.includes('41234');
  if (!hasUdp) {
    missingRules.push(HOST_MULTI_ROUTER_UDP_RULE);
  }

  const thirdPartyFirewalls: ThirdPartyFirewallInfo[] = [];
  const seen = new Set<string>();
  const rawWmi = wmiRes.stdout.trim();
  if (wmiRes.ok && rawWmi) {
    try {
      const parsed = JSON.parse(rawWmi);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (item && typeof item.displayName === 'string') {
          const info = classifyThirdPartyFirewallVendor(item.displayName);
          if (info && !seen.has(info.name.toLowerCase())) {
            seen.add(info.name.toLowerCase());
            thirdPartyFirewalls.push(info);
          }
        }
      }
    } catch {}
  }

  const diag: ServerFirewallDiagnostics = {
    supported: true,
    rulesPresent: missingRules.length === 0,
    missingRules,
    activePortCovered: hasTcp,
    rfc1918Subnets: RFC1918_REMOTE_IPS,
    thirdPartyFirewalls,
    hasThirdPartyFirewall: thirdPartyFirewalls.length > 0,
    checkedAt: Date.now(),
  };

  cachedDiag = diag;
  return diag;
}
