#!/usr/bin/env tsx
/**
 * Labryo LIMS — Segmented Live Pre-Release Verification Runner
 * -------------------------------------------------------------
 * Boots the REAL built Next.js production server (`next start`) against an isolated
 * SQLite v153 database inside `os.tmpdir()` (zero touch to production `lab.db`),
 * launches a real Chromium/Edge browser via Puppeteer, and executes 11 independent,
 * modular live verification segments covering every part of the program.
 *
 * Usage:
 *   npm run test:live                           # Run all 11 segments
 *   npm run test:live -- --list                 # List all segments
 *   npm run test:live -- --only=01,05,10        # Run specific segments by ID or slug
 *   npm run test:live -- --only=financials      # Run financials segment only
 *   npm run test:live -- --headed               # Show Chromium window live
 *   npm run test:live -- --base-url=http://127.0.0.1:8080  # Attach to existing server
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { getFreePort, LiveHarness, LiveSegmentDef, sleep } from './harness';
import { segment01BootAndRoutes } from './segments/01_boot_and_routes.live';
import { segment02IntakeAndCalculations } from './segments/02_intake_and_calculations.live';
import { segment03SpecializedWorkstations } from './segments/03_specialized_workstations.live';
import { segment04PatientsLockAndAmendments } from './segments/04_patients_lock_and_amendments.live';
import { segment05PrintingPdfDesignerAndVerify } from './segments/05_printing_pdf_designer_and_verify.live';
import { segment06PhlebotomyAndBarcodes } from './segments/06_phlebotomy_and_barcodes.live';
import { segment07FinancialsDebtsDoctors } from './segments/07_financials_debts_doctors.live';
import { segment08CatalogAndInventory } from './segments/08_catalog_and_inventory.live';
import { segment09DevicesLanAndWhatsapp } from './segments/09_devices_lan_and_whatsapp.live';
import { segment10SecurityRbacBackupAndSystem } from './segments/10_security_rbac_backup_and_system.live';
import { segment11DesktopProxyAndReleaseGuard } from './segments/11_desktop_proxy_and_release_guard.live';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');
const WEB_DIR = path.join(ROOT, 'apps', 'web');

const ALL_SEGMENTS: LiveSegmentDef[] = [
  segment01BootAndRoutes,
  segment02IntakeAndCalculations,
  segment03SpecializedWorkstations,
  segment04PatientsLockAndAmendments,
  segment05PrintingPdfDesignerAndVerify,
  segment06PhlebotomyAndBarcodes,
  segment07FinancialsDebtsDoctors,
  segment08CatalogAndInventory,
  segment09DevicesLanAndWhatsapp,
  segment10SecurityRbacBackupAndSystem,
  segment11DesktopProxyAndReleaseGuard,
];

function parseArgs(argv: string[]) {
  let onlyRaw = process.env.LIVE_ONLY || '';
  let baseUrl = process.env.LIVE_BASE_URL || '';
  let headed = process.env.LIVE_HEADED === '1' || process.env.E2E_HEADLESS === '0';
  let listOnly = false;
  let devMode = false;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list' || a === '-l') listOnly = true;
    else if (a === '--headed') headed = true;
    else if (a === '--dev') devMode = true;
    else if (a.startsWith('--only=')) onlyRaw = a.slice('--only='.length);
    else if (a === '--only' && i + 1 < argv.length) onlyRaw = argv[++i];
    else if (a.startsWith('--base-url=')) baseUrl = a.slice('--base-url='.length);
    else if (a === '--base-url' && i + 1 < argv.length) baseUrl = argv[++i];
  }

  const onlyTokens = onlyRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return { onlyTokens, baseUrl: baseUrl.replace(/\/+$/, ''), headed, listOnly, devMode };
}

function readExpectedVersions(): { appVersion: string; schemaVersion: string } {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const appVersionTs = fs.readFileSync(path.join(WEB_DIR, 'src', 'lib', 'appVersion.ts'), 'utf8');
  const schemaMatch = appVersionTs.match(/APP_SCHEMA_VERSION\s*=\s*['"]([^'"]+)['"]/);
  return {
    appVersion: String(pkg.version || '2.5.5'),
    schemaVersion: schemaMatch ? schemaMatch[1] : '153',
  };
}

function provisionIsolatedDb(dataDir: string): string {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [ROOT] });
  const schemaPath = path.join(WEB_DIR, 'prisma', 'schema.prisma');
  const dbPath = path.join(dataDir, 'lab.db');
  const dbUrl = prepareSqliteFixture(dbPath);

  const push = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (push.status !== 0) {
    throw new Error(`Prisma db push failed (exit ${push.status}):\n${push.stdout}\n${push.stderr}`);
  }
  return dbPath;
}

async function waitForReady(baseUrl: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/ready`);
      if (r.ok) return;
    } catch {}
    await sleep(600);
  }
  throw new Error(`Timed out waiting for live server at ${baseUrl}/ready after ${timeoutMs}ms`);
}

async function startLiveServer(opts: {
  dataDir: string;
  dbPath: string;
  artifactsDir: string;
  devMode: boolean;
}): Promise<{ baseUrl: string; internalUrl: string; port: number; child: ChildProcess; proxy: any }> {
  const internalPort = await getFreePort('127.0.0.1');
  const publicPort = await getFreePort('127.0.0.1');
  const internalUrl = `http://127.0.0.1:${internalPort}`;
  const baseUrl = `http://127.0.0.1:${publicPort}`;
  const peerHmacKey = crypto.randomBytes(32).toString('hex');
  const deviceSecret = crypto.randomBytes(32).toString('hex');
  const backupAdminSecret = crypto.randomBytes(32).toString('hex');
  const nextBin = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!fs.existsSync(nextBin)) {
    throw new Error(`Next.js binary not found: ${nextBin}`);
  }

  const nextBuildId = path.join(WEB_DIR, '.next', 'BUILD_ID');
  if (!opts.devMode && !fs.existsSync(nextBuildId)) {
    throw new Error(
      `Production build (.next/BUILD_ID) not found in apps/web. Run "npm run build" first (or pass --dev).`
    );
  }

  const { TrustedSocketProxy } = require(path.join(ROOT, 'apps', 'desktop', 'services', 'trustedSocketProxy.js'));
  const proxy = new TrustedSocketProxy({
    listenHost: '127.0.0.1',
    listenPort: publicPort,
    targetHost: '127.0.0.1',
    targetPort: internalPort,
    hmacKey: peerHmacKey,
  });
  await proxy.start();

  const dbUrl = `file:${opts.dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
  const modeArg = opts.devMode ? 'dev' : 'start';
  const child = spawn(process.execPath, [nextBin, modeArg, '-H', '127.0.0.1', '-p', String(internalPort)], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      NODE_ENV: opts.devMode ? 'development' : 'production',
      LABRYO_DATA_DIR: opts.dataDir,
      DATABASE_URL: dbUrl,
      NEXT_TELEMETRY_DISABLED: '1',
      PORT: String(internalPort),
      LABRYO_INTERNAL_PORT: String(internalPort),
      LABRYO_PUBLIC_PORT: String(publicPort),
      LABRYO_TRUSTED_PROXY_ACTIVE: '1',
      LABRYO_PEER_HMAC_KEY: peerHmacKey,
      LABRYO_DEVICE_SECRET: deviceSecret,
      BACKUP_ADMIN_SECRET: backupAdminSecret,
      HOSTNAME: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const logPath = path.join(opts.artifactsDir, 'live-server.log');
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });
  child.stdout?.pipe(logStream);
  child.stderr?.pipe(logStream);

  let exitedEarly = false;
  child.once('exit', (code) => {
    exitedEarly = true;
    logStream.write(`\n[LIVE-RUNNER] Server process exited with code ${code}\n`);
  });

  try {
    await waitForReady(baseUrl, 90_000);
  } catch (err) {
    await proxy.stop().catch(() => undefined);
    stopChild(child);
    const tail = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').slice(-2000) : '';
    throw new Error(`${(err as Error).message}${exitedEarly ? ' (exited early)' : ''}\n--- server log ---\n${tail}`);
  }

  return { baseUrl, internalUrl, port: publicPort, child, proxy };
}

function stopChild(child: ChildProcess | null): void {
  if (!child || child.killed || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {}
  }
}

function safeRm(dirPath: string): void {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  for (let i = 0; i < 4; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      const end = Date.now() + 200;
      while (Date.now() < end) {}
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const scale = process.argv.find(arg => arg.startsWith('--scale='))?.slice(8);
  if (scale !== undefined && (args.baseUrl || args.devMode || !['10000', '100000', '300000', '1000000'].includes(scale))) {
    throw new Error('Scale tests require an isolated production server and a supported patient count');
  }
  const { appVersion, schemaVersion } = readExpectedVersions();

  if (args.listOnly) {
    console.log(`\n📋 Labryo LIMS v${appVersion} — Segmented Live Test Modules (${ALL_SEGMENTS.length}):\n`);
    for (const seg of ALL_SEGMENTS) {
      console.log(`  [${seg.id}] (${seg.slug.padEnd(16)}) ${seg.titleEn}`);
      console.log(`      ${seg.titleAr}`);
    }
    console.log('\nExample: npm run test:live -- --only=01,05,10\n');
    return;
  }

  const selectedSegments =
    args.onlyTokens.length === 0
      ? ALL_SEGMENTS
      : ALL_SEGMENTS.filter((seg) =>
          args.onlyTokens.some(
            (tok) =>
              seg.id === tok ||
              seg.id === tok.padStart(2, '0') ||
              seg.slug.toLowerCase() === tok ||
              seg.slug.toLowerCase().includes(tok)
          )
        );

  if (selectedSegments.length === 0) {
    console.error(`❌ No live test segments matched --only=${args.onlyTokens.join(',')}. Use --list to view segments.`);
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const artifactsDir = path.join(__dirname, 'artifacts', stamp);
  fs.mkdirSync(artifactsDir, { recursive: true });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-live-qa-'));
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });

  let serverChild: ChildProcess | null = null;
  let serverProxy: any = null;
  let baseUrl = args.baseUrl;
  let dbPath = path.join(dataDir, 'lab.db');

  console.log('\n=========================================================================');
  console.log(` 🚀 LABRYO LIMS v${appVersion} (Schema v${schemaVersion}) — LIVE SEGMENTED TEST SUITE`);
  console.log(` 📦 Segments to run: ${selectedSegments.length}/${ALL_SEGMENTS.length} (${selectedSegments.map((s) => s.id).join(', ')})`);
  console.log(` 📁 Artifacts: ${artifactsDir}`);
  console.log('=========================================================================\n');

  const startedAt = Date.now();
  let harness: LiveHarness | null = null;

  try {
    if (!baseUrl) {
      console.log('🔧 [SETUP] Provisioning isolated SQLite v153 database in os.tmpdir()...');
      dbPath = provisionIsolatedDb(dataDir);
      if (scale) {
        const { seedIsolatedScale } = await import('../stress/isolatedScale');
        await seedIsolatedScale(dataDir, dbPath, scale);
      }
      console.log(`🔧 [SETUP] Starting REAL production Next.js server (${args.devMode ? 'dev' : 'next start'}) behind TrustedSocketProxy...`);
      const started = await startLiveServer({
        dataDir,
        dbPath,
        artifactsDir,
        devMode: args.devMode,
      });
      baseUrl = started.baseUrl;
      serverChild = started.child;
      serverProxy = started.proxy;
      console.log(`✅ [SETUP] Live production server + TrustedSocketProxy ready at ${baseUrl}\n`);
    } else {
      console.log(`🌐 [SETUP] Attaching to external live server: ${baseUrl}\n`);
    }

    if (scale) {
      const { measureIsolatedScale } = await import('../stress/isolatedScale');
      await measureIsolatedScale(baseUrl, dbPath, artifactsDir, Number(scale));
      return;
    }

    harness = new LiveHarness({
      baseUrl,
      rootDir: ROOT,
      dataDir,
      dbPath,
      artifactsDir,
      headless: !args.headed,
      expectedVersion: appVersion,
      expectedSchemaVersion: schemaVersion,
    });
    await harness.initBrowser();

    for (const seg of selectedSegments) {
      harness.currentSegmentId = seg.id;
      harness.currentSegmentTitle = `${seg.titleEn} | ${seg.titleAr}`;
      console.log(`\n━━━ Segment [${seg.id}] ${seg.titleEn} ━━━`);
      console.log(`    ${seg.titleAr}`);
      try {
        await seg.run(harness);
      } catch (err: any) {
        harness.checks.push({
          segmentId: seg.id,
          segmentTitle: harness.currentSegmentTitle,
          name: `Segment [${seg.id}] uncaught setup/runner error`,
          ok: false,
          skipped: false,
          durationMs: 0,
          details: String(err?.stack || err?.message || err),
        });
        console.error(`   ❌ [UNCAUGHT SEGMENT ERROR] ${err?.message || err}`);
      }
    }
  } finally {
    if (harness) {
      await harness.closeBrowser();
    }
    if (serverChild) {
      // Request clean graceful shutdown first so Chromium/SQLite handles close cleanly
      if (baseUrl) {
        await fetch(`${baseUrl}/api/internal/shutdown`, { method: 'POST' }).catch(() => undefined);
        await sleep(500);
      }
      stopChild(serverChild);
    }
    if (serverProxy) {
      await serverProxy.stop().catch(() => undefined);
    }
    safeRm(tmpRoot);
  }

  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (!harness) {
    console.error('❌ Live harness failed to initialize before running tests.');
    process.exit(1);
  }

  const report = harness.writeReport();
  console.log('\n=========================================================================');
  console.log(` 📊 LIVE SUITE SUMMARY (v${appVersion}) — ${totalSec}s`);
  console.log('=========================================================================');
  for (const seg of report.summary.bySegment) {
    const icon = seg.failed === 0 ? '✅' : '❌';
    console.log(
      `  ${icon} [${seg.id}] ${String(seg.passed).padStart(2)}/${String(seg.total).padEnd(2)} passed (${(seg.durationMs / 1000).toFixed(1)}s) — ${seg.title.split('|')[0].trim()}`
    );
  }
  console.log('-------------------------------------------------------------------------');
  console.log(
    `  TOTAL: ${report.summary.passed}/${report.summary.total} PASSED | ${report.summary.failed} FAILED | ${report.summary.skipped} SKIPPED`
  );
  console.log(`  Markdown Report: ${report.markdownPath}`);
  console.log(`  JSON Report:     ${report.jsonPath}`);
  console.log('=========================================================================\n');

  if (report.summary.failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal live test runner error:', err);
  process.exit(1);
});
