'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const SNAPSHOT_ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
const PRE_UPDATE_FILE_RE = /^pre_update_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)_(.+)$/;

const SQLITE_SNAPSHOT_FILES = ['lab.db', 'lab.db-wal', 'lab.db-shm', 'lab.db-journal'];
const JSON_SNAPSHOT_FILES = ['lab_store.json', 'lab_store.json.bak', 'config_lock_snapshot.json'];
const LIVE_DB_AND_LOCK_FILES = [
  'lab.db',
  'lab.db-wal',
  'lab.db-shm',
  'lab.db-journal',
  'lab.db.lock',
  'lab_store.json',
  'lab_store.json.bak',
  'config_lock_snapshot.json',
];

let activeRestorePromise = null;

function isValidSnapshotId(snapshotId) {
  return typeof snapshotId === 'string' && SNAPSHOT_ID_RE.test(snapshotId);
}

function parseStampToIso(stamp) {
  if (!isValidSnapshotId(stamp)) return null;
  const m = stamp.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  if (!m) return null;
  return `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`;
}

function isAllowedLoopbackSenderUrl(rawUrl, webPort) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') return false;
    if (webPort !== undefined && webPort !== null) {
      const actualPort = parsed.port ? Number(parsed.port) : 80;
      if (actualPort !== Number(webPort)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Chunked streaming SHA-256 (4 MiB buffer) so multi-gigabyte SQLite DBs never hit V8's 2 GiB Buffer OOM limit (AUD-11).
 */
function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const CHUNK_SIZE = 4 * 1024 * 1024;
  const buf = Buffer.allocUnsafe(CHUNK_SIZE);
  const fd = fs.openSync(filePath, 'r');
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, null)) > 0) {
      hash.update(bytesRead === CHUNK_SIZE ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function copyFileAtomicFsync(srcPath, destPath) {
  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${destPath}.restore-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  try {
    fs.copyFileSync(srcPath, tmpPath);
    let fd = null;
    try {
      fd = fs.openSync(tmpPath, 'r+');
      fs.fsyncSync(fd);
    } catch {
      // Best-effort fsync on platforms/filesystems that restrict r+ sync
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function moveFileSafe(srcPath, destPath) {
  if (!fs.existsSync(srcPath)) return false;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.renameSync(srcPath, destPath);
    return true;
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      copyFileAtomicFsync(srcPath, destPath);
      fs.unlinkSync(srcPath);
      return true;
    }
    throw err;
  }
}

function safeRmDirSync(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  for (let i = 0; i < 3; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      // ignore transient handle release on Windows
    }
  }
}

function parsePreUpdateSnapshotGroups(backupsDir) {
  if (!backupsDir || !fs.existsSync(backupsDir)) {
    return [];
  }

  let entries = [];
  try {
    entries = fs.readdirSync(backupsDir);
  } catch {
    return [];
  }

  const groupMap = new Map();

  for (const name of entries) {
    const m = PRE_UPDATE_FILE_RE.exec(name);
    if (!m) continue;
    const snapshotId = m[1];
    const logicalName = m[2];
    if (!groupMap.has(snapshotId)) {
      groupMap.set(snapshotId, new Map());
    }
    groupMap.get(snapshotId).set(logicalName, path.join(backupsDir, name));
  }

  const groups = [];
  for (const [snapshotId, fileMap] of groupMap.entries()) {
    let totalSizeBytes = 0;
    const files = [];
    for (const [logicalName, fullPath] of fileMap.entries()) {
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        totalSizeBytes += st.size;
        files.push({
          logicalName,
          fileName: path.basename(fullPath),
          sizeBytes: st.size,
        });
      } catch {}
    }

    let manifest = null;
    const manifestPath = fileMap.get('manifest.json');
    if (manifestPath && fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          manifest = parsed;
        }
      } catch {
        manifest = null;
      }
    }

    const hasSqliteDb = fileMap.has('lab.db');
    const hasJsonStore = fileMap.has('lab_store.json');
    if (!hasSqliteDb && !hasJsonStore) {
      continue;
    }

    groups.push({
      snapshotId,
      createdAt: (manifest && typeof manifest.createdAt === 'string' && manifest.createdAt) || parseStampToIso(snapshotId),
      fromVersion: (manifest && typeof manifest.fromVersion === 'string' && manifest.fromVersion) || null,
      targetVersion: (manifest && typeof manifest.targetVersion === 'string' && manifest.targetVersion) || null,
      channel: (manifest && typeof manifest.channel === 'string' && manifest.channel) || null,
      arch: (manifest && typeof manifest.arch === 'string' && manifest.arch) || null,
      quiesced: manifest && typeof manifest.quiesced === 'boolean' ? manifest.quiesced : null,
      hasSqliteDb,
      hasWal: fileMap.has('lab.db-wal'),
      hasShm: fileMap.has('lab.db-shm'),
      hasJsonStore,
      hasConfigLock: fileMap.has('config_lock_snapshot.json'),
      hasDisplayZoom: fileMap.has('display-zoom.json'),
      hasManifest: Boolean(manifest),
      sizeBytes: totalSizeBytes,
      files: files.sort((a, b) => a.logicalName.localeCompare(b.logicalName)),
    });
  }

  groups.sort((a, b) => b.snapshotId.localeCompare(a.snapshotId));
  return groups;
}

function resolvePrismaClientPath({ resourcesPath, rootDir } = {}) {
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'engine', 'standalone', 'node_modules', '@prisma', 'client') : null,
    resourcesPath ? path.join(resourcesPath, 'engine', 'node_modules', '@prisma', 'client') : null,
    rootDir ? path.join(rootDir, 'node_modules', '@prisma', 'client') : null,
    rootDir ? path.join(rootDir, 'apps', 'web', 'node_modules', '@prisma', 'client') : null,
    path.resolve(__dirname, '..', '..', '..', 'node_modules', '@prisma', 'client'),
    path.resolve(__dirname, '..', '..', 'web', 'node_modules', '@prisma', 'client'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    return require.resolve('@prisma/client');
  } catch {
    return null;
  }
}

function runSqliteTempVerification({
  tempDbPath,
  runtimeExe,
  useElectronRunAsNode = false,
  prismaClientPath,
  // Batch 4 (AUD-10): 10-minute verification timeout so 5-10 year (>1GB) databases never fail falsely
  timeoutMs = 600000,
}) {
  return new Promise((resolve) => {
    if (!tempDbPath || !fs.existsSync(tempDbPath)) {
      return resolve({ ok: false, error: 'ملف قاعدة البيانات المؤقت غير موجود للتحقق.' });
    }

    const resolvedPrisma = prismaClientPath || resolvePrismaClientPath({ resourcesPath: process.resourcesPath });
    if (!resolvedPrisma) {
      return resolve({ ok: false, error: 'تعذر العثور على محرك التحقق @prisma/client لفحص سلامة النسخة.' });
    }

    const dbUrl = `file:${tempDbPath.replace(/\\/g, '/')}?connection_limit=1&socket_timeout=600000&busy_timeout=15000`;
    const helperScript = `
const { PrismaClient } = require(process.env.LABRYO_PRISMA_CLIENT_PATH);
(async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try {
    await prisma.$connect();
    await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
    const qcRows = await prisma.$queryRawUnsafe('PRAGMA quick_check(1);');
    const qcValues = (Array.isArray(qcRows) ? qcRows : []).map((r) => String(Object.values(r)[0] || '').trim().toLowerCase());
    const quickCheckOk = qcValues.length > 0 && qcValues.every((v) => v === 'ok');
    const tableRows = await prisma.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table';");
    const tables = (Array.isArray(tableRows) ? tableRows : []).map((r) => String(r.name || ''));
    const required = ['Patient', 'Sample', 'Settings', 'TestCatalog'];
    const missingTables = required.filter((t) => !tables.includes(t));
    const uvRows = await prisma.$queryRawUnsafe('PRAGMA user_version;');
    const userVersion = Number(Object.values((uvRows && uvRows[0]) || {})[0] || 0);
    let counts = { patients: 0, samples: 0, tests: 0 };
    if (missingTables.length === 0) {
      const pRows = await prisma.$queryRawUnsafe('SELECT COUNT(*) as c FROM "Patient";');
      const sRows = await prisma.$queryRawUnsafe('SELECT COUNT(*) as c FROM "Sample";');
      const tRows = await prisma.$queryRawUnsafe('SELECT COUNT(*) as c FROM "TestCatalog";');
      counts = {
        patients: Number((pRows && pRows[0] && pRows[0].c) || 0),
        samples: Number((sRows && sRows[0] && sRows[0].c) || 0),
        tests: Number((tRows && tRows[0] && tRows[0].c) || 0),
      };
    }
    const ok = quickCheckOk && missingTables.length === 0;
    const result = {
      ok,
      quickCheck: qcValues.join('; '),
      missingTables,
      userVersion,
      counts,
    };
    process.stdout.write('LABRYO_VERIFY_JSON:' + JSON.stringify(result) + '\\n');
    await prisma.$disconnect();
    process.exit(ok ? 0 : 2);
  } catch (err) {
    try { await prisma.$disconnect(); } catch {}
    process.stdout.write('LABRYO_VERIFY_JSON:' + JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }) + '\\n');
    process.exit(1);
  }
})();
`;

    const exe = runtimeExe || process.execPath;
    const childEnv = {
      ...process.env,
      DATABASE_URL: dbUrl,
      LABRYO_PRISMA_CLIENT_PATH: resolvedPrisma,
      NODE_SKIP_PLATFORM_CHECK: '1',
    };
    if (useElectronRunAsNode) {
      childEnv.ELECTRON_RUN_AS_NODE = '1';
    } else {
      delete childEnv.ELECTRON_RUN_AS_NODE;
    }

    execFile(
      exe,
      ['-e', helperScript],
      {
        env: childEnv,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        const text = String(stdout || '');
        const marker = 'LABRYO_VERIFY_JSON:';
        const idx = text.lastIndexOf(marker);
        if (idx !== -1) {
          const line = text.slice(idx + marker.length).split(/\r?\n/)[0].trim();
          try {
            const parsed = JSON.parse(line);
            if (parsed && parsed.ok) {
              return resolve(parsed);
            }
            const reason =
              parsed?.error ||
              (parsed?.missingTables?.length
                ? `الجداول الأساسية مفقودة في النسخة الاحتياطية: ${parsed.missingTables.join(', ')}`
                : parsed?.quickCheck
                  ? `فشل فحص سلامة SQLite (PRAGMA quick_check): ${parsed.quickCheck}`
                  : 'فشل التحقق من سلامة قاعدة البيانات');
            return resolve({ ok: false, error: reason, details: parsed });
          } catch {}
        }
        return resolve({
          ok: false,
          error: (stderr || err?.message || 'تعذر تشغيل فحص سلامة قاعدة البيانات المؤقتة').trim(),
        });
      }
    );
  });
}

async function verifySiblingDbOnTemp({
  siblingDbPath,
  runtimeExe,
  useElectronRunAsNode = false,
  prismaClientPath,
  verifySqliteFn,
}) {
  if (!siblingDbPath || !fs.existsSync(siblingDbPath)) {
    return { ok: false, error: 'ملف قاعدة البيانات المصدر غير موجود.' };
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-sibling-verify-'));
  try {
    const srcDir = path.dirname(siblingDbPath);
    const baseName = path.basename(siblingDbPath);
    const tempDbPath = path.join(tempDir, 'lab.db');
    fs.copyFileSync(siblingDbPath, tempDbPath);
    for (const suffix of ['-wal', '-shm', '-journal']) {
      const sidecar = path.join(srcDir, `${baseName}${suffix}`);
      if (fs.existsSync(sidecar)) {
        fs.copyFileSync(sidecar, path.join(tempDir, `lab.db${suffix}`));
      }
    }

    const res =
      typeof verifySqliteFn === 'function'
        ? await verifySqliteFn({ tempDbPath, tempDir })
        : await runSqliteTempVerification({
            tempDbPath,
            runtimeExe,
            useElectronRunAsNode,
            prismaClientPath,
          });

    if (!res || !res.ok) {
      safeRmDirSync(tempDir);
      return { ok: false, error: res?.error || 'فشل التحقق من سلامة قاعدة البيانات في المجلد البديل.' };
    }
    return {
      ok: true,
      tempDir,
      tempDbPath,
      quickCheck: res.quickCheck || 'ok',
      userVersion: res.userVersion ?? 0,
      counts: res.counts || { patients: 0, samples: 0, tests: 0 },
    };
  } catch (err) {
    safeRmDirSync(tempDir);
    return { ok: false, error: err?.message || String(err) };
  }
}

async function verifyPreUpdateSnapshotOnTemp({
  backupsDir,
  snapshotId,
  isIa32 = false,
  runtimeExe,
  useElectronRunAsNode = false,
  prismaClientPath,
  verifySqliteFn,
}) {
  if (!isValidSnapshotId(snapshotId)) {
    return { ok: false, error: 'معرّف النسخة الاحتياطية غير صالح.' };
  }
  if (!backupsDir || !fs.existsSync(backupsDir)) {
    return { ok: false, error: 'مجلد النسخ الاحتياطية غير موجود.' };
  }

  const prefix = `pre_update_${snapshotId}_`;
  const resolveSnapFile = (logicalName) => path.join(backupsDir, `${prefix}${logicalName}`);

  let manifest = null;
  const manifestPath = resolveSnapFile('manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      return { ok: false, error: 'ملف بيان النسخة الاحتياطية (manifest.json) تالف ولا يمكن قراءته.' };
    }
  }

  // Verify SHA-256 checksums for all manifest-declared files before copying
  if (manifest && Array.isArray(manifest.files)) {
    for (const entry of manifest.files) {
      if (!entry || typeof entry.logicalName !== 'string') continue;
      const expectedSha = typeof entry.sha256 === 'string' ? entry.sha256.trim().toLowerCase() : '';
      const filePath = resolveSnapFile(entry.logicalName);
      if (!fs.existsSync(filePath)) {
        return {
          ok: false,
          error: `ملف مفقود من لقطة ما قبل التحديث (${entry.logicalName})؛ لا يمكن استعادة لقطة ناقصة.`,
        };
      }
      if (expectedSha && /^[0-9a-f]{64}$/.test(expectedSha)) {
        const actualSha = sha256FileSync(filePath).toLowerCase();
        if (actualSha !== expectedSha) {
          return {
            ok: false,
            error: `تعارض بصمة التحقق SHA-256 للملف (${entry.logicalName}) — النسخة الاحتياطية تالفة أو معدّلة.`,
          };
        }
      }
    }
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-restore-verify-'));
  try {
    if (isIa32) {
      const storeSrc = resolveSnapFile('lab_store.json');
      if (!fs.existsSync(storeSrc)) {
        safeRmDirSync(tempDir);
        return { ok: false, error: 'ملف قاعدة البيانات للنسخة 32-bit (lab_store.json) مفقود من هذه اللقطة.' };
      }
      const tempStorePath = path.join(tempDir, 'lab_store.json');
      fs.copyFileSync(storeSrc, tempStorePath);
      let parsed = null;
      try {
        parsed = JSON.parse(fs.readFileSync(tempStorePath, 'utf8'));
      } catch {
        safeRmDirSync(tempDir);
        return { ok: false, error: 'ملف lab_store.json في النسخة الاحتياطية تالف ولا يمكن تحليله.' };
      }
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.patients) ||
        !Array.isArray(parsed.samples) ||
        !parsed.settings ||
        typeof parsed.settings !== 'object'
      ) {
        safeRmDirSync(tempDir);
        return { ok: false, error: 'بنية ملف lab_store.json غير مكتملة (patients/samples/settings).' };
      }
      return {
        ok: true,
        mode: 'ia32',
        tempDir,
        tempStorePath,
        userVersion: 0,
        counts: {
          patients: parsed.patients.length,
          samples: parsed.samples.length,
          tests: Array.isArray(parsed.tests) ? parsed.tests.length : 0,
        },
        manifest,
      };
    }

    const dbSrc = resolveSnapFile('lab.db');
    if (!fs.existsSync(dbSrc)) {
      safeRmDirSync(tempDir);
      return { ok: false, error: 'ملف قاعدة البيانات SQLite (lab.db) مفقود من هذه اللقطة.' };
    }

    // CRITICAL: strip `pre_update_<stamp>_` prefix in temp dir so SQLite recognizes -wal/-shm sidecars
    const tempDbPath = path.join(tempDir, 'lab.db');
    for (const logicalName of SQLITE_SNAPSHOT_FILES) {
      const src = resolveSnapFile(logicalName);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(tempDir, logicalName));
      }
    }

    const verifyRes =
      typeof verifySqliteFn === 'function'
        ? await verifySqliteFn({ tempDbPath, tempDir, snapshotId })
        : await runSqliteTempVerification({
            tempDbPath,
            runtimeExe,
            useElectronRunAsNode,
            prismaClientPath,
          });

    if (!verifyRes || !verifyRes.ok) {
      safeRmDirSync(tempDir);
      return {
        ok: false,
        error: verifyRes?.error || 'فشل فحص سلامة قاعدة البيانات المؤقتة (PRAGMA quick_check).',
      };
    }

    return {
      ok: true,
      mode: 'x64',
      tempDir,
      tempDbPath,
      quickCheck: verifyRes.quickCheck || 'ok',
      userVersion: verifyRes.userVersion ?? 0,
      counts: verifyRes.counts || { patients: 0, samples: 0, tests: 0 },
      manifest,
    };
  } catch (err) {
    safeRmDirSync(tempDir);
    return { ok: false, error: err?.message || String(err) };
  }
}

function isLiveLockHeld(dataDir) {
  try {
    const lockPath = path.join(dataDir, 'lab.db.lock');
    if (!fs.existsSync(lockPath)) {
      return { held: false, pid: null };
    }
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw);
    const pid = Number(parsed?.pid);
    if (!Number.isInteger(pid) || pid <= 0) {
      return { held: false, pid: null };
    }
    try {
      process.kill(pid, 0);
      return { held: true, pid };
    } catch (err) {
      if (err && err.code === 'EPERM') {
        return { held: true, pid };
      }
      return { held: false, pid };
    }
  } catch {
    return { held: false, pid: null };
  }
}

async function executeAtomicPreUpdateRestore({
  dataDir,
  userDataDir,
  snapshotId,
  isLanClientMode = false,
  isIa32 = false,
  confirmFn,
  setRestoreInProgress,
  stopServicesFn,
  waitForQuiescenceFn,
  startServicesFn,
  waitForReadyFn,
  reloadUiFn,
  onProgress,
  runtimeExe,
  useElectronRunAsNode = false,
  prismaClientPath,
  verifySqliteFn,
  simulateFailureStage = null,
}) {
  if (isLanClientMode) {
    return {
      success: false,
      code: 'RESTORE_HOST_ONLY',
      error: 'استعادة نسخ ما قبل التحديث متاحة حصراً على الحاسوب الرئيسي (Host) ومعطّلة على أجهزة الشبكة (LAN Client).',
    };
  }

  if (activeRestorePromise) {
    return {
      success: false,
      code: 'RESTORE_IN_PROGRESS',
      error: 'توجد عملية استعادة قيد التنفيذ بالفعل، يرجى الانتظار حتى تكتمل.',
    };
  }

  if (!isValidSnapshotId(snapshotId)) {
    return {
      success: false,
      code: 'INVALID_SNAPSHOT_ID',
      error: 'معرّف النسخة الاحتياطية غير صالح.',
    };
  }

  const emitProgress = (stage, message) => {
    try {
      if (typeof onProgress === 'function') {
        onProgress({ stage, message, snapshotId, timestamp: new Date().toISOString() });
      }
    } catch {}
  };

  const runRestore = async () => {
    const backupsDir = path.join(dataDir, 'backups');
    const groups = parsePreUpdateSnapshotGroups(backupsDir);
    const targetGroup = groups.find((g) => g.snapshotId === snapshotId) || null;
    if (!targetGroup) {
      return {
        success: false,
        code: 'SNAPSHOT_NOT_FOUND',
        error: 'لم يتم العثور على لقطة ما قبل التحديث المطلوبة.',
      };
    }

    // Phase 0: Verify snapshot integrity in an isolated temp folder BEFORE touching the running system
    emitProgress('verifying_snapshot', 'جاري فحص سلامة النسخة الاحتياطية في مجلد معزول قبل إيقاف الخادم...');
    const verifyRes = await verifyPreUpdateSnapshotOnTemp({
      backupsDir,
      snapshotId,
      isIa32,
      runtimeExe,
      useElectronRunAsNode,
      prismaClientPath,
      verifySqliteFn,
    });

    if (!verifyRes.ok) {
      return {
        success: false,
        code: 'SNAPSHOT_VERIFICATION_FAILED',
        error: verifyRes.error || 'فشل فحص سلامة النسخة الاحتياطية.',
      };
    }

    let restoreFlagSet = false;
    let rollbackDir = null;
    let rollbackZoomMoved = false;
    let safetyBackupDir = null;

    const cleanupTemp = () => {
      safeRmDirSync(verifyRes.tempDir);
    };

    try {
      // Double confirmation before stopping live backend
      if (typeof confirmFn === 'function') {
        const confirmed = await confirmFn({
          snapshotId,
          group: targetGroup,
          verifyRes,
        });
        if (!confirmed) {
          return { success: false, cancelled: true };
        }
      }

      // Phase 1: Stop backend, deviceBridge, LAN responder, and Windows services
      if (typeof setRestoreInProgress === 'function') {
        setRestoreInProgress(true);
        restoreFlagSet = true;
      }
      emitProgress('stopping_services', 'جاري إيقاف المحرك الداخلي وخدمات المختبر بأمان...');

      if (typeof stopServicesFn === 'function') {
        await stopServicesFn();
      }

      if (typeof waitForQuiescenceFn === 'function') {
        await waitForQuiescenceFn(dataDir, 4000);
      }

      const lockState = isLiveLockHeld(dataDir);
      if (lockState.held) {
        if (typeof setRestoreInProgress === 'function') {
          setRestoreInProgress(false);
          restoreFlagSet = false;
        }
        if (typeof startServicesFn === 'function') {
          await startServicesFn();
        }
        return {
          success: false,
          code: 'DB_LOCK_HELD',
          error: `قاعدة البيانات ما زالت مقفلة بواسطة العملية النشطة (PID ${lockState.pid}). تم إلغاء الاستعادة وإعادة تشغيل النظام دون تعديل أي بيانات.`,
        };
      }

      // Phase 2: Create a full safety backup of the current live DB before swapping anything
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      safetyBackupDir = path.join(backupsDir, `safety_restore_${stamp}`);
      emitProgress('creating_safety_backup', 'جاري حفظ نسخة أمان إضافية لقاعدة البيانات الحالية قبل الاستبدال...');
      try {
        fs.mkdirSync(safetyBackupDir, { recursive: true });
        for (const f of [...SQLITE_SNAPSHOT_FILES, ...JSON_SNAPSHOT_FILES]) {
          const src = path.join(dataDir, f);
          if (fs.existsSync(src)) {
            copyFileAtomicFsync(src, path.join(safetyBackupDir, f));
          }
        }
        if (userDataDir) {
          const liveZoom = path.join(userDataDir, 'display-zoom.json');
          if (fs.existsSync(liveZoom)) {
            copyFileAtomicFsync(liveZoom, path.join(safetyBackupDir, 'display-zoom.json'));
          }
        }
      } catch (safetyErr) {
        if (typeof setRestoreInProgress === 'function') {
          setRestoreInProgress(false);
          restoreFlagSet = false;
        }
        if (typeof startServicesFn === 'function') {
          await startServicesFn();
        }
        return {
          success: false,
          code: 'SAFETY_BACKUP_FAILED',
          error: `تعذر إنشاء نسخة الأمان قبل الاستعادة: ${safetyErr?.message || safetyErr}`,
        };
      }

      // Phase 3: Same-volume atomic swap with rollback staging directory
      emitProgress('swapping_files', 'جاري استبدال ملفات قاعدة البيانات ذرّياً...');
      rollbackDir = path.join(dataDir, `.restore_rollback_${stamp}`);
      fs.mkdirSync(rollbackDir, { recursive: true });

      const performRollback = async (causeMessage) => {
        emitProgress('rolling_back', 'حدث خطأ أثناء الاستعادة — جاري التراجع التلقائي واسترجاع الوضع السابق...');
        try {
          if (typeof stopServicesFn === 'function') {
            await stopServicesFn();
          }
        } catch {}

        // Remove any partial files written during failed restore
        for (const f of LIVE_DB_AND_LOCK_FILES) {
          const p = path.join(dataDir, f);
          try {
            if (fs.existsSync(p)) fs.unlinkSync(p);
          } catch {}
        }

        // Restore original files from rollbackDir
        if (rollbackDir && fs.existsSync(rollbackDir)) {
          for (const f of LIVE_DB_AND_LOCK_FILES) {
            const backed = path.join(rollbackDir, f);
            if (fs.existsSync(backed)) {
              try {
                moveFileSafe(backed, path.join(dataDir, f));
              } catch {}
            }
          }
          if (rollbackZoomMoved && userDataDir) {
            const backedZoom = path.join(rollbackDir, 'display-zoom.json');
            if (fs.existsSync(backedZoom)) {
              try {
                moveFileSafe(backedZoom, path.join(userDataDir, 'display-zoom.json'));
              } catch {}
            }
          }
          safeRmDirSync(rollbackDir);
        }

        if (typeof setRestoreInProgress === 'function') {
          setRestoreInProgress(false);
          restoreFlagSet = false;
        }
        if (typeof startServicesFn === 'function') {
          try {
            await startServicesFn();
          } catch {}
        }
        if (typeof waitForReadyFn === 'function') {
          try {
            await waitForReadyFn(20000);
          } catch {}
        }
        return {
          success: false,
          rolledBack: true,
          code: 'RESTORE_FAILED_ROLLED_BACK',
          safetyBackupDir,
          error: `تعذر إكمال الاستعادة وتم التراجع تلقائياً إلى وضعك السابق بنجاح: ${causeMessage}`,
        };
      };

      try {
        // Move all current live DB/lock/config-lock files into same-volume rollbackDir
        for (const f of LIVE_DB_AND_LOCK_FILES) {
          const livePath = path.join(dataDir, f);
          if (fs.existsSync(livePath)) {
            moveFileSafe(livePath, path.join(rollbackDir, f));
          }
        }

        if (userDataDir) {
          const liveZoom = path.join(userDataDir, 'display-zoom.json');
          if (fs.existsSync(liveZoom)) {
            moveFileSafe(liveZoom, path.join(rollbackDir, 'display-zoom.json'));
            rollbackZoomMoved = true;
          }
        }

        if (simulateFailureStage === 'swap') {
          throw new Error('Simulated swap failure');
        }

        const prefix = `pre_update_${snapshotId}_`;
        if (isIa32) {
          copyFileAtomicFsync(verifyRes.tempStorePath, path.join(dataDir, 'lab_store.json'));
          const bakSrc = path.join(backupsDir, `${prefix}lab_store.json.bak`);
          if (fs.existsSync(bakSrc)) {
            copyFileAtomicFsync(bakSrc, path.join(dataDir, 'lab_store.json.bak'));
          }
        } else {
          // Copy verified WAL-checkpointed single-file lab.db (no stale -wal/-shm sidecars)
          copyFileAtomicFsync(verifyRes.tempDbPath, path.join(dataDir, 'lab.db'));
        }

        // Restore matching config_lock_snapshot.json ONLY if present in this snapshot;
        // if absent, leaving it removed prevents post-update config_lock from overwriting restored settings!
        const snapConfigLock = path.join(backupsDir, `${prefix}config_lock_snapshot.json`);
        if (fs.existsSync(snapConfigLock)) {
          copyFileAtomicFsync(snapConfigLock, path.join(dataDir, 'config_lock_snapshot.json'));
        }

        // Restore matching display-zoom.json if present in snapshot (otherwise keep prior zoom preference)
        const snapZoom = path.join(backupsDir, `${prefix}display-zoom.json`);
        if (userDataDir && fs.existsSync(snapZoom)) {
          copyFileAtomicFsync(snapZoom, path.join(userDataDir, 'display-zoom.json'));
        } else if (userDataDir && rollbackZoomMoved) {
          const backedZoom = path.join(rollbackDir, 'display-zoom.json');
          if (fs.existsSync(backedZoom)) {
            copyFileAtomicFsync(backedZoom, path.join(userDataDir, 'display-zoom.json'));
          }
        }

        // Phase 4: Restart backend and verify /ready?db=1
        emitProgress('restarting_backend', 'جاري إعادة تشغيل محرك النظام والتحقق من جاهزية قاعدة البيانات...');
        if (typeof setRestoreInProgress === 'function') {
          setRestoreInProgress(false);
          restoreFlagSet = false;
        }
        if (typeof startServicesFn === 'function') {
          await startServicesFn();
        }
        const readyOk =
          simulateFailureStage === 'ready'
            ? false
            : typeof waitForReadyFn === 'function'
              ? await waitForReadyFn(30000)
              : true;

        if (!readyOk) {
          return await performRollback('لم يستجب المحرك الداخلي لفحص الجاهزية (/ready?db=1) خلال المهلة المحددة.');
        }

        // Success: remove temporary rollback staging dir (keep safetyBackupDir in backups/)
        safeRmDirSync(rollbackDir);
        emitProgress('reloading_ui', 'اكتملت الاستعادة بنجاح — جاري إعادة تحميل الواجهة...');

        if (typeof reloadUiFn === 'function') {
          setTimeout(() => {
            try {
              reloadUiFn();
            } catch {}
          }, 350);
        }

        return {
          success: true,
          snapshotId,
          safetyBackupDir,
          userVersion: verifyRes.userVersion,
          counts: verifyRes.counts,
        };
      } catch (swapOrStartErr) {
        return await performRollback(swapOrStartErr?.message || String(swapOrStartErr));
      }
    } finally {
      if (restoreFlagSet && typeof setRestoreInProgress === 'function') {
        try {
          setRestoreInProgress(false);
        } catch {}
      }
      cleanupTemp();
    }
  };

  activeRestorePromise = runRestore().finally(() => {
    activeRestorePromise = null;
  });

  return activeRestorePromise;
}

module.exports = {
  SNAPSHOT_ID_RE,
  isValidSnapshotId,
  parseStampToIso,
  isAllowedLoopbackSenderUrl,
  sha256FileSync,
  copyFileAtomicFsync,
  parsePreUpdateSnapshotGroups,
  resolvePrismaClientPath,
  runSqliteTempVerification,
  verifySiblingDbOnTemp,
  verifyPreUpdateSnapshotOnTemp,
  isLiveLockHeld,
  executeAtomicPreUpdateRestore,
};
