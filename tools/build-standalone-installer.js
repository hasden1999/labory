#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const { execSync, spawn, execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { copyWhatsAppRuntime, verifyWhatsAppRuntimeClosure } = require('./lib/whatsapp-runtime-bundler');
const {
  computeBaseRuntimeFingerprint,
  writeBaseRuntimeManifest,
} = require('./lib/runtime-fingerprint');
const { buildPatchInstaller } = require('./build-patch-installer');

function logStep(step, message) {
  console.log(`\n======================================================`);
  console.log(`  [${step}] ${message}`);
  console.log(`======================================================`);
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function safeWriteFileSync(filePath, content, options) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const maxRetries = 10;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      fs.writeFileSync(filePath, content, options);
      return;
    } catch (err) {
      if (attempt === maxRetries) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

// -------------------------------------------------------------
// Phase 1 (P0): Clean seed SQLite database preparation
// -------------------------------------------------------------
function sqliteTableExists(db, tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ? LIMIT 1")
    .get(tableName);
  return Boolean(row && row.name);
}

function sqliteColumnExists(db, tableName, columnName) {
  if (!sqliteTableExists(db, tableName)) return false;
  const cols = db.prepare(`PRAGMA table_info("${tableName}")`).all();
  return cols.some((c) => c.name === columnName);
}

function sanitizeSeedDatabaseFile(stagingDb, options = {}) {
  const minTestCatalogCount =
    typeof options.minTestCatalogCount === 'number' ? options.minTestCatalogCount : 140;

  const db = new DatabaseSync(stagingDb);

  const operationalTables = [
    'Patient',
    'Sample',
    'SampleTest',
    'SampleTube',
    'SampleAmendment',
    'SampleHistogram',
    'FinancialTransaction',
    'DebtRecord',
    'Debtor',
    'Expense',
    'CashDrawerShift',
    'InventoryLot',
    'InventoryTransaction',
    'IncomingResult',
    'DeviceRawLog',
    'Staff',
    'License',
    'ReferringDoctor',
    'ResultArchive',
    'AuditLog',
    'Session',
    'OutboxJob',
    'DailyFinancialSummary',
    'DailyTestUsageSummary',
    'TotalTestUsageSummary',
    'PatientArchiveIndex',
  ];

  let savedAuditTriggers = [];
  try {
    db.exec('PRAGMA foreign_keys = OFF;');

    // Temporarily disarm AuditLog immutability triggers so seed DB sanitization can purge dev rows,
    // then immediately re-arm them verbatim before VACUUM.
    savedAuditTriggers = db
      .prepare(
        `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'AuditLog' AND name IN ('audit_log_no_update', 'audit_log_no_delete')`
      )
      .all();
    for (const trg of savedAuditTriggers) {
      db.exec(`DROP TRIGGER IF EXISTS "${trg.name}";`);
    }

    const cleanedTables = [];
    for (const tbl of operationalTables) {
      if (sqliteTableExists(db, tbl)) {
        db.exec(`DELETE FROM "${tbl}";`);
        cleanedTables.push(tbl);
      }
    }

    for (const trg of savedAuditTriggers) {
      if (trg.sql) db.exec(trg.sql);
    }

    if (sqliteTableExists(db, 'patient_fts')) {
      try {
        db.exec(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);
      } catch {}
    }

    if (sqliteTableExists(db, 'SystemKV')) {
      db.exec(`
        DELETE FROM "SystemKV"
        WHERE "key" LIKE 'license:%'
           OR "key" LIKE 'counter:%'
           OR "key" LIKE 'auth:lockout:%'
           OR "key" LIKE 'staff:pin:%'
            OR "key" IN (
              'catalog:rangesSyncVersion',
              'catalog:appendSyncVersion',
              'catalog:userCategoryEditedIds',
              'catalog:userRangeEditedIds',
              'catalog:userDeletedIds',
              'config:lockSnapshot',
              'app:lastBootedVersion',
              'app:lastUpgradeReport',
              'migration:englishSectionsAndLocksV1'
            );
      `);
    }

    if (sqliteColumnExists(db, 'ReferenceRange', 'isUserEdited')) {
      db.exec('UPDATE "ReferenceRange" SET "isUserEdited" = 0 WHERE "isUserEdited" != 0;');
    }

    if (sqliteColumnExists(db, 'TestCatalog', 'active')) {
      db.exec('UPDATE "TestCatalog" SET "active" = 1 WHERE "active" = 0;');
    }

    if (sqliteTableExists(db, 'Settings')) {
      const resetClauses = [
        "labName = ''",
        "doctorName = ''",
        "phone = ''",
        "whatsappNumber = ''",
        "address = ''",
        "reportHeader = ''",
        "reportFooter = ''",
        "labLicense = ''",
      ];
      if (sqliteColumnExists(db, 'Settings', 'reportTemplate')) {
        resetClauses.push("reportTemplate = 'SANA_EDITORIAL_SWEEP'");
      }
      if (sqliteColumnExists(db, 'Settings', 'fontFamily')) {
        resetClauses.push("fontFamily = 'Alexandria'");
      }
      if (sqliteColumnExists(db, 'Settings', 'fontSize')) {
        resetClauses.push("fontSize = 'LARGE'");
      }
      if (sqliteColumnExists(db, 'Settings', 'printRangeScope')) {
        resetClauses.push("printRangeScope = 'APPLICABLE_ONLY'");
      }
      if (sqliteColumnExists(db, 'Settings', 'enableWatermark')) {
        resetClauses.push('enableWatermark = 1');
      }
      if (sqliteColumnExists(db, 'Settings', 'logoUrl')) {
        resetClauses.push("logoUrl = ''");
      }
      if (sqliteColumnExists(db, 'Settings', 'logoPath')) {
        resetClauses.push("logoPath = ''");
      }
      if (sqliteColumnExists(db, 'Settings', 'extendedJson')) {
        resetClauses.push(`extendedJson = '{"isConfigured":false}'`);
      }
      db.exec(`UPDATE "Settings" SET ${resetClauses.join(', ')};`);
    }

    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('VACUUM;');

    // Strict assertion checks
    const patientCount = sqliteTableExists(db, 'Patient')
      ? db.prepare('SELECT count(*) as c FROM "Patient"').get().c
      : 0;
    const sampleCount = sqliteTableExists(db, 'Sample')
      ? db.prepare('SELECT count(*) as c FROM "Sample"').get().c
      : 0;
    const staffCount = sqliteTableExists(db, 'Staff')
      ? db.prepare('SELECT count(*) as c FROM "Staff"').get().c
      : 0;
    const licenseCount = sqliteTableExists(db, 'License')
      ? db.prepare('SELECT count(*) as c FROM "License"').get().c
      : 0;
    const testCatalogCount = sqliteTableExists(db, 'TestCatalog')
      ? db.prepare('SELECT count(*) as c FROM "TestCatalog"').get().c
      : 0;

    if (patientCount !== 0 || sampleCount !== 0 || staffCount !== 0 || licenseCount !== 0) {
      throw new Error(
        `❌ فشل التحقق الصارم: الجداول التشغيلية ليست فارغة! Patient: ${patientCount}, Sample: ${sampleCount}, Staff: ${staffCount}, License: ${licenseCount}`
      );
    }

    if (testCatalogCount < minTestCatalogCount) {
      throw new Error(
        `❌ فشل التحقق الصارم: عدد فحوصات الكتالوج أقل من ${minTestCatalogCount} (الحالي: ${testCatalogCount})!`
      );
    }

    for (const tbl of cleanedTables) {
      const c = db.prepare(`SELECT count(*) as c FROM "${tbl}"`).get().c;
      if (c !== 0) {
        throw new Error(`❌ فشل التحقق الصارم: الجدول "${tbl}" يحتوي على ${c} سجل بعد التطهير!`);
      }
    }

    if (sqliteTableExists(db, 'SystemKV')) {
      const kvLicenseCount = db
        .prepare(`SELECT count(*) as c FROM "SystemKV" WHERE "key" LIKE 'license:%'`)
        .get().c;
      if (kvLicenseCount !== 0) {
        throw new Error(
          `❌ فشل التحقق الصارم: جدول SystemKV ما زال يحتوي على ${kvLicenseCount} مفتاح license:% بعد التطهير!`
        );
      }
      const kvCounterCount = db
        .prepare(`SELECT count(*) as c FROM "SystemKV" WHERE "key" LIKE 'counter:%'`)
        .get().c;
      if (kvCounterCount !== 0) {
        throw new Error(
          `❌ فشل التحقق الصارم: جدول SystemKV ما زال يحتوي على ${kvCounterCount} مفتاح counter:% بعد التطهير!`
        );
      }
      const kvDevStateCount = db
        .prepare(
          `SELECT count(*) as c FROM "SystemKV" WHERE "key" IN (
            'catalog:rangesSyncVersion',
            'catalog:appendSyncVersion',
            'catalog:userCategoryEditedIds',
            'catalog:userRangeEditedIds',
            'catalog:userDeletedIds',
            'config:lockSnapshot',
            'app:lastBootedVersion',
            'app:lastUpgradeReport',
            'migration:englishSectionsAndLocksV1'
          )`
        )
        .get().c;
      if (kvDevStateCount !== 0) {
        throw new Error(
          `❌ فشل التحقق الصارم: جدول SystemKV ما زال يحتوي على ${kvDevStateCount} مفتاح حالة تطويرية بعد التطهير!`
        );
      }
    }

    if (sqliteColumnExists(db, 'ReferenceRange', 'isUserEdited')) {
      const editedRangesCount = db
        .prepare('SELECT count(*) as c FROM "ReferenceRange" WHERE "isUserEdited" != 0')
        .get().c;
      if (editedRangesCount !== 0) {
        throw new Error(
          `❌ فشل التحقق الصارم: ما زالت هناك ${editedRangesCount} صفوف ReferenceRange.isUserEdited != 0 بعد التطهير!`
        );
      }
    }

    if (sqliteTableExists(db, 'Settings') && sqliteColumnExists(db, 'Settings', 'extendedJson')) {
      const settingsRows = db.prepare('SELECT labName, doctorName, phone, extendedJson FROM "Settings"').all();
      for (const row of settingsRows) {
        let parsedExt = null;
        try {
          parsedExt = JSON.parse(String(row.extendedJson || '{}'));
        } catch {
          parsedExt = null;
        }
        if (
          String(row.labName || '').trim() !== '' ||
          String(row.doctorName || '').trim() !== '' ||
          String(row.phone || '').trim() !== '' ||
          !parsedExt ||
          parsedExt.isConfigured !== false
        ) {
          throw new Error(
            `❌ فشل التحقق الصارم: إعدادات Settings لم يتم تصفيرها بالكامل (isConfigured=${parsedExt?.isConfigured}, labName=${row.labName})!`
          );
        }
      }
    }

    console.log(`  ✅ اجتاز التحقق الصارم: المرضى=0، العينات=0، الموظفين=0، التراخيص=0، مفاتيح SystemKV(license:*)=0.`);
    console.log(`  ✅ الحفاظ التام على كتالوج الفحوصات (${testCatalogCount} فحص) والتصنيفات والأجهزة.`);
    console.log(`  ✅ تصفير بيانات ملف المختبر وSettings.extendedJson بنجاح.`);
    return { testCatalogCount, cleanedTables };
  } finally {
    db.close();
  }
}

function prepareSanitizedSeedDatabase(rootDir, targetStandalone, engineDir) {
  const canonicalDbSrc = path.join(rootDir, 'apps', 'web', 'prisma', 'lab.db');
  const fallbackDbSrc = path.join(rootDir, 'apps', 'web', 'data', 'lab.db');
  const sqliteDbSrc =
    fs.existsSync(canonicalDbSrc) && fs.statSync(canonicalDbSrc).size > 10000
      ? canonicalDbSrc
      : fallbackDbSrc;
  if (!fs.existsSync(sqliteDbSrc) || fs.statSync(sqliteDbSrc).size <= 10000) {
    throw new Error(`❌ خطأ: قاعدة بيانات SQLite المصدر غير موجودة أو فارغة في: ${canonicalDbSrc}`);
  }

  const stagingDb = path.join(os.tmpdir(), `staging_sanitized_lab_${Date.now()}.db`);
  if (fs.existsSync(stagingDb)) fs.unlinkSync(stagingDb);
  fs.copyFileSync(sqliteDbSrc, stagingDb);

  console.log('🧹 تنظيف وتطهير جداول العمليات الحية (Operational Tables) لقاعدة بيانات العميل الجديد...');
  sanitizeSeedDatabaseFile(stagingDb);

  // Place sanitized database ONLY at canonical runtime seed path: targetStandalone/apps/web/data/lab.db
  // (Proven in apps/desktop/main.js seedSqliteDatabaseSync & apps/web/src/lib/prisma.ts — eliminates 2x redundant copies)
  const targetWebDataDir = path.join(targetStandalone, 'apps', 'web', 'data');
  if (!fs.existsSync(targetWebDataDir)) {
    fs.mkdirSync(targetWebDataDir, { recursive: true });
  }
  const primaryDbDest = path.join(targetWebDataDir, 'lab.db');
  fs.copyFileSync(stagingDb, primaryDbDest);
  console.log(`  ✅ تم وضع قاعدة البيانات المطهرة الوحيدة المعتمدة في: ${primaryDbDest}`);

  // Remove any stale redundant lab.db duplicates from earlier builds
  for (const staleDb of [
    path.join(targetStandalone, 'data', 'lab.db'),
    path.join(engineDir, 'data', 'lab.db'),
  ]) {
    if (fs.existsSync(staleDb)) {
      try {
        fs.unlinkSync(staleDb);
      } catch (e) {}
    }
  }

  try {
    fs.unlinkSync(stagingDb);
  } catch (e) {}
}

// -------------------------------------------------------------
// Phase 2: Engine bundling pruning
// -------------------------------------------------------------
function pruneEngineContents(rootDir, targetStandalone) {
  console.log('✂️ تنفيذ التقليم الانتقائي لحزم Prisma والمكتبات الإضافية...');

  // 1. Copy .prisma/client while excluding Linux binaries (*.so.node) and TypeScript declarations
  const prismaClientSrc = path.join(rootDir, 'node_modules', '.prisma');
  const prismaClientDest = path.join(targetStandalone, 'node_modules', '.prisma');
  if (fs.existsSync(prismaClientSrc)) {
    console.log('  -> نسخ محرك Prisma (.prisma) مع استبعاد ثنائيات لينكس (*.so.node)...');
    fs.cpSync(prismaClientSrc, prismaClientDest, {
      recursive: true,
      filter: (src) => !src.endsWith('.so.node') && !src.endsWith('.d.ts'),
    });
  }

  // 2. Copy @prisma/client runtime only (NOT @prisma/engines, fetch-engine, get-platform, generator-build, WASM, or binary engine)
  const atPrismaClientSrc = path.join(rootDir, 'node_modules', '@prisma', 'client');
  const atPrismaClientDest = path.join(targetStandalone, 'node_modules', '@prisma', 'client');
  if (fs.existsSync(atPrismaClientSrc)) {
    console.log('  -> نسخ مكتبة @prisma/client (محرك library الأصلي فقط)...');
    fs.cpSync(atPrismaClientSrc, atPrismaClientDest, { recursive: true });

    // Strip build-time generator and postinstall scripts
    for (const unusedSubdir of ['generator-build', 'scripts']) {
      const unusedDirPath = path.join(atPrismaClientDest, unusedSubdir);
      if (fs.existsSync(unusedDirPath)) {
        fs.rmSync(unusedDirPath, { recursive: true, force: true });
        console.log(`     ✂️ إزالة مجلد بناء Prisma غير المستخدم: @prisma/client/${unusedSubdir}`);
      }
    }

    // Prune ALL WASM engines (including unused query_engine_bg.sqlite.wasm), binary.js, and edge/browser runtimes
    // Runtime uses native N-API query_engine-windows.dll.node via runtime/library.js exclusively.
    const runtimeDir = path.join(atPrismaClientDest, 'runtime');
    if (fs.existsSync(runtimeDir)) {
      const runtimeFiles = fs.readdirSync(runtimeDir);
      const unusedRuntimeNames = new Set([
        'binary.js',
        'edge.js',
        'edge-esm.js',
        'wasm.js',
        'index-browser.js',
      ]);
      for (const file of runtimeFiles) {
        const isUnused =
          file.endsWith('.wasm') ||
          file.startsWith('query_engine_bg.') ||
          unusedRuntimeNames.has(file) ||
          file.endsWith('.d.ts') ||
          file.endsWith('.map');
        if (isUnused) {
          const filePath = path.join(runtimeDir, file);
          try {
            fs.unlinkSync(filePath);
            console.log(`     ✂️ استبعاد ملف Prisma غير مستخدم بالتشغيل: ${file}`);
          } catch (e) {}
        }
      }
    }
  }

  // 3. Ensure unneeded @prisma cache/tools are strictly removed if copied by standalone
  const standaloneAtPrisma = path.join(targetStandalone, 'node_modules', '@prisma');
  if (fs.existsSync(standaloneAtPrisma)) {
    for (const forbidden of ['engines', 'fetch-engine', 'get-platform', 'engines-version', 'debug']) {
      const forbiddenPath = path.join(standaloneAtPrisma, forbidden);
      if (fs.existsSync(forbiddenPath)) {
        console.log(`     ✂️ إزالة مجلد @prisma/${forbidden} غير المطلوب للتشغيل الإنتاجي...`);
        fs.rmSync(forbiddenPath, { recursive: true, force: true });
      }
    }
  }

  // 4. Prune dev tools, @types, and heavy build-only packages from standalone node_modules
  const standaloneNm = path.join(targetStandalone, 'node_modules');
  if (fs.existsSync(standaloneNm)) {
    for (const devPkg of ['typescript', '@types', '@img', 'sharp']) {
      const devPkgPath = path.join(standaloneNm, devPkg);
      if (fs.existsSync(devPkgPath)) {
        console.log(`     ✂️ تقليم حزمة التطوير ${devPkg} من node_modules المدمجة...`);
        fs.rmSync(devPkgPath, { recursive: true, force: true });
      }
    }
  }

  // 4b. Ensure puppeteer & headless browser FULL transitive dependencies (including proxy-agent)
  // are bundled as standalone fallback outside Electron GUI (e.g. headless Windows Service).
  // Note: puppeteer@26 nests puppeteer-core and @puppeteer/browsers under puppeteer/node_modules/,
  // so traversing from ['puppeteer'] copies and verifies their full transitive closure accurately.
  const puppeteerRoots = ['puppeteer'];
  const puppeteerRes = copyWhatsAppRuntime({
    rootDir,
    targetStandalone,
    roots: puppeteerRoots,
    log: () => {},
  });
  console.log(`  ✅ تم تجهيز ${puppeteerRes.copied} حزمة احتياطية لمحرك Puppeteer.`);
  const puppeteerClosure = verifyWhatsAppRuntimeClosure({
    targetStandalone,
    roots: puppeteerRoots,
  });
  console.log(`  ✅ تم التحقق من اكتمال شجرة اعتماديات Puppeteer الاحتياطية (${puppeteerClosure.packages} حزمة).`);

  // 4c. Ensure WhatsApp Web engine (@whiskeysockets/baileys, qrcode, pino) and the FULL runtime
  // dependency closure is bundled, preserving nested node_modules versions (e.g. keyv@5 -> @keyv/serialize).
  const waResult = copyWhatsAppRuntime({ rootDir, targetStandalone, log: console.log });
  console.log(`  ✅ تم تجهيز ${waResult.copied} حزمة لمحرك واتساب ويب المدمج.`);
  if (waResult.missing.length > 0) {
    console.log(`  ℹ️ حزم اختيارية غير مثبتة (سيتم تجاهلها): ${Array.from(new Set(waResult.missing)).join(', ')}`);
  }

  // 4d. Packaging gate: every required WhatsApp dependency must exist INSIDE the bundle.
  // (Runtime import is not a valid check on the build machine because Node can resolve
  // missing packages from the monorepo root node_modules.)
  const waClosure = verifyWhatsAppRuntimeClosure({ targetStandalone });
  console.log(`  ✅ تم التحقق من اكتمال شجرة اعتماديات واتساب داخل الحزمة (${waClosure.packages} حزمة).`);

  // 5. Recursive hygiene & size cleanup: remove stray *.so.node, schema-engine-windows.exe, @types, *.d.ts, *.map
  let strippedTypeFiles = 0;
  function removeForbiddenFiles(dir) {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '@types' && path.basename(dir) === 'node_modules') {
          try {
            fs.rmSync(full, { recursive: true, force: true });
            strippedTypeFiles++;
          } catch (e) {}
          continue;
        }
        removeForbiddenFiles(full);
      } else if (
        entry.name.endsWith('.so.node') ||
        entry.name === 'schema-engine-windows.exe'
      ) {
        try {
          fs.unlinkSync(full);
          console.log(`     ✂️ حذف ملف محظور: ${entry.name}`);
        } catch (e) {}
      } else if (
        entry.name.endsWith('.d.ts') ||
        entry.name.endsWith('.d.mts') ||
        entry.name.endsWith('.d.cts') ||
        entry.name.endsWith('.js.map') ||
        entry.name.endsWith('.mjs.map') ||
        entry.name.endsWith('.cjs.map') ||
        entry.name.endsWith('.tsbuildinfo')
      ) {
        try {
          fs.unlinkSync(full);
          strippedTypeFiles++;
        } catch (e) {}
      }
    }
  }
  removeForbiddenFiles(targetStandalone);
  if (strippedTypeFiles > 0) {
    console.log(`  ✂️ تم تقليم ${strippedTypeFiles} ملف تعريف/خرائط غير مطلوب للتشغيل (*.d.ts, *.map, @types).`);
  }
}

function resolveSmokeTestRuntime({ rootDir, desktopDir, engineDir, forceBundledNode = false }) {
  const bundledNode = engineDir ? path.join(engineDir, 'node.exe') : '';
  if (forceBundledNode && bundledNode && fs.existsSync(bundledNode)) {
    return {
      runtimeExe: bundledNode,
      useElectronRunAsNode: false,
      label: 'Bundled node.exe (--bundle-node)',
    };
  }

  const electronCandidates = [
    process.env.LABRYO_ELECTRON_EXE || '',
    rootDir ? path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe') : '',
    desktopDir ? path.join(desktopDir, 'node_modules', 'electron', 'dist', 'electron.exe') : '',
  ].filter(Boolean);

  // Also detect unpacked x64 Electron binary produced by electron-builder in apps/desktop/dist/win-unpacked
  if (desktopDir) {
    const unpackedDir = path.join(desktopDir, 'dist', 'win-unpacked');
    if (fs.existsSync(unpackedDir)) {
      try {
        const exeFiles = fs
          .readdirSync(unpackedDir)
          .filter((f) => f.toLowerCase().endsWith('.exe') && f.toLowerCase() !== 'elevate.exe');
        for (const exe of exeFiles) {
          electronCandidates.push(path.join(unpackedDir, exe));
        }
      } catch {}
    }
  }

  for (const cand of electronCandidates) {
    if (cand && fs.existsSync(cand)) {
      return {
        runtimeExe: cand,
        useElectronRunAsNode: true,
        label: 'Electron 30 (ELECTRON_RUN_AS_NODE=1)',
      };
    }
  }

  if (bundledNode && fs.existsSync(bundledNode)) {
    return {
      runtimeExe: bundledNode,
      useElectronRunAsNode: false,
      label: 'Bundled node.exe',
    };
  }

  return {
    runtimeExe: process.execPath,
    useElectronRunAsNode: false,
    label: 'Host Node.js (Electron binary not yet unpacked)',
  };
}

// -------------------------------------------------------------
// Phase 2: Automated Smoke Test Gate
// -------------------------------------------------------------
async function runSmokeTestGate({ engineDir, targetStandalone, rootDir, desktopDir, forceBundledNode = false, timeoutMs = 45000 }) {
  const resolvedRoot = rootDir || path.resolve(__dirname, '..');
  const resolvedDesktop = desktopDir || path.join(resolvedRoot, 'apps', 'desktop');
  const runtime = resolveSmokeTestRuntime({
    rootDir: resolvedRoot,
    desktopDir: resolvedDesktop,
    engineDir,
    forceBundledNode,
  });
  const serverJs = path.join(targetStandalone, 'apps', 'web', 'server.js');
  const sanitizedDbSrc = path.join(targetStandalone, 'apps', 'web', 'data', 'lab.db');

  if (!fs.existsSync(runtime.runtimeExe)) {
    throw new Error(`فشل بوابة فحص الدخان: محرك التشغيل غير موجود في ${runtime.runtimeExe}`);
  }
  if (!fs.existsSync(serverJs)) {
    throw new Error(`فشل بوابة فحص الدخان: server.js غير موجود في ${serverJs}`);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo_smoke_gate_'));
  const tempDb = path.join(tempDir, 'lab.db');
  const sanitizedJsonSrc = path.join(targetStandalone, 'apps', 'web', 'data', 'lab_store.json');
  const tempJson = path.join(tempDir, 'lab_store.json');
  if (fs.existsSync(sanitizedDbSrc)) {
    fs.copyFileSync(sanitizedDbSrc, tempDb);
  } else {
    throw new Error(`فشل بوابة فحص الدخان: lab.db المطهرة غير موجودة في ${sanitizedDbSrc}`);
  }
  if (fs.existsSync(sanitizedJsonSrc)) {
    fs.copyFileSync(sanitizedJsonSrc, tempJson);
  }
  // Ensure fresh-customer simulation starts with ZERO persisted .hwid_seal.json in isolated temp LABRYO_DATA_DIR
  const tempSealPath = path.join(tempDir, '.hwid_seal.json');
  if (fs.existsSync(tempSealPath)) {
    fs.unlinkSync(tempSealPath);
  }
  // Verify automatic recovery of stale dead-PID writer locks during upgrade smoke gate
  fs.writeFileSync(
    path.join(tempDir, 'lab.db.lock'),
    JSON.stringify({
      pid: 9999999,
      startedAt: '2026-01-01T00:00:00.000Z',
      hostname: (() => { try { return os.hostname(); } catch { return process.env.COMPUTERNAME || 'localhost'; } })(),
      arch: process.arch,
      executable: path.basename(runtime.runtimeExe),
    }),
    'utf-8'
  );

  const port = 8198;
  const normalizedDbUrl =
    'file:' + tempDb.replace(/\\/g, '/') + '?connection_limit=1&socket_timeout=10000&busy_timeout=5000';

  // Route Smoke Gate through the REAL TrustedSocketProxy (AUD-01 fail-closed loopback parity)
  const {
    TrustedSocketProxy,
    allocateInternalLoopbackPort,
  } = require(path.join(desktopDir, 'services', 'trustedSocketProxy'));
  const internalPort = await allocateInternalLoopbackPort();
  const peerHmacKey = crypto.randomBytes(32).toString('hex');
  const smokeProxy = new TrustedSocketProxy({
    listenHost: '127.0.0.1',
    listenPort: port,
    targetHost: '127.0.0.1',
    targetPort: internalPort,
    hmacKey: peerHmacKey,
  });
  await smokeProxy.start();

  console.log(`[Smoke Gate] بدء إقلاع خادم الفحص الآلي على المنفذ ${port} (عبر TrustedSocketProxy -> 127.0.0.1:${internalPort}) باستخدام ${runtime.label} (${runtime.runtimeExe})...`);
  const serverProc = spawn(runtime.runtimeExe, [serverJs], {
    cwd: path.join(targetStandalone, 'apps', 'web'),
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      ...(runtime.useElectronRunAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      PORT: String(internalPort),
      HOSTNAME: '127.0.0.1',
      LABRYO_TRUSTED_PROXY_ACTIVE: '1',
      LABRYO_PEER_HMAC_KEY: peerHmacKey,
      LABRYO_PUBLIC_PORT: String(port),
      WEB_PORT: String(port),
      LABRYO_INTERNAL_PORT: String(internalPort),
      NODE_ENV: 'production',
      LABRYO_DATA_DIR: tempDir,
      DATABASE_URL: normalizedDbUrl,
    },
    stdio: 'pipe',
  });

  let serverOutput = '';
  serverProc.stdout.on('data', (d) => {
    serverOutput += d.toString();
  });
  serverProc.stderr.on('data', (d) => {
    serverOutput += d.toString();
  });

  function fetchUrl(pathname, method = 'GET', payload = null) {
    return new Promise((resolve, reject) => {
      const bodyStr = payload ? JSON.stringify(payload) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: pathname,
          method,
          headers: bodyStr
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(bodyStr),
              }
            : {},
          timeout: 15000,
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ statusCode: res.statusCode, body }));
        }
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('timeout'));
      });
      if (bodyStr) req.write(bodyStr);
      req.end();
    });
  }

  const startTime = Date.now();
  let healthOk = false;
  let testsOk = false;
  let licenseOk = false;
  let settingsOk = false;
  let whatsappOk = false;
  let samplesOk = false;
  let financialsOk = false;
  let previewOk = false;
  let fatalSmokeError = null;

  console.log('[Smoke Gate] استطلاع المسارات الأساسية والترخيص (48h TRIAL) والإعدادات والسريرية والمالية ومعاينة الطباعة...');
  while (Date.now() - startTime < timeoutMs) {
    try {
      if (!healthOk) {
        const hRes = await fetchUrl('/health');
        if (hRes.statusCode === 200) {
          console.log('  ✅ استجابة مسار الصحة /health بنجاح (200 OK)');
          healthOk = true;
        }
      }
      if (healthOk && !testsOk) {
        const tRes = await fetchUrl('/api/tests');
        if (tRes.statusCode === 200) {
          let parsed = {};
          try {
            parsed = JSON.parse(tRes.body);
          } catch (e) {}
          const count = parsed.tests ? parsed.tests.length : 'OK';
          console.log(`  ✅ استجابة مسار الكتالوج /api/tests بنجاح (200 OK) - عدد الفحوصات: ${count}`);
          testsOk = true;
        }
      }
      if (healthOk && testsOk && !licenseOk) {
        const lRes = await fetchUrl('/api/license/status');
        if (lRes.statusCode === 200) {
          const parsed = JSON.parse(lRes.body);
          const validFreshTrial =
            parsed &&
            parsed.status === 'TRIAL' &&
            parsed.isLicensed === true &&
            parsed.isExpired === false &&
            typeof parsed.hoursLeft === 'number' &&
            parsed.hoursLeft >= 47;
          if (!validFreshTrial) {
            fatalSmokeError = `❌ فشل فحص الترخيص للعميل الجديد في /api/license/status! المتوقع TRIAL/48h، المستلم: ${lRes.body}`;
            break;
          }
          console.log(
            `  ✅ استجابة مسار الترخيص /api/license/status بنجاح (TRIAL نشطة، متبقي ${parsed.hoursLeft} ساعة)`
          );
          licenseOk = true;
        }
      }
      if (licenseOk && !settingsOk) {
        const stRes = await fetchUrl('/api/settings');
        if (stRes.statusCode === 200) {
          const parsed = JSON.parse(stRes.body);
          if (!parsed || parsed.isConfigured !== false) {
            fatalSmokeError = `❌ فشل فحص الإعدادات الأولية في /api/settings! المتوقع isConfigured=false، المستلم: isConfigured=${parsed?.isConfigured}, labName=${parsed?.labName}`;
            break;
          }
          console.log('  ✅ استجابة مسار الإعدادات /api/settings بنجاح (isConfigured=false لفتح معالج التهيئة للعميل الجديد)');
          settingsOk = true;
        }
      }
      if (settingsOk && !whatsappOk) {
        const wRes = await fetchUrl('/api/whatsapp/status');
        if (wRes.statusCode === 200) {
          let parsed = {};
          try {
            parsed = JSON.parse(wRes.body);
          } catch (e) {}
          console.log(`  ✅ استجابة مسار واتساب /api/whatsapp/status بنجاح (200 OK) - الحالة: ${parsed.status || 'OK'}`);
          whatsappOk = true;
        }
      }
      if (whatsappOk && !samplesOk) {
        const sRes = await fetchUrl('/api/samples?page=1&limit=10');
        if (sRes.statusCode === 200) {
          const parsed = JSON.parse(sRes.body);
          if (Array.isArray(parsed.samples)) {
            console.log('  ✅ استجابة مسار العينات /api/samples بنجاح (200 OK) وتعافي القفل الميت');
            samplesOk = true;
          }
        }
      }
      if (samplesOk && !financialsOk) {
        const fRes = await fetchUrl('/api/financials/summary');
        if (fRes.statusCode === 200) {
          const parsed = JSON.parse(fRes.body);
          if (parsed && typeof parsed.income === 'number') {
            console.log('  ✅ استجابة مسار الملخص المالي /api/financials/summary بنجاح (200 OK)');
            financialsOk = true;
          }
        }
      }
      if (financialsOk && !previewOk) {
        const pRes = await fetchUrl('/api/templates/preview', 'POST', { settings: {}, simulationMode: 'normal' });
        if (pRes.statusCode === 200) {
          const parsed = JSON.parse(pRes.body);
          if (parsed && typeof parsed.html === 'string' && parsed.html.length > 100) {
            console.log('  ✅ استجابة مسار معاينة الطباعة /api/templates/preview بنجاح (200 OK)');
            previewOk = true;
          }
        }
      }
      if (healthOk && testsOk && licenseOk && settingsOk && whatsappOk && samplesOk && financialsOk && previewOk) break;
    } catch (e) {
      // Waiting for server to boot
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  // Clean termination of the smoke test process and proxy
  console.log('[Smoke Gate] إنهاء عملية الفحص وتحرير المنفذ...');
  try {
    await smokeProxy.stop(1500);
  } catch (e) {}
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${serverProc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      serverProc.kill('SIGKILL');
    }
  } catch (e) {}

  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (e) {}

  if (fatalSmokeError) {
    console.error('\nمخرجات السيرفر أثناء الفحص:\n', serverOutput);
    throw new Error(fatalSmokeError);
  }

  if (!healthOk || !testsOk || !licenseOk || !settingsOk || !whatsappOk || !samplesOk || !financialsOk || !previewOk) {
    console.error('\nمخرجات السيرفر أثناء الفحص:\n', serverOutput);
    throw new Error(
      `❌ فشل فحص الدخان الآلي (Smoke Test Gate)! healthOk=${healthOk}, testsOk=${testsOk}, licenseOk=${licenseOk}, settingsOk=${settingsOk}, whatsappOk=${whatsappOk}, samplesOk=${samplesOk}, financialsOk=${financialsOk}, previewOk=${previewOk}. تم إيقاف الحزم لمنع إصدار حزمة تالفة.`
    );
  }

  console.log('🎉 نجح فحص الدخان بنسبة 100%! المحرك المدمج سليم وجاهز للحزم النهائي.');
}

// -------------------------------------------------------------
// Wave 1 Release Safety Guard: 4/5-File Version Parity + Clean Git + Matching Tag
// -------------------------------------------------------------
const SEMVER_VERSION_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_TAG_REGEX = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function readWorkspaceVersions(rootDir) {
  const versions = {};
  const rootPkgPath = path.join(rootDir, 'package.json');
  const desktopPkgPath = path.join(rootDir, 'apps', 'desktop', 'package.json');
  const webPkgPath = path.join(rootDir, 'apps', 'web', 'package.json');
  const coreVersionPath = path.join(rootDir, 'packages', 'core', 'src', 'version.ts');
  const webRuntimeVersionPath = path.join(rootDir, 'apps', 'web', 'src', 'lib', 'appVersion.ts');

  const readJsonVersion = (filePath, label) => {
    if (!fs.existsSync(filePath)) {
      throw new Error(`❌ ملف الإصدار مفقود: ${label} (${filePath})`);
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const ver = typeof parsed.version === 'string' ? parsed.version.trim() : '';
    if (!ver) {
      throw new Error(`❌ حقل version مفقود أو فارغ في: ${label}`);
    }
    return ver;
  };

  const readTsConstVersion = (filePath, constName, label) => {
    if (!fs.existsSync(filePath)) {
      throw new Error(`❌ ملف الإصدار مفقود: ${label} (${filePath})`);
    }
    const src = fs.readFileSync(filePath, 'utf-8');
    const regex = new RegExp(`export\\s+const\\s+${constName}\\s*=\\s*['"]([^'"]+)['"]`);
    const match = src.match(regex);
    if (!match || !match[1]) {
      throw new Error(`❌ تعذر استخراج ${constName} من: ${label}`);
    }
    return match[1].trim();
  };

  versions['package.json'] = readJsonVersion(rootPkgPath, 'package.json');
  versions['apps/desktop/package.json'] = readJsonVersion(desktopPkgPath, 'apps/desktop/package.json');
  versions['apps/web/package.json'] = readJsonVersion(webPkgPath, 'apps/web/package.json');
  versions['packages/core/src/version.ts'] = readTsConstVersion(
    coreVersionPath,
    'APP_VERSION',
    'packages/core/src/version.ts'
  );

  // Mandatory 5th version file (Edge-safe runtime/middleware & LAN handshake)
  versions['apps/web/src/lib/appVersion.ts'] = readTsConstVersion(
    webRuntimeVersionPath,
    'APP_RUNTIME_VERSION',
    'apps/web/src/lib/appVersion.ts'
  );

  return versions;
}

function defaultGitRunner(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

function assertReleaseGitAndVersionGuard({
  rootDir = path.resolve(__dirname, '..'),
  isPublishMode = false,
  expectedVersion = null,
  expectedTag = null,
  legacyOnly = false,
  verifyRemoteTag = true,
  remoteName = 'origin',
  gitRunner = defaultGitRunner,
} = {}) {
  const normalizedExpectedVersion = expectedVersion
    ? String(expectedVersion).trim().replace(/^v/i, '')
    : null;

  let resolvedVersion = normalizedExpectedVersion;
  let workspaceVersions = null;

  if (!legacyOnly) {
    workspaceVersions = readWorkspaceVersions(rootDir);
    const uniqueVersions = Array.from(new Set(Object.values(workspaceVersions)));
    if (uniqueVersions.length !== 1) {
      const summary = Object.entries(workspaceVersions)
        .map(([k, v]) => `  - ${k}: ${v}`)
        .join('\n');
      throw new Error(
        `❌ فشل حارس تطابق الإصدارات! يوجد تعارض بين ملفات الإصدار في المستودع:\n${summary}`
      );
    }
    const wsVersion = uniqueVersions[0];
    if (!SEMVER_VERSION_REGEX.test(wsVersion)) {
      throw new Error(`❌ صيغة رقم الإصدار غير صالحة (SemVer مطلوب): "${wsVersion}"`);
    }
    if (normalizedExpectedVersion && wsVersion !== normalizedExpectedVersion) {
      throw new Error(
        `❌ عدم تطابق الإصدار: ملفات المشروع تحمل "${wsVersion}" بينما الإصدار المطلوب "${normalizedExpectedVersion}".`
      );
    }
    resolvedVersion = wsVersion;
  } else {
    if (!resolvedVersion) {
      throw new Error('❌ وضع --legacy-only يتطلب تمرير expectedVersion صريح (مثل 2.4.6).');
    }
    if (!SEMVER_VERSION_REGEX.test(resolvedVersion)) {
      throw new Error(`❌ صيغة رقم إصدار legacy غير صالحة (SemVer مطلوب): "${resolvedVersion}"`);
    }
  }

  const resolvedTag = expectedTag ? String(expectedTag).trim() : `v${resolvedVersion}`;
  if (!RELEASE_TAG_REGEX.test(resolvedTag)) {
    throw new Error(`❌ صيغة وسم الإصدار (Git Tag) غير صالحة: "${resolvedTag}"`);
  }
  const tagVersionPart = resolvedTag.replace(/^v/i, '');
  if (tagVersionPart !== resolvedVersion) {
    throw new Error(
      `❌ عدم تطابق بين وسم الإصدار "${resolvedTag}" ورقم الإصدار "${resolvedVersion}".`
    );
  }

  if (!isPublishMode) {
    return {
      ok: true,
      version: resolvedVersion,
      tag: resolvedTag,
      isPublishMode: false,
      legacyOnly: Boolean(legacyOnly),
      versions: workspaceVersions,
      headSha: null,
      tagSha: null,
      remoteTagVerified: false,
    };
  }

  // Publish / release mode: require completely clean Git working tree
  let statusOut = '';
  try {
    statusOut = gitRunner(['status', '--porcelain', '--untracked-files=all'], rootDir);
  } catch (err) {
    throw new Error(`❌ تعذر فحص حالة مستودع Git قبل النشر: ${err.message}`);
  }
  if (statusOut && statusOut.trim().length > 0) {
    const dirtyLines = statusOut
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    const preview = dirtyLines.slice(0, 10).join('\n  ');
    throw new Error(
      `❌ مرفوض النشر من شجرة عمل غير نظيفة (Dirty Git Tree: ${dirtyLines.length} ملف)! يرجى عمل commit أولاً:\n  ${preview}`
    );
  }

  let headSha = '';
  try {
    headSha = gitRunner(['rev-parse', 'HEAD'], rootDir);
  } catch (err) {
    throw new Error(`❌ تعذر قراءة Git HEAD قبل النشر: ${err.message}`);
  }

  let tagSha = '';
  try {
    tagSha = gitRunner(['rev-parse', '--verify', `refs/tags/${resolvedTag}^{commit}`], rootDir);
  } catch {
    throw new Error(
      `❌ مرفوض النشر: وسم Git المطابق "${resolvedTag}" غير موجود محلياً! أنشئه أولاً: git tag -a ${resolvedTag} -m "Release ${resolvedTag}"`
    );
  }

  if (!legacyOnly && tagSha !== headSha) {
    throw new Error(
      `❌ مرفوض النشر: وسم "${resolvedTag}" يشير إلى (${tagSha.slice(0, 8)}) بينما HEAD الحالي هو (${headSha.slice(0, 8)})!`
    );
  }

  let remoteTagVerified = false;
  if (verifyRemoteTag) {
    let lsRemoteOut = '';
    try {
      lsRemoteOut = gitRunner(
        ['ls-remote', '--tags', remoteName, `refs/tags/${resolvedTag}`, `refs/tags/${resolvedTag}^{}`],
        rootDir
      );
    } catch (err) {
      throw new Error(
        `❌ مرفوض النشر: تعذر التحقق من وجود الوسم "${resolvedTag}" على الـ remote (${remoteName}): ${err.message}`
      );
    }

    const lines = String(lsRemoteOut || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    let remoteCommitSha = '';
    const peeledLine = lines.find((l) => l.endsWith(`refs/tags/${resolvedTag}^{}`));
    const directLine = lines.find((l) => l.endsWith(`refs/tags/${resolvedTag}`));
    if (peeledLine) {
      remoteCommitSha = peeledLine.split(/\s+/)[0];
    } else if (directLine) {
      remoteCommitSha = directLine.split(/\s+/)[0];
    }

    if (!remoteCommitSha) {
      throw new Error(
        `❌ مرفوض النشر: الوسم "${resolvedTag}" غير مدفوع (unpushed) إلى "${remoteName}"! نفّذ أولاً: git push ${remoteName} ${resolvedTag}`
      );
    }
    if (remoteCommitSha !== tagSha) {
      throw new Error(
        `❌ مرفوض النشر: الوسم "${resolvedTag}" على "${remoteName}" (${remoteCommitSha.slice(0, 8)}) لا يطابق المحلي (${tagSha.slice(0, 8)})!`
      );
    }
    remoteTagVerified = true;
  }

  return {
    ok: true,
    version: resolvedVersion,
    tag: resolvedTag,
    isPublishMode: true,
    legacyOnly: Boolean(legacyOnly),
    versions: workspaceVersions,
    headSha,
    tagSha,
    remoteTagVerified,
  };
}

async function run() {
  const rootDir = path.resolve(__dirname, '..');
  const webDir = path.join(rootDir, 'apps', 'web');
  const desktopDir = path.join(rootDir, 'apps', 'desktop');
  const engineDir = path.join(desktopDir, 'engine');
  const shouldPublish = process.argv.includes('--publish') || process.argv.includes('--release');

  logStep('0/5', 'حارس أمان الإصدارات (تطابق ملفات الإصدار + نظافة Git + مطابقة الوسم)...');
  const guardResult = assertReleaseGitAndVersionGuard({
    rootDir,
    isPublishMode: shouldPublish,
    verifyRemoteTag: true,
  });
  console.log(
    `  ✅ اجتاز حارس الإصدارات: v${guardResult.version} (${Object.keys(guardResult.versions || {}).length} ملفات متطابقة${shouldPublish ? `, Git نظيف, الوسم ${guardResult.tag} متطابق ومدفوع` : ''})`
  );

  const allowSame = process.argv.includes('--allow-same-version') ? ' --allow-same-version' : '';
  execSync(`node tools/verify_build_version.js --strict${allowSame}`, { cwd: rootDir, stdio: 'inherit' });

  const bundleNodeExe = process.argv.includes('--bundle-node');
  let foundNode = null;
  if (bundleNodeExe) {
    logStep('1/5', 'التحقق من وجود محرك Node.js المحمول (--bundle-node)...');
    const nodeCandidates = [
      'C:\\Program Files\\nodejs\\node.exe',
      'C:\\Program Files (x86)\\nodejs\\node.exe',
      process.execPath,
    ];

    for (const nc of nodeCandidates) {
      if (fs.existsSync(nc) && nc.endsWith('node.exe')) {
        foundNode = nc;
        break;
      }
    }

    if (!foundNode) {
      try {
        const whichNode = execSync('where node.exe', { encoding: 'utf-8' }).trim().split('\n')[0].trim();
        if (fs.existsSync(whichNode)) foundNode = whichNode;
      } catch {}
    }

    if (!foundNode) {
      throw new Error('لم يتم العثور على node.exe على هذا الجهاز! يرجى التأكد من تثبيت Node.js.');
    }

    console.log(`تم العثور على Node.js في: ${foundNode}`);
  } else {
    logStep('1/5', 'وضع المحرك المدمج الموحّد x64 (ELECTRON_RUN_AS_NODE=1 — توفير 88 MB بإلغاء node.exe)...');
    const runtimePreview = resolveSmokeTestRuntime({ rootDir, desktopDir, engineDir });
    console.log(`  ✅ محرك التشغيل المعتمد لـ x64: Electron 30 (ELECTRON_RUN_AS_NODE=1)`);
    console.log(`  ✅ محرك بوابة فحص الدخان المكتشف: ${runtimePreview.label} -> ${runtimePreview.runtimeExe}`);
  }

  logStep('2/5', 'بناء وتحديث نسخة الخادم المستقلة (Next.js Standalone)...');
  const standaloneWebDir = path.join(webDir, '.next', 'standalone');
  if (process.argv.includes('--skip-web-build') && fs.existsSync(standaloneWebDir)) {
    console.log('⚡ تم تجاوز بناء الويب (--skip-web-build) واستخدام النسخة المبنية الحالية في .next/standalone.');
  } else {
    console.log('جاري تشغيل بناء الويب: npm run build:web ...');
    execSync('npm run build:web', { cwd: rootDir, stdio: 'inherit' });
  }

  logStep('3/5', 'تجهيز وتجميع حزمة المحرك المدمج النظيف (apps/desktop/engine)...');
  const targetStandalone = path.join(engineDir, 'standalone');
  const directDataDest = path.join(engineDir, 'data');

  // Assemble standalone server
  const builtServerJs = path.join(standaloneWebDir, 'apps', 'web', 'server.js');
  if (fs.existsSync(builtServerJs)) {
    if (fs.existsSync(targetStandalone)) {
      console.log(`تحديث محتويات الخادم المستقل من: ${standaloneWebDir} ...`);
      fs.rmSync(targetStandalone, { recursive: true, force: true });
    }
    fs.cpSync(standaloneWebDir, targetStandalone, { recursive: true });
  } else if (fs.existsSync(targetStandalone)) {
    console.log(`استخدام حزمة الخادم المدمجة المعتمدة في: ${targetStandalone}`);
  } else if (fs.existsSync(standaloneWebDir)) {
    fs.cpSync(standaloneWebDir, targetStandalone, { recursive: true });
  }

  if (fs.existsSync(directDataDest)) {
    console.log(`تنظيف مجلد البيانات القديم من: ${directDataDest} ...`);
    fs.rmSync(directDataDest, { recursive: true, force: true });
  }
  if (!fs.existsSync(engineDir)) {
    fs.mkdirSync(engineDir, { recursive: true });
  }

  // Modern x64 uses Electron's built-in Node runtime (ELECTRON_RUN_AS_NODE=1) to save ~88 MB unpacked / ~24-30 MB installer.
  // Remove any stale node.exe from earlier builds unless --bundle-node is explicitly requested.
  const targetNode = path.join(engineDir, 'node.exe');
  if (bundleNodeExe && foundNode) {
    if (!fs.existsSync(targetNode) || fs.statSync(targetNode).size !== fs.statSync(foundNode).size) {
      console.log(`نسخ node.exe إلى: ${targetNode}`);
      fs.copyFileSync(foundNode, targetNode);
    } else {
      console.log('node.exe موجود مسبقاً ومطابق.');
    }
  } else if (fs.existsSync(targetNode)) {
    try {
      fs.unlinkSync(targetNode);
      console.log('✂️ تم حذف node.exe القديم (88 MB) لاعتماد ELECTRON_RUN_AS_NODE=1 في نسخة x64.');
    } catch (e) {}
  }

  // SECURITY: Next.js file tracing can copy local runtime data (PHI, secrets, WhatsApp auth) into standalone.
  // Remove every sensitive artifact before the clean seed database/store are written.
  const sensitiveStandaloneDataDirs = [
    path.join(targetStandalone, 'apps', 'web', 'data'),
    path.join(targetStandalone, 'data'),
  ];
  for (const dataDir of sensitiveStandaloneDataDirs) {
    if (!fs.existsSync(dataDir)) continue;
    for (const entry of fs.readdirSync(dataDir)) {
      const isSensitive =
        entry === 'lab_store.json' ||
        entry === 'lab_store.json.bak' ||
        entry.startsWith('lab_store.json.') ||
        entry === 'lab.db' ||
        entry === 'lab.db-wal' ||
        entry === 'lab.db-shm' ||
        entry === 'lab.db.lock' ||
        entry.endsWith('.db.lock') ||
        entry === 'clinical_templates.json' ||
        entry === 'network_devices.json' ||
        entry === 'network_server_id.txt' ||
        entry === 'config_lock_snapshot.json' ||
        entry === 'display-zoom.json' ||
        entry === 'updater_settings.json' ||
        entry === 'upgrade_report.json' ||
        entry === 'device_bridge_spool.ndjson' ||
        entry === 'outbox_media' ||
        entry === '.hwid_seal.json' ||
        entry === 'backups' ||
        entry === 'secrets' ||
        entry === 'whatsapp_auth' ||
        entry.startsWith('pre_update_') ||
        entry.endsWith('.ndjson') ||
        entry.endsWith('.labbak') ||
        entry.endsWith('.key');
      if (!isSensitive) continue;
      fs.rmSync(path.join(dataDir, entry), { recursive: true, force: true });
      console.log(`🧹 إزالة بيانات محلية حساسة من الحزمة: ${path.join(dataDir, entry)}`);
    }
  }

  for (const sensitiveDir of [
    path.join(targetStandalone, 'secrets'),
    path.join(targetStandalone, 'whatsapp_auth'),
    path.join(targetStandalone, 'apps', 'web', 'secrets'),
    path.join(targetStandalone, 'apps', 'web', 'whatsapp_auth'),
  ]) {
    if (fs.existsSync(sensitiveDir)) {
      fs.rmSync(sensitiveDir, { recursive: true, force: true });
      console.log(`🧹 إزالة مجلد حساس من الحزمة: ${sensitiveDir}`);
    }
  }

  // The web Prisma fallback path must never carry the real local patient database.
  const standaloneWebPrismaDir = path.join(targetStandalone, 'apps', 'web', 'prisma');
  if (fs.existsSync(standaloneWebPrismaDir)) {
    for (const entry of fs.readdirSync(standaloneWebPrismaDir)) {
      if (entry === 'lab.db' || entry.startsWith('lab.db-') || entry.startsWith('lab.db.')) {
        fs.rmSync(path.join(standaloneWebPrismaDir, entry), { recursive: true, force: true });
        console.log(`🧹 إزالة قاعدة بيانات محلية من الحزمة: ${path.join(standaloneWebPrismaDir, entry)}`);
      }
    }
  }

  // Copy static assets once into targetStandalone/apps/web/.next/static
  const staticSrcCandidates = [
    path.join(webDir, '.next', 'static'),
    path.join(rootDir, '.next', 'static'),
  ];
  const foundStaticSrc = staticSrcCandidates.find((p) => fs.existsSync(p));
  if (foundStaticSrc) {
    const staticDest = path.join(targetStandalone, 'apps', 'web', '.next', 'static');
    console.log(`نسخ الأصول الثابتة من ${foundStaticSrc} إلى ${staticDest}...`);
    fs.cpSync(foundStaticSrc, staticDest, { recursive: true });
  }

  // Copy public assets ONCE into canonical targetStandalone/apps/web/public (Next.js standalone chdir(__dirname) serves exclusively from apps/web/public)
  const publicSrc = path.join(webDir, 'public');
  if (fs.existsSync(publicSrc)) {
    const publicDest = path.join(targetStandalone, 'apps', 'web', 'public');
    const staleRootPublicDest = path.join(targetStandalone, 'public');
    console.log('نسخ مجلد public إلى المسار المعتمد (apps/web/public)...');
    fs.cpSync(publicSrc, publicDest, { recursive: true });
    if (fs.existsSync(staleRootPublicDest)) {
      try {
        fs.rmSync(staleRootPublicDest, { recursive: true, force: true });
      } catch (e) {}
    }
  }

  // Phase 2: Engine bundling pruning (Prisma + dev tools)
  pruneEngineContents(rootDir, targetStandalone);

  // Phase 1 (P0): Clean seed SQLite database preparation for customer installations
  prepareSanitizedSeedDatabase(rootDir, targetStandalone, engineDir);

  // Bundled seed lab_store.json (zero patients, empty lab profile)
  const bundledStoreDest = path.join(targetStandalone, 'apps', 'web', 'data', 'lab_store.json');
  const storeDataSrc = path.join(webDir, 'data', 'lab_store.json');
  let storeData = {};
  if (fs.existsSync(storeDataSrc)) {
    try {
      storeData = JSON.parse(fs.readFileSync(storeDataSrc, 'utf-8'));
    } catch (e) {}
  }
  delete storeData.license;
  storeData.patients = [];
  storeData.samples = [];
  storeData.expenses = [];
  storeData.doctors = [];
  storeData.incomingResults = [];
  storeData.deviceRawLogs = [];
  storeData.auditLogs = [];
  storeData.debtors = [];
  storeData.debtRecords = [];
  storeData.financialTransactions = [];
  storeData.cashDrawerShifts = [];
  storeData.inventoryTransactions = [];
  storeData.staff = [];
  if (!storeData.settings) storeData.settings = {};
  storeData.settings.labName = '';
  storeData.settings.labSubtitle = 'فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني متكامل ومعتمد';
  storeData.settings.doctorName = '';
  storeData.settings.doctorTitle = 'استشاري التحليلات المرضية والمناعة السريرية';
  storeData.settings.supervisors = [];
  storeData.settings.phone = '';
  storeData.settings.whatsappNumber = '';
  storeData.settings.address = '';
  storeData.settings.reportHeader = '';
  storeData.settings.reportFooter = '';
  storeData.settings.labLicense = '';
  storeData.settings.doctorLicense = '';
  storeData.settings.logoUrl = '';
  storeData.settings.logoPath = '';
  storeData.settings.watermarkImage = '';
  storeData.settings.customLetterheadUrl = '';
  storeData.settings.isConfigured = false;

  const cleanStoreJson = JSON.stringify(storeData, null, 2);
  // Write seed lab_store.json ONLY to canonical runtime path targetStandalone/apps/web/data/lab_store.json
  // (Proven in apps/desktop/main.js seedJsonDatabaseSync — eliminates 2x redundant copies)
  safeWriteFileSync(bundledStoreDest, cleanStoreJson, 'utf-8');
  for (const staleStorePath of [
    path.join(directDataDest, 'lab_store.json'),
    path.join(targetStandalone, 'data', 'lab_store.json'),
  ]) {
    if (fs.existsSync(staleStorePath)) {
      try {
        fs.unlinkSync(staleStorePath);
      } catch (e) {}
    }
  }
  console.log('✅ تم تجهيز وحفظ lab_store.json الأولي الوحيد المعتمد بصفر بيانات للعميل الجديد.');

  logStep('4/5', 'التحقق من سلامة تكوين المحرك وبوابة فحص الدخان (Smoke Test Gate)...');
  const checkServer = path.join(targetStandalone, 'apps', 'web', 'server.js');
  if (!fs.existsSync(checkServer)) {
    throw new Error('فشل التحقق: server.js غير موجود في ' + checkServer);
  }
  if (bundleNodeExe && !fs.existsSync(targetNode)) {
    throw new Error('فشل التحقق: node.exe غير موجود في ' + targetNode);
  }

  // Compute & write deterministic base-runtime.json BEFORE Smoke Gate & electron-builder
  // so every full Setup.exe ships with the exact baseRuntimeHash required by lightweight Patch updates.
  const baseRuntimeFp = computeBaseRuntimeFingerprint({
    rootDir,
    desktopDir,
    engineDir,
    channel: 'modern',
    arch: 'x64',
  });
  const baseRuntimePath = writeBaseRuntimeManifest(engineDir, baseRuntimeFp);
  console.log(
    `🧬 تم توليد بصمة البيئة الأساسية (base-runtime.json): ${baseRuntimeFp.baseRuntimeHash.slice(0, 16)}... ` +
      `(Electron ${baseRuntimeFp.electronVersion}, ${baseRuntimeFp.components.nodeModulesFileCount} ملفات في node_modules) -> ${baseRuntimePath}`
  );

  // Execute Smoke Test Gate (port 8198, ELECTRON_RUN_AS_NODE=1 on Electron 30, 48h TRIAL + isConfigured=false + core routes)
  await runSmokeTestGate({
    engineDir,
    targetStandalone,
    rootDir,
    desktopDir,
    forceBundledNode: bundleNodeExe,
    timeoutMs: 60000,
  });

  // Optional: Skip builder if requested for smoke-only testing
  if (process.argv.includes('--skip-builder') || process.argv.includes('--smoke-only')) {
    console.log('\n⚡ تم تخطي electron-builder بناءً على المعامل (--skip-builder / --smoke-only).');
    try {
      require('./measure-footprint').measure();
    } catch (e) {}
    return;
  }

  logStep('5/5', 'حزم وتوليد ملف التثبيت الرسمي النهائي (Setup.exe) عبر electron-builder...');
  const distDir = path.join(desktopDir, 'dist');
  if (fs.existsSync(distDir)) {
    console.log('🧹 تنظيف مسبق لملفات التثبيت والمخلفات السابقة في مجلد dist/...');
    const oldFiles = fs.readdirSync(distDir);
    for (const f of oldFiles) {
      if (f.startsWith('Labryo-LIMS-Smart-Installer')) continue;
      if (f.endsWith('.exe') || f.endsWith('.blockmap') || f.endsWith('.sha256') || f.endsWith('.nsis.7z')) {
        try {
          fs.unlinkSync(path.join(distDir, f));
        } catch (e) {
          // ignore locked files
        }
      }
    }

    // تنظيف روابط التطوير المؤقتة واستعادة app.asar إن كان معطلاً بواسطة dev-desktop
    const resDir = path.join(distDir, 'win-unpacked', 'resources');
    if (fs.existsSync(resDir)) {
      const devJunction = path.join(resDir, 'app');
      if (fs.existsSync(devJunction)) {
        try {
          fs.rmSync(devJunction, { recursive: true, force: true });
          console.log('  🧹 تم تنظيف رابط التطوير المؤقت (resources/app junction).');
        } catch (e) {}
      }
      const asarDev = path.join(resDir, 'app.asar.dev-disabled');
      const asarReal = path.join(resDir, 'app.asar');
      if (fs.existsSync(asarDev)) {
        try {
          if (fs.existsSync(asarReal)) {
            fs.unlinkSync(asarDev);
          } else {
            fs.renameSync(asarDev, asarReal);
            console.log('  ✅ تم استعادة ملف app.asar من النسخة المعطلة مؤقتاً.');
          }
        } catch (e) {}
      }
    }
  }

  // يتم توزيع مثبّتات عميل الشبكة النحيف (Thin Client) بشكل مستقل عبر GitHub Releases
  // لتقليص حجم مثبّت السيرفر الرئيسي (~131.5 MB بدلاً من ~240 MB) مع بقاء دعم النسخة المحلية الاختيارية في client-installers
  const clientInstallersDir = path.join(desktopDir, 'client-installers');
  if (fs.existsSync(clientInstallersDir)) {
    const staleClientExes = fs
      .readdirSync(clientInstallersDir)
      .filter((f) => /^Labryo\.LIMS\.Client\..*\.exe$/i.test(f));
    for (const staleExe of staleClientExes) {
      try {
        fs.unlinkSync(path.join(clientInstallersDir, staleExe));
        console.log(`  🧹 تمت إزالة نسخة العميل المدمجة القديمة لتقليص حجم السيرفر: ${staleExe}`);
      } catch {}
    }
  }

  console.log('جاري تشغيل electron-builder لحزم تطبيق سطح المكتب بنظام NSIS...');

  if (shouldPublish && !process.env.GH_TOKEN) {
    try {
      const envPath = path.join(rootDir, '.env');
      if (fs.existsSync(envPath)) {
        const envContent = fs.readFileSync(envPath, 'utf-8');
        const match = envContent.match(/GH_TOKEN=([^\r\n]+)/);
        if (match) {
          process.env.GH_TOKEN = match[1].trim();
          process.env.GITHUB_TOKEN = match[1].trim();
        }
      }
    } catch (e) {
      console.warn('تعذر قراءة .env:', e.message);
    }
  } else if (shouldPublish && process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    process.env.GITHUB_TOKEN = process.env.GH_TOKEN;
  }

  const publishFlag = shouldPublish ? '--publish always' : '--publish never';
  execSync(`npx electron-builder --win nsis ${publishFlag}`, {
    cwd: desktopDir,
    stdio: 'inherit',
    env: { ...process.env },
  });

  console.log('\n======================================================');
  console.log('  🎉 تم إنجاز بناء ملف التثبيت المستقل بنجاح فائق!');
  console.log('======================================================');

  const targetVersion = require(path.join(rootDir, 'package.json')).version;
  const files = fs.readdirSync(distDir);
  const setupFile = files.find(
    (f) =>
      f.endsWith('.exe') &&
      !f.includes('Portable') &&
      !f.startsWith('Labryo.LIMS.Setup.') &&
      f.includes('Setup') &&
      f.includes(targetVersion)
  );

  if (!setupFile) {
    throw new Error(`❌ خطأ جسيم: لم يتم العثور على ملف مثبت Setup.exe يحمل الإصدار ${targetVersion} بعد اكتمال البناء!`);
  }

  const setupPath = path.join(distDir, setupFile);
  let peVersion = '';
  try {
    peVersion = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${setupPath}').VersionInfo.ProductVersion`],
      { encoding: 'utf-8' }
    ).trim();
  } catch (e) {
    throw new Error(`فشل فحص ترويسة ملف التثبيت: ${e.message}`);
  }

  if (peVersion !== targetVersion) {
    throw new Error(`❌ خطأ جسيم: ترويسة ملف التثبيت المترجم (${peVersion}) لا تطابق الإصدار المطلوب (${targetVersion})!`);
  }

  // حساب وحفظ بصمة التجزئة SHA-256 للتحقق الرقمي
  const fileBuffer = fs.readFileSync(setupPath);
  const hashSum = crypto.createHash('sha256').update(fileBuffer).digest('hex');
  const sha256Path = `${setupPath}.sha256`;
  safeWriteFileSync(sha256Path, `${hashSum} *${path.basename(setupPath)}\n`, 'utf-8');

  const sizeMb = (fs.statSync(setupPath).size / (1024 * 1024)).toFixed(2);
  console.log(`\n  📁 مسار ملف التثبيت النهائي المعتمد:`);
  console.log(`  ${setupPath}`);
  console.log(`  🔍 رقم الإصدار الموثق داخلياً: ${peVersion}`);
  console.log(`  🔐 بصمة التجزئة SHA-256: ${hashSum}`);
  console.log(`  📄 ملف التحقق الرقمي: ${sha256Path}`);
  console.log(`  📦 الحجم الإجمالي: ${sizeMb} MB`);
  console.log(`\n  هذا الملف هو الوحيد الذي ترسله للعميل، وهو مستقل 100% ولا يحتاج أي برنامج مساند!`);

  // Build companion lightweight NSIS Patch Installer (~4-8 MB) for existing compatible labs
  if (!process.argv.includes('--skip-patch')) {
    console.log('\n⚡ جاري توليد مثبّت الترقية الخفيف المصاحب (Lightweight NSIS Patch ~4-8 MB)...');
    const patchRes = buildPatchInstaller({
      rootDir,
      desktopDir,
      unpackedDir: path.join(distDir, 'win-unpacked'),
      outDir: distDir,
      version: targetVersion,
    });
    console.log(`  ✅ مثبّت الترقية الخفيف جاهز: ${patchRes.remoteName} (${patchRes.sizeMb} MB)`);
    console.log(`  🔐 Patch SHA-256: ${patchRes.sha256}`);
    console.log(`  🧬 Required Base Runtime Hash: ${patchRes.requiredBaseRuntimeHash}`);
  }

  // Measure final footprint
  try {
    console.log('\nقياس البصمة التخزينية النهائية بعد التثبيت:');
    require('./measure-footprint').measure();
  } catch (e) {}
}

module.exports = {
  readWorkspaceVersions,
  assertReleaseGitAndVersionGuard,
  sanitizeSeedDatabaseFile,
  prepareSanitizedSeedDatabase,
  pruneEngineContents,
  resolveSmokeTestRuntime,
  runSmokeTestGate,
};

if (require.main === module) {
  run().catch((err) => {
    console.error('\n❌ خطأ أثناء عملية البناء:', err);
    process.exit(1);
  });
}
