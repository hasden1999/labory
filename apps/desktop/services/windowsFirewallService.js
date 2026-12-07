'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { writeFileAtomicDurable } = require('./desktopFsGuard');

const RFC1918_REMOTE_IPS = '192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet';
const DEFAULT_WEB_PORTS = [8080, 8085, 8088, 8090, 8180, 3080, 3880];

const RULE_NAMES = Object.freeze({
  HOST_MULTI_ROUTER_TCP: 'Labryo LIMS Multi-Router LAN (RFC1918)',
  HOST_MULTI_ROUTER_ANALYZER_TCP: 'Labryo LIMS Multi-Router Analyzers (5000-RFC1918)',
  HOST_MULTI_ROUTER_UDP: 'Labryo LIMS Multi-Router Discovery (RFC1918)',
  HOST_PROGRAM_RFC1918: 'Labryo LIMS Host Program (RFC1918)',
  CLIENT_DISCOVERY_UDP: 'Labryo LIMS Client Discovery (41234)',
  CLIENT_PROGRAM_RFC1918: 'Labryo LIMS Client Program (RFC1918)',
});

// Windows Defender Firewall auto-creates Inbound Public Block rules under these display names
// whenever a user dismisses or declines Public access on the first-run Security Alert popup.
// In Windows Firewall, an explicit Block rule ALWAYS overrides Allow port rules (including TCP 5000).
const WINDOWS_AUTO_BLOCK_RULE_NAMES = Object.freeze([
  'Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية',
  'Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة',
  'LabryoLIMS',
  'Labryo LIMS',
]);

const UAC_PROMPT_STAMP_FILE = 'firewall-uac-stamp.json';

function normalizePortList(activePort) {
  const ports = new Set(DEFAULT_WEB_PORTS);
  const p = Number(activePort);
  if (Number.isInteger(p) && p >= 1 && p <= 65535) {
    ports.add(p);
  }
  return Array.from(ports).join(',');
}

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: options.timeout || 6000,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err && typeof err.code !== 'undefined' ? err.code : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err ? err.message : null,
        });
      }
    );
  });
}

function classifyThirdPartyVendor(displayName) {
  const name = String(displayName || '').trim();
  const lower = name.toLowerCase();
  if (!name) return null;

  // Ignore built-in Microsoft Windows Firewall / Defender entries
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
        'افتح برنامج ESET ← اضغط F5 (الإعداد المتقدم) ← حماية الشبكة (Network Protection) ← الشبكات المتصلة (Connected Networks) ← غيّر شبكة المختبر إلى «Trusted network / Home or office network».',
    };
  }
  if (lower.includes('kaspersky')) {
    return {
      name,
      vendor: 'Kaspersky',
      hintAr:
        'افتح Kaspersky ← الإعدادات (Settings) ← الحماية (Protection) ← الجدار الناري (Firewall) ← الشبكات (Networks) ← غيّر شبكة المختبر من Public إلى «Local network» أو «Trusted network».',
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
    hintAr: `تم رصد جدار ناري خارجي (${name}): تأكد من تصنيف شبكة الواي فاي/الراوتر كشبكة موثوقة (Private / Home-Office) داخل إعدادات البرنامج للسماح باتصال الأجهزة الفرعية.`,
  };
}

function parseSecurityCenterFirewallOutput(rawJsonOrLines) {
  const text = String(rawJsonOrLines || '').trim();
  if (!text) return [];

  const names = [];
  try {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of arr) {
      if (item && typeof item.displayName === 'string') {
        names.push(item.displayName);
      }
    }
  } catch {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('displayName') && !trimmed.startsWith('---')) {
        names.push(trimmed);
      }
    }
  }

  const seen = new Set();
  const results = [];
  for (const rawName of names) {
    const classified = classifyThirdPartyVendor(rawName);
    if (!classified) continue;
    const key = classified.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(classified);
  }
  return results;
}

/**
 * Queries Windows SecurityCenter2 (non-admin) for any active third-party firewall products
 * (ESET, Kaspersky, Bitdefender, Norton, Avast, etc.). Compatible with Windows 7–11.
 */
async function detectThirdPartyFirewalls() {
  if (process.platform !== 'win32') return [];
  const psCmd =
    'try { $p = Get-CimInstance -Namespace root/SecurityCenter2 -ClassName FirewallProduct -ErrorAction Stop } ' +
    'catch { try { $p = Get-WmiObject -Namespace root\\SecurityCenter2 -Class FirewallProduct -ErrorAction Stop } catch { $p = @() } }; ' +
    'if ($p) { $p | Select-Object displayName, productState | ConvertTo-Json -Compress }';

  const res = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd],
    { timeout: 5000 }
  );
  if (!res.ok || !res.stdout.trim()) return [];
  return parseSecurityCenterFirewallOutput(res.stdout);
}

/**
 * Detects whether `netsh advfirewall firewall show rule` output contains an enabled Inbound Block rule.
 */
function hasActiveBlockRuleInNetshOutput(rawOutput) {
  const text = String(rawOutput || '');
  if (!text.trim()) return false;
  const blocks = text.split(/(?=^\s*Rule Name:|^\s*اسم القاعدة:)/im);
  for (const block of blocks) {
    const isEnabled = /Enabled:\s*Yes|ممكن:\s*نعم/i.test(block) || !/Enabled:\s*No|ممكن:\s*لا/i.test(block);
    const isInbound = /Direction:\s*In|الاتجاه:\s*وارد/i.test(block) || !/Direction:\s*Out|الاتجاه:\s*صادر/i.test(block);
    const isBlock = /Action:\s*Block|الإجراء:\s*حظر/i.test(block);
    if (isEnabled && isInbound && isBlock) {
      return true;
    }
  }
  return false;
}

/**
 * Checks (without elevation) whether Labryo's multi-router RFC1918 inbound firewall rules exist
 * (including TCP 5000 medical analyzers) and whether any Windows-generated Block rule conflicts with them.
 */
async function inspectHostFirewallRules(options = {}) {
  if (process.platform !== 'win32') {
    return {
      supported: false,
      rulesPresent: true,
      missingRules: [],
      blockingRulesPresent: false,
      blockingRules: [],
      activePortCovered: true,
      analyzerPortCovered: true,
    };
  }

  const activePort = Number(options.activePort) || 8080;
  const [tcpCheck, analyzerCheck, udpCheck, ...blockChecks] = await Promise.all([
    execFileAsync(
      'netsh.exe',
      ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_TCP}`],
      { timeout: 4000 }
    ),
    execFileAsync(
      'netsh.exe',
      ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_ANALYZER_TCP}`],
      { timeout: 4000 }
    ),
    execFileAsync(
      'netsh.exe',
      ['advfirewall', 'firewall', 'show', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_UDP}`],
      { timeout: 4000 }
    ),
    ...WINDOWS_AUTO_BLOCK_RULE_NAMES.map((ruleName) =>
      execFileAsync('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', `name=${ruleName}`], {
        timeout: 3000,
      }).then((res) => ({ ruleName, res }))
    ),
  ]);

  const missingRules = [];
  const tcpOut = tcpCheck.stdout || '';
  const analyzerOut = analyzerCheck.stdout || '';
  const udpOut = udpCheck.stdout || '';

  // netsh returns exit code 0 only when at least one matching rule exists; also verify port & RFC1918 subnet presence
  const hasTcpRule =
    tcpCheck.ok &&
    tcpOut.includes('192.168.0.0/16') &&
    tcpOut.includes(String(activePort));
  if (!hasTcpRule) {
    missingRules.push(RULE_NAMES.HOST_MULTI_ROUTER_TCP);
  }

  const hasAnalyzerRule =
    analyzerCheck.ok &&
    analyzerOut.includes('192.168.0.0/16') &&
    analyzerOut.includes('5000');
  if (!hasAnalyzerRule) {
    missingRules.push(RULE_NAMES.HOST_MULTI_ROUTER_ANALYZER_TCP);
  }

  const hasUdpRule =
    udpCheck.ok &&
    udpOut.includes('192.168.0.0/16') &&
    udpOut.includes('41234');
  if (!hasUdpRule) {
    missingRules.push(RULE_NAMES.HOST_MULTI_ROUTER_UDP);
  }

  const blockingRules = [];
  for (const entry of blockChecks) {
    if (entry.res.ok && hasActiveBlockRuleInNetshOutput(entry.res.stdout)) {
      blockingRules.push(entry.ruleName);
    }
  }
  const blockingRulesPresent = blockingRules.length > 0;
  if (blockingRulesPresent) {
    missingRules.push('Conflicting Windows Block Rule (Labryo)');
  }

  return {
    supported: true,
    rulesPresent: missingRules.length === 0,
    missingRules,
    blockingRulesPresent,
    blockingRules,
    activePortCovered: hasTcpRule,
    analyzerPortCovered: hasAnalyzerRule,
  };
}

/**
 * Builds deterministic `netsh advfirewall firewall` command arguments for host or client repair.
 */
function buildHostFirewallNetshArgsList(options = {}) {
  const portsCsv = normalizePortList(options.activePort);
  const exePath = typeof options.exePath === 'string' ? options.exePath.trim() : '';
  const isElectronDevBinary = /node_modules[\\/]+electron[\\/]+dist[\\/]+electron\.exe$/i.test(exePath);

  const commands = [
    // Purge Windows-auto-generated Inbound Block rules first (Block overrides Allow in Windows Firewall)
    ...WINDOWS_AUTO_BLOCK_RULE_NAMES.map((ruleName) => [
      'advfirewall',
      'firewall',
      'delete',
      'rule',
      `name=${ruleName}`,
      'dir=in',
    ]),

    // Preserve Private + LocalSubnet baseline rules
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo LIMS LAN Server (8080)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo LIMS LAN Server (8080)', 'dir=in', 'action=allow', 'protocol=TCP', 'localport=8080', 'profile=private', 'remoteip=localsubnet'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo LIMS LAN Server Subnet (8080-Fallback)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo LIMS LAN Server Subnet (8080-Fallback)', 'dir=in', 'action=allow', 'protocol=TCP', `localport=${portsCsv}`, 'profile=private,public', 'remoteip=localsubnet'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo Medical Analyzers Listener (5000)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo Medical Analyzers Listener (5000)', 'dir=in', 'action=allow', 'protocol=TCP', 'localport=5000', 'profile=private', 'remoteip=localsubnet'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo Medical Analyzers Subnet (5000)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo Medical Analyzers Subnet (5000)', 'dir=in', 'action=allow', 'protocol=TCP', 'localport=5000', 'profile=private,public', 'remoteip=localsubnet'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo LIMS LAN Discovery (41234)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo LIMS LAN Discovery (41234)', 'dir=in', 'action=allow', 'protocol=UDP', 'localport=41234', 'profile=private', 'remoteip=localsubnet'],
    ['advfirewall', 'firewall', 'delete', 'rule', 'name=Labryo LIMS LAN Discovery Subnet (41234)'],
    ['advfirewall', 'firewall', 'add', 'rule', 'name=Labryo LIMS LAN Discovery Subnet (41234)', 'dir=in', 'action=allow', 'protocol=UDP', 'localport=41234', 'profile=private,public', 'remoteip=localsubnet'],

    // Multi-Router RFC1918 Private LAN rules (covers 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12 across Private/Public/Domain)
    ['advfirewall', 'firewall', 'delete', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_TCP}`],
    ['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_TCP}`, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${portsCsv}`, 'profile=private,public,domain', `remoteip=${RFC1918_REMOTE_IPS}`],
    ['advfirewall', 'firewall', 'delete', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_ANALYZER_TCP}`],
    ['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_ANALYZER_TCP}`, 'dir=in', 'action=allow', 'protocol=TCP', 'localport=5000', 'profile=private,public,domain', `remoteip=${RFC1918_REMOTE_IPS}`],
    ['advfirewall', 'firewall', 'delete', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_UDP}`],
    ['advfirewall', 'firewall', 'add', 'rule', `name=${RULE_NAMES.HOST_MULTI_ROUTER_UDP}`, 'dir=in', 'action=allow', 'protocol=UDP', 'localport=41234', 'profile=private,public,domain', `remoteip=${RFC1918_REMOTE_IPS}`],
  ];

  // Program-level rule prevents Windows Security Alert popups even if a fallback port is selected
  if (exePath && fs.existsSync(exePath) && !isElectronDevBinary && !/["\r\n]/.test(exePath)) {
    commands.push(['advfirewall', 'firewall', 'delete', 'rule', `name=${RULE_NAMES.HOST_PROGRAM_RFC1918}`]);
    commands.push([
      'advfirewall',
      'firewall',
      'add',
      'rule',
      `name=${RULE_NAMES.HOST_PROGRAM_RFC1918}`,
      'dir=in',
      'action=allow',
      `program=${exePath}`,
      'profile=private,public,domain',
      `remoteip=${RFC1918_REMOTE_IPS}`,
    ]);
  }

  return commands;
}

function tryApplyFirewallRulesDirect(commands) {
  let addFailures = 0;
  for (const args of commands) {
    const isDelete = args.includes('delete');
    try {
      execFileSync('netsh.exe', args, {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 4000,
      });
    } catch {
      if (!isDelete) addFailures += 1;
    }
  }
  return addFailures === 0;
}

function quoteCmdArg(arg) {
  if (/[\s,=()]/.test(arg)) {
    // Format `key=value with spaces` as `key="value with spaces"` for netsh in .cmd
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const k = arg.slice(0, eqIdx);
      const v = arg.slice(eqIdx + 1).replace(/"/g, '');
      return `${k}="${v}"`;
    }
    return `"${arg.replace(/"/g, '')}"`;
  }
  return arg;
}

async function applyFirewallRulesElevated(commands) {
  if (process.platform !== 'win32') return false;
  const tmpBatch = path.join(
    os.tmpdir(),
    `labryo-fw-heal-${process.pid}-${Date.now()}.cmd`
  );
  const lines = ['@echo off', 'chcp 65001 >nul 2>&1', 'setlocal EnableExtensions'];
  lines.push(
    'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -Action Block -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match \'Labryo\' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue" >nul 2>&1'
  );
  for (const args of commands) {
    lines.push(`netsh ${args.map(quoteCmdArg).join(' ')} >nul 2>&1`);
  }
  lines.push('endlocal', 'exit /b 0', '');

  try {
    fs.writeFileSync(tmpBatch, lines.join('\r\n'), { encoding: 'utf8', mode: 0o600 });
    const psElevate = `Start-Process -FilePath '${tmpBatch.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait`;
    const res = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psElevate],
      { timeout: 45000 }
    );
    return res.ok;
  } catch {
    return false;
  } finally {
    try {
      if (fs.existsSync(tmpBatch)) fs.unlinkSync(tmpBatch);
    } catch {}
  }
}

function hasPromptedUacForVersion(userDataDir, appVersion) {
  if (!userDataDir) return false;
  try {
    const p = path.join(userDataDir, UAC_PROMPT_STAMP_FILE);
    if (!fs.existsSync(p)) return false;
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Boolean(data && data.version === String(appVersion || ''));
  } catch {
    return false;
  }
}

function recordUacPromptAttempt(userDataDir, appVersion, outcome) {
  if (!userDataDir) return;
  try {
    const p = path.join(userDataDir, UAC_PROMPT_STAMP_FILE);
    writeFileAtomicDurable(
      p,
      JSON.stringify(
        {
          version: String(appVersion || ''),
          promptedAt: new Date().toISOString(),
          outcome,
        },
        null,
        2
      ),
      'utf8'
    );
  } catch {}
}

/**
 * Self-healing firewall check for the Host Server on startup or explicit operator repair:
 * 1. Inspects rules without admin privileges (< 60ms). If intact -> returns immediately.
 * 2. Tries applying directly (succeeds silently when launched via elevated Task Scheduler).
 * 3. Optionally requests one-time UAC elevation (`forceElevation` or once per app version on interactive boot).
 */
async function ensureHostFirewallSelfHealed(options = {}) {
  const {
    exePath = process.execPath,
    activePort = 8080,
    userDataDir = '',
    appVersion = '',
    allowInteractiveElevation = false,
    forceElevation = false,
    logger = () => {},
  } = options;

  if (process.platform !== 'win32') {
    return { ok: true, action: 'not_windows', rulesPresent: true };
  }

  const initialCheck = await inspectHostFirewallRules({ activePort });
  if (initialCheck.rulesPresent && !forceElevation) {
    return { ok: true, action: 'already_present', rulesPresent: true };
  }

  const commands = buildHostFirewallNetshArgsList({ exePath, activePort });

  // Attempt 1: Silent non-elevated execution (works if process is already elevated / Task Scheduler SYSTEM/Admin)
  if (tryApplyFirewallRulesDirect(commands)) {
    const verifyDirect = await inspectHostFirewallRules({ activePort });
    if (verifyDirect.rulesPresent) {
      logger(`[Desktop Firewall] Self-healed multi-router RFC1918 firewall rules silently (port=${activePort}).`);
      return { ok: true, action: 'healed_silent', rulesPresent: true };
    }
  }

  // Attempt 2: Elevated UAC repair (explicit operator click OR once per version on interactive desktop launch)
  const shouldElevate =
    forceElevation ||
    (allowInteractiveElevation && !hasPromptedUacForVersion(userDataDir, appVersion));

  if (!shouldElevate) {
    logger(
      `[Desktop Firewall] Missing RFC1918 firewall rules (${initialCheck.missingRules.join(', ')}); awaiting operator repair or elevated start.`
    );
    return {
      ok: false,
      action: 'missing_needs_elevation',
      rulesPresent: false,
      missingRules: initialCheck.missingRules,
    };
  }

  if (!forceElevation) {
    recordUacPromptAttempt(userDataDir, appVersion, 'prompting');
  }

  const elevatedOk = await applyFirewallRulesElevated(commands);
  const afterCheck = await inspectHostFirewallRules({ activePort });
  recordUacPromptAttempt(userDataDir, appVersion, afterCheck.rulesPresent ? 'healed' : 'declined_or_failed');

  if (afterCheck.rulesPresent) {
    logger(`[Desktop Firewall] Multi-router RFC1918 firewall rules repaired via UAC elevation (port=${activePort}).`);
    return { ok: true, action: 'healed_elevated', rulesPresent: true };
  }

  return {
    ok: false,
    action: elevatedOk ? 'verification_failed' : 'uac_declined',
    rulesPresent: false,
    missingRules: afterCheck.missingRules,
  };
}

/**
 * Full host firewall & third-party security suite status snapshot.
 */
async function getHostFirewallDiagnostics(options = {}) {
  const [ruleStatus, thirdPartyFirewalls] = await Promise.all([
    inspectHostFirewallRules({ activePort: options.activePort || 8080 }),
    detectThirdPartyFirewalls(),
  ]);

  return {
    ...ruleStatus,
    rfc1918Subnets: RFC1918_REMOTE_IPS,
    thirdPartyFirewalls,
    hasThirdPartyFirewall: thirdPartyFirewalls.length > 0,
  };
}

module.exports = {
  RFC1918_REMOTE_IPS,
  DEFAULT_WEB_PORTS,
  RULE_NAMES,
  WINDOWS_AUTO_BLOCK_RULE_NAMES,
  normalizePortList,
  classifyThirdPartyVendor,
  parseSecurityCenterFirewallOutput,
  hasActiveBlockRuleInNetshOutput,
  detectThirdPartyFirewalls,
  inspectHostFirewallRules,
  buildHostFirewallNetshArgsList,
  quoteCmdArg,
  ensureHostFirewallSelfHealed,
  getHostFirewallDiagnostics,
};
