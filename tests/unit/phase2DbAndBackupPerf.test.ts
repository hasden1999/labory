/**
 * Wave 2A SQLite Performance, Unblocked Gzip/Encrypted Streaming Backup & Strangler Cleanup Suite
 *
 * Strictly isolated against temporary SQLite DB and data directories inside `os.tmpdir()`.
 * Never reads or modifies production `apps/web/prisma/lab.db` or `apps/web/data/`.
 *
 * Run with: npx tsx tests/unit/phase2DbAndBackupPerf.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');

function pushSchemaToTempDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

async function runTests() {
  console.log('==================================================================');
  console.log('⚡ WAVE 2A DB PERFORMANCE, STREAMING/GZIP BACKUP & RETENTION SUITE');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-wave2a-perf-'));
  const tmpDbPath = path.join(tmpDir, 'lab.db');
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, '/')}`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    NEXT_PHASE: process.env.NEXT_PHASE,
    BACKUP_ADMIN_SECRET: process.env.BACKUP_ADMIN_SECRET,
    BACKUP_ENCRYPTION_KEY: process.env.BACKUP_ENCRYPTION_KEY,
  };

  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = tmpDbUrl;
  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.BACKUP_ENCRYPTION_KEY;

  pushSchemaToTempDb(tmpDbPath);

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { SCALE_SCHEMA_VERSION, SYSTEM_KV_KEYS, toLocalDayString } = await import(
    '../../apps/web/src/lib/dbMigration'
  );
  const { isPatientFtsAvailable, resetPatientFtsCache } = await import(
    '../../apps/web/src/lib/repos/dbMode'
  );
  const { createPatientSql, searchPatientsSql, listPatientsPagedSql } = await import(
    '../../apps/web/src/lib/repos/patientRepo'
  );
  const { createSampleSql, listSamplesSql } = await import(
    '../../apps/web/src/lib/repos/sampleRepo'
  );
  const {
    createDoctorSql,
    createExpenseSql,
    getDoctorsLiteSql,
    getDoctorsWithStatsSql,
    getFinancialSummarySql,
    listLedgerSql,
    getTestProfitabilitySql,
  } = await import('../../apps/web/src/lib/repos/financialRepo');
  const { GET: doctorsGet } = await import('../../apps/web/src/app/api/doctors/route');
  const { GET: sessionGet } = await import('../../apps/web/src/app/api/backup/session/route');
  const { GET: exportGet, POST: exportPost } = await import(
    '../../apps/web/src/app/api/backup/export/route'
  );
  const { POST: restorePost } = await import('../../apps/web/src/app/api/backup/restore/route');
  const {
    MAX_BACKUP_PAYLOAD_BYTES,
    createBackupSnapshotUnified,
    readLabbakHeader,
    sealSqliteToLabbakFile,
    unsealLabbakFile,
    verifySqliteFileIntegrity,
    restoreBackupUnified,
    streamReadableToTempFile,
  } = await import('../../apps/web/src/lib/backupEngine');
  const { runRetentionPruning, stopRetentionScheduler } = await import(
    '../../apps/web/src/lib/retention'
  );

  // Re-clear backup env secrets if dotenv loaded anything
  delete process.env.BACKUP_ADMIN_SECRET;
  delete process.env.BACKUP_ENCRYPTION_KEY;

  try {
    // -------------------------------------------------------------------
    // 1. Cold DB Init Ordering & Partial Indexes on SCALE_SCHEMA_VERSION
    // -------------------------------------------------------------------
    console.log('▶ [1/8] Verifying cold DB init user_version gate & partial indexes...');
    assert.ok(SCALE_SCHEMA_VERSION >= 148, 'SCALE_SCHEMA_VERSION must be >= 148');

    await initDbWAL();

    const verRows = await prisma.$queryRawUnsafe<Array<{ user_version: number | bigint }>>(
      'PRAGMA user_version;'
    );
    assert.strictEqual(
      Number(verRows?.[0]?.user_version || 0),
      SCALE_SCHEMA_VERSION,
      'PRAGMA user_version must reach SCALE_SCHEMA_VERSION after initDbWAL'
    );

    const idxRows = await prisma.$queryRawUnsafe<Array<{ name: string; sql: string | null }>>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index';"
    );
    const idxMap = new Map(idxRows.map((r) => [String(r.name), String(r.sql || '')]));

    for (const expectedIdx of [
      'Sample_pending_queue_idx',
      'Sample_unpaid_debt_idx',
      'Sample_unpaid_createdAt_id_idx',
      'Sample_active_doctor_idx',
    ]) {
      assert.ok(idxMap.has(expectedIdx), `Expected partial/composite index ${expectedIdx} to exist`);
    }
    assert.ok(
      idxMap.get('Sample_pending_queue_idx')!.includes("WHERE \"isDeleted\" = 0"),
      'Sample_pending_queue_idx must be a partial index'
    );
    assert.ok(
      idxMap.get('Sample_unpaid_debt_idx')!.includes('"remainingAmount" > 0'),
      'Sample_unpaid_debt_idx must be a partial index'
    );

    const prismaSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/prisma.ts'), 'utf8');
    const idxUserVerCheck = prismaSrc.indexOf("PRAGMA user_version;");
    const idxEnsureSessionCall = prismaSrc.indexOf('await ensureSessionTable(client);');
    assert.ok(
      idxUserVerCheck > 0 && idxEnsureSessionCall > idxUserVerCheck,
      'initDbWAL() must check PRAGMA user_version BEFORE running ensureSessionTable/ensurePerformanceIndexes'
    );

    // Verify SQLite accepts Sample_pending_queue_idx for the exact active-queue predicate
    // (SQLite throws SQLITE_ERROR if the partial WHERE clause does not match the query predicate)
    const pendingForcedPlan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      `EXPLAIN QUERY PLAN SELECT "id" FROM "Sample" INDEXED BY "Sample_pending_queue_idx" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING') ORDER BY "createdAt" DESC LIMIT 50;`
    );
    const pendingForcedDetails = pendingForcedPlan.map((r) => String(r.detail));
    assert.ok(
      pendingForcedDetails.some((d) => d.includes('Sample_pending_queue_idx')),
      `Pending queue predicate must satisfy partial index Sample_pending_queue_idx; got: ${pendingForcedDetails.join(' | ')}`
    );

    const pendingPlan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      `EXPLAIN QUERY PLAN SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0 AND "status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING');`
    );
    const pendingDetails = pendingPlan.map((r) => String(r.detail));
    assert.ok(
      pendingDetails.some((d) => d.includes('COVERING INDEX')),
      `Pending queue count should use a covering index; got: ${pendingDetails.join(' | ')}`
    );

    const debtPlan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      `EXPLAIN QUERY PLAN SELECT COALESCE(SUM("remainingAmount"), 0) FROM "Sample" INDEXED BY "Sample_unpaid_debt_idx" WHERE "isDeleted" = 0 AND "remainingAmount" > 0 AND "status" != 'REJECTED';`
    );
    const debtDetails = debtPlan.map((r) => String(r.detail));
    assert.ok(
      debtDetails.some((d) => d.includes('Sample_unpaid_debt_idx')),
      `Unpaid debt sum should satisfy partial index Sample_unpaid_debt_idx; got: ${debtDetails.join(' | ')}`
    );
    console.log('   ✅ Partial indexes created at v147, query plans verified & fast cold-boot check ordered');

    // -------------------------------------------------------------------
    // 2. Seed Catalog, Doctors, Patients & Verify /api/doctors?lite=1
    // -------------------------------------------------------------------
    console.log('▶ [2/8] Verifying /api/doctors?lite=1 fast path & Sample_active_doctor_idx...');
    await prisma.settings.upsert({
      where: { id: 'singleton' },
      update: { labName: 'مختبر الأداء الحديث' },
      create: { id: 'singleton', labName: 'مختبر الأداء الحديث' },
    });
    await prisma.testCatalog.createMany({
      data: [
        { id: 't-glu', code: 'GLU', name: 'Fasting Blood Sugar', category: 'Chemistry', price: 5000, costEstimate: 1000, unit: 'mg/dL' },
        { id: 't-urea', code: 'UREA', name: 'Blood Urea', category: 'Chemistry', price: 6000, costEstimate: 1200, unit: 'mg/dL' },
      ],
    });

    const doc = await createDoctorSql({
      name: 'د. حيدر الساعدي',
      specialty: 'باطنية',
      commissionPercent: 10,
    });

    const pMain = await createPatientSql({
      name: 'أحمد كريم علي',
      phone: '07701112233',
      age: 34,
      gender: 'ذكر',
      referringDoctorId: doc.id,
    });

    const sample1 = await createSampleSql({
      patientId: pMain.id,
      doctorId: doc.id,
      testIds: ['t-glu', 't-urea'],
      paidAmount: 8000,
      paymentMethod: 'نقداً',
    });

    assert.strictEqual(sample1.patient?.id, pMain.id, 'createSampleSql must assemble hydrated patient');
    assert.strictEqual(sample1.doctor?.id, doc.id, 'createSampleSql must assemble hydrated doctor');
    assert.strictEqual(sample1.tests.length, 2, 'createSampleSql must assemble all SampleTest items');

    // Audit log must be folded into createSampleSql transaction
    const sampleAudit = await prisma.auditLog.findFirst({
      where: { entity: 'SAMPLE', entityId: sample1.id, action: 'CREATE' },
    });
    assert.ok(sampleAudit, 'createSampleSql must persist AuditLog inside its transaction');

    // SystemKV counter:lastVoucherNumber must advance cleanly
    const kv1 = await prisma.systemKV.findUnique({ where: { key: SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER } });
    assert.ok(kv1, 'allocateNextVoucherInTx must persist counter:lastVoucherNumber in SystemKV');
    const v1 = Number(JSON.parse(kv1!.valueJson));

    const sample2 = await createSampleSql({
      patientId: pMain.id,
      doctorId: doc.id,
      testIds: ['t-glu'],
      paidAmount: 5000,
      paymentMethod: 'زين كاش',
      allowDuplicate: true,
    });
    const kv2 = await prisma.systemKV.findUnique({ where: { key: SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER } });
    const v2 = Number(JSON.parse(kv2!.valueJson));
    assert.strictEqual(v2, v1 + 1, 'Second voucher allocation must increment SystemKV counter cleanly by +1');
    assert.ok(sample2.sampleNumber > sample1.sampleNumber);

    // /api/doctors?lite=1 vs /api/doctors
    const liteRes = await doctorsGet(new Request('http://127.0.0.1:3000/api/doctors?lite=1'));
    assert.strictEqual(liteRes.status, 200);
    const liteList = (await liteRes.json()) as any[];
    assert.strictEqual(liteList.length, 1);
    assert.strictEqual(liteList[0].name, 'د. حيدر الساعدي');
    assert.strictEqual(liteList[0].sampleCount, undefined, '?lite=1 must not join Sample for stats');
    assert.strictEqual((await getDoctorsLiteSql()).length, 1);

    const fullRes = await doctorsGet(new Request('http://127.0.0.1:3000/api/doctors'));
    const fullList = (await fullRes.json()) as any[];
    assert.strictEqual(fullList.length, 1);
    assert.strictEqual(fullList[0].sampleCount, 2, 'Full /api/doctors must include accurate sampleCount');
    assert.strictEqual((await getDoctorsWithStatsSql())[0].totalRevenue, 16000);

    const finRepoSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/repos/financialRepo.ts'), 'utf8');
    assert.ok(
      !finRepoSrc.includes('COALESCE(s."isDeleted", 0) = 0'),
      'financialRepo.ts must not wrap s."isDeleted" in COALESCE (allows index usage)'
    );
    console.log('   ✅ /api/doctors?lite=1, folded AuditLog tx & SystemKV fast voucher verified');

    // -------------------------------------------------------------------
    // 3. DailyFinancialSummary Fast Path for month / today / week / year / all
    // -------------------------------------------------------------------
    console.log('▶ [3/8] Verifying DailyFinancialSummary fast path for month & all timeframes...');
    const todayStr = toLocalDayString(new Date());
    await prisma.dailyFinancialSummary.upsert({
      where: { day: todayStr },
      update: {
        revenue: 777500,
        expenses: 12500,
        cashTotal: 500000,
        electronicTotal: 277500,
        sampleCount: 19,
      },
      create: {
        day: todayStr,
        revenue: 777500,
        expenses: 12500,
        cashTotal: 500000,
        electronicTotal: 277500,
        sampleCount: 19,
      },
    });

    for (const tf of ['today', 'week', 'month', 'year', 'all'] as const) {
      const summary = await getFinancialSummarySql(tf);
      assert.strictEqual(
        summary.income,
        777500,
        `getFinancialSummarySql('${tf}') must use DailyFinancialSummary fast path even below 15K samples`
      );
      assert.strictEqual(summary.cashIncome, 500000);
      assert.strictEqual(summary.electronicIncome, 277500);
      assert.strictEqual(summary.totalExpenses, 12500);
      assert.strictEqual(summary.sampleCount, 19);
    }

    // Also verify getTestProfitabilitySql works with direct indexed date comparison
    const profMonth = await getTestProfitabilitySql('month');
    assert.ok(profMonth.length >= 2, 'getTestProfitabilitySql(month) must return seeded tests');
    console.log('   ✅ DailyFinancialSummary fast path verified across today/week/month/year/all');

    // -------------------------------------------------------------------
    // 4. listLedgerSql Pushed Predicates (No Full-Table CTE Materialization)
    // -------------------------------------------------------------------
    console.log('▶ [4/8] Verifying listLedgerSql pushed date & type filters...');
    const oldDate = new Date(Date.now() - 90 * 86_400_000);
    await prisma.sample.create({
      data: {
        id: 'smp-old-90d',
        sampleNumber: 9001,
        patientId: pMain.id,
        status: 'READY',
        priceTotal: 40000,
        paidAmount: 40000,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        createdAt: oldDate,
      },
    });
    await prisma.expense.create({
      data: {
        id: 'exp-old-90d',
        description: 'مصروف قديم قبل 90 يوم',
        amount: 99000,
        category: 'إيجار',
        paymentMethod: 'نقداً',
        date: oldDate,
        createdAt: oldDate,
      },
    });
    await createExpenseSql({
      description: 'شراء محاليل اليوم',
      amount: 15000,
      category: 'مواد مختبرية',
      paymentMethod: 'نقداً',
    });

    const monthLedger = await listLedgerSql({ timeframe: 'month', page: 1, limit: 20 });
    assert.ok(
      monthLedger.items.every((it) => it.id !== 'smp-smp-old-90d' && it.id !== 'exp-old-90d'),
      'listLedgerSql(month) must exclude 90-day-old samples and expenses via pushed branch predicates'
    );
    assert.strictEqual(monthLedger.totals.totalIncome, 13000, 'Month income must equal today samples (8000+5000)');
    assert.strictEqual(monthLedger.totals.totalExpense, 15000, 'Month expense must equal today expense (15000)');

    const expenseOnlyLedger = await listLedgerSql({ timeframe: 'month', type: 'EXPENSE' });
    assert.strictEqual(expenseOnlyLedger.total, 1);
    assert.strictEqual(expenseOnlyLedger.items[0].type, 'EXPENSE');

    assert.ok(
      !finRepoSrc.includes('u."createdAtMs" >= ?'),
      'listLedgerSql must push createdAt/date bounds inside each UNION ALL branch instead of outer CTE WHERE'
    );
    console.log('   ✅ listLedgerSql pushed predicates & branch pruning verified');

    // -------------------------------------------------------------------
    // 5. FTS5 Search Without `OR LIKE` Plan Defeat + Cached FTS Availability
    // -------------------------------------------------------------------
    console.log('▶ [5/8] Verifying FTS5 search without OR LIKE plan defeat, cached check & slim hydration...');
    for (let i = 1; i <= 10; i++) {
      await createPatientSql({
        name: `محمد حسن الاختبار ${i}`,
        phone: `077155500${String(i).padStart(2, '0')}`,
        age: 22 + i,
        gender: 'ذكر',
      });
    }

    resetPatientFtsCache();
    let ftsProbeQueries = 0;
    const countingClient = {
      $queryRawUnsafe: async (q: string, ...args: any[]) => {
        ftsProbeQueries += 1;
        return prisma.$queryRawUnsafe(q, ...args);
      },
    };
    assert.strictEqual(await isPatientFtsAvailable(countingClient), true);
    assert.strictEqual(await isPatientFtsAvailable(countingClient), true);
    assert.strictEqual(ftsProbeQueries, 1, 'isPatientFtsAvailable must cache result after first probe');

    const ftsAuto = await searchPatientsSql('محمد حسن', { limit: 7 });
    assert.strictEqual(ftsAuto.length, 7, 'searchPatientsSql must return exact bounded limit=7');

    const twoCharAuto = await searchPatientsSql('مح', { limit: 5 });
    assert.strictEqual(twoCharAuto.length, 5, '2-char Arabic prefix search must match indexed normalizedName');

    const phonePrefixAuto = await searchPatientsSql('771555', { limit: 5 });
    assert.ok(phonePrefixAuto.length >= 1, 'Phone search without leading 0 must hit normalizedPhone index');

    const pagedFts = await listPatientsPagedSql({ search: 'محمد حسن', page: 1, limit: 5 });
    assert.strictEqual(pagedFts.total, 10);
    assert.strictEqual(pagedFts.patients.length, 5);

    const samplesFts = await listSamplesSql({ search: 'احمد كريم' });
    assert.ok(samplesFts.total >= 2, 'listSamplesSql must match Arabic normalized FTS5 query cleanly');

    const patientRepoSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/repos/patientRepo.ts'), 'utf8');
    const sampleRepoSrc = fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/repos/sampleRepo.ts'), 'utf8');
    assert.ok(
      !/patient_fts" WHERE "patient_fts" MATCH \?\)\s+OR\b/i.test(patientRepoSrc),
      'patientRepo.ts must NEVER combine patient_fts MATCH with OR LIKE'
    );
    assert.ok(
      !/patient_fts" WHERE "patient_fts" MATCH \?\)\s+OR\b/i.test(sampleRepoSrc),
      'sampleRepo.ts must NEVER combine patient_fts MATCH with OR LIKE'
    );
    assert.ok(
      !patientRepoSrc.includes('Math.max(limit * 3, 21)'),
      'searchPatientsSql must not over-hydrate 3x (21) patients before slicing to 7'
    );
    console.log('   ✅ FTS5 clean query plans, in-memory availability cache & slim hydration verified');

    // -------------------------------------------------------------------
    // 6. Gzip + Default Encryption ON + Unblocked Vacuum + Legacy & Streaming Restore
    // -------------------------------------------------------------------
    console.log('▶ [6/8] Verifying gzip+encrypted export default, TestPanelItem round-trip, legacy compat & streaming restore...');
    assert.strictEqual(MAX_BACKUP_PAYLOAD_BYTES, 2 * 1024 * 1024 * 1024, 'MAX_BACKUP_PAYLOAD_BYTES must be 2 GB');

    // Seed TestPanel + TestPanelItem + ensure >5 samples exist for blank-wipe check
    await prisma.testPanel.create({
      data: {
        id: 'panel-wave2a',
        name: 'Renal & Glucose Panel',
        price: 9500,
        items: {
          create: [
            { id: 'tpi-w2-1', testId: 't-glu' },
            { id: 'tpi-w2-2', testId: 't-urea' },
          ],
        },
      },
    });
    for (let i = 1; i <= 5; i++) {
      await createSampleSql({
        patientId: pMain.id,
        testIds: ['t-glu'],
        paidAmount: 5000,
        allowDuplicate: true,
      });
    }

    // Issue loopback backup token
    const sessionRes = await sessionGet(
      new Request('http://127.0.0.1:3000/api/backup/session', { headers: { host: '127.0.0.1:3000' } })
    );
    const { token } = (await sessionRes.json()) as { token: string };
    const loopbackHeaders = { host: '127.0.0.1:3000', 'x-backup-token': token };

    // 6a. Default encryption ON for `.labbak` export (GET ?format=labbak without encrypt=1, and POST {})
    const defExportRes = await exportGet(
      new Request('http://127.0.0.1:3000/api/backup/export?format=labbak', { headers: loopbackHeaders })
    );
    assert.strictEqual(defExportRes.status, 200);
    assert.strictEqual(defExportRes.headers.get('x-backup-format'), 'labbak');
    assert.strictEqual(defExportRes.headers.get('x-backup-encrypted'), '1', 'Default .labbak export must encrypt=true');
    assert.strictEqual(defExportRes.headers.get('x-backup-compression'), 'gzip', 'Default .labbak export must gzip');
    const encGzipBuf = Buffer.from(await defExportRes.arrayBuffer());
    const encGzipPath = path.join(tmpDir, 'default_enc_gzip.labbak');
    fs.writeFileSync(encGzipPath, encGzipBuf);
    const encGzipMeta = readLabbakHeader(encGzipPath);
    assert.ok(encGzipMeta && encGzipMeta.encrypted && encGzipMeta.compressed);
    assert.strictEqual(encGzipMeta!.header.compression, 'gzip');

    const postDefaultRes = await exportPost(
      new Request('http://127.0.0.1:3000/api/backup/export', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    );
    assert.strictEqual(postDefaultRes.status, 200);
    assert.strictEqual(postDefaultRes.headers.get('x-backup-encrypted'), '1', 'POST /api/backup/export must default encrypt=true');
    await postDefaultRes.arrayBuffer();

    // Explicit opt-out encrypt=0 still works when intentionally requested
    const plainGzipRes = await exportGet(
      new Request('http://127.0.0.1:3000/api/backup/export?format=labbak&encrypt=0', {
        headers: loopbackHeaders,
      })
    );
    assert.strictEqual(plainGzipRes.status, 200);
    assert.strictEqual(plainGzipRes.headers.get('x-backup-encrypted'), '0');
    assert.strictEqual(plainGzipRes.headers.get('x-backup-compression'), 'gzip');
    const plainGzipBuf = Buffer.from(await plainGzipRes.arrayBuffer());

    // Verify gzip compression significantly reduces size vs raw SQLite file
    const rawDbSize = fs.statSync(tmpDbPath).size;
    assert.ok(
      plainGzipBuf.length < rawDbSize,
      `Gzip .labbak (${plainGzipBuf.length}B) must be smaller than raw SQLite DB (${rawDbSize}B)`
    );

    // 6b. Unblocked backup: concurrent read on singleton `prisma` runs smoothly alongside backup
    const [concurrentSnap, concurrentCount] = await Promise.all([
      createBackupSnapshotUnified({ label: 'concurrent_check', encrypt: true }),
      prisma.patient.count(),
    ]);
    assert.strictEqual(concurrentSnap.success, true);
    assert.strictEqual(concurrentSnap.compression, 'gzip');
    assert.ok(concurrentCount >= 11, 'Concurrent read on singleton prisma must succeed without lock contention');

    // 6c. Wipe TestPanelItem + TestPanel, restore encrypted gzip .labbak via streaming POST /api/backup/restore
    await prisma.testPanelItem.deleteMany({});
    await prisma.testPanel.deleteMany({});
    assert.strictEqual(await prisma.testPanelItem.count(), 0);

    const streamRestoreRes = await restorePost(
      new Request('http://127.0.0.1:3000/api/backup/restore', {
        method: 'POST',
        headers: { ...loopbackHeaders, 'content-type': 'application/octet-stream' },
        body: new Uint8Array(encGzipBuf),
      })
    );
    assert.strictEqual(streamRestoreRes.status, 200, 'Streaming restore of encrypted gzip .labbak must succeed');
    const streamRestoreJson = (await streamRestoreRes.json()) as any;
    assert.strictEqual(streamRestoreJson.success, true);
    assert.strictEqual(streamRestoreJson.encrypted, true);

    const restoredItems = await prisma.testPanelItem.findMany({ orderBy: { id: 'asc' } });
    assert.strictEqual(restoredItems.length, 2, 'TestPanelItem rows must survive encrypted gzip .labbak restore');
    assert.deepStrictEqual(
      restoredItems.map((r) => r.id),
      ['tpi-w2-1', 'tpi-w2-2']
    );

    // 6d. Legacy uncompressed `.labbak` backward compatibility (unencrypted + encrypted)
    const legacyCopyDb = path.join(tmpDir, 'legacy_src.db');
    fs.copyFileSync(tmpDbPath, legacyCopyDb);
    const legacyInfo = await verifySqliteFileIntegrity(legacyCopyDb);

    const legacyPlainPath = path.join(tmpDir, 'legacy_uncompressed_plain.labbak');
    await sealSqliteToLabbakFile(
      legacyCopyDb,
      legacyPlainPath,
      { quickCheck: legacyInfo.quickCheck, counts: legacyInfo.counts, schemaVersion: legacyInfo.schemaVersion },
      { encrypt: false, compress: false }
    );
    const legacyPlainHdr = readLabbakHeader(legacyPlainPath);
    assert.strictEqual(legacyPlainHdr?.compressed, false, 'Legacy .labbak must not set gzip flag');
    const unsealedLegacyPlain = path.join(tmpDir, 'unsealed_legacy_plain.db');
    const resLegPlain = await unsealLabbakFile(legacyPlainPath, unsealedLegacyPlain);
    assert.strictEqual(resLegPlain.compressed, false);
    assert.strictEqual(resLegPlain.integrity.quickCheck, 'ok');

    const legacyEncPath = path.join(tmpDir, 'legacy_uncompressed_enc.labbak');
    await sealSqliteToLabbakFile(
      legacyCopyDb,
      legacyEncPath,
      { quickCheck: legacyInfo.quickCheck, counts: legacyInfo.counts, schemaVersion: legacyInfo.schemaVersion },
      { encrypt: true, password: 'LegacyPass2026', compress: false }
    );
    const restoreLegacyRes = await restoreBackupUnified({
      kind: 'labbakFile',
      filePath: legacyEncPath,
      password: 'LegacyPass2026',
    });
    assert.strictEqual(restoreLegacyRes.success, true, 'Legacy encrypted uncompressed .labbak must restore cleanly');

    // 6e. streamReadableToTempFile chunking & maxBytes enforcement
    const chunkedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(Buffer.from('LABRYOBK')));
        controller.enqueue(new Uint8Array(Buffer.from('1234567890')));
        controller.close();
      },
    });
    const streamed = await streamReadableToTempFile(chunkedStream, 1024);
    try {
      assert.strictEqual(streamed.sizeBytes, 18);
      assert.strictEqual(streamed.headerMagic.toString('ascii'), 'LABRYOBK');
      assert.strictEqual(fs.readFileSync(streamed.tempFilePath, 'utf8'), 'LABRYOBK1234567890');
    } finally {
      fs.rmSync(streamed.cleanupDir, { recursive: true, force: true });
    }

    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(64));
        controller.enqueue(new Uint8Array(64));
        controller.close();
      },
    });
    await assert.rejects(
      () => streamReadableToTempFile(oversizedStream, 100),
      (err: any) => err?.code === 'PAYLOAD_TOO_LARGE',
      'streamReadableToTempFile must reject oversized uploads with PAYLOAD_TOO_LARGE'
    );
    console.log('   ✅ Gzip/AES-GCM default export, unblocked vacuum, legacy compat & streaming restore verified');

    // -------------------------------------------------------------------
    // 7. Retention Hygiene: Aged DEAD_LETTER OutboxJob & ERROR/UNMATCHED_SAMPLE DeviceRawLog
    // -------------------------------------------------------------------
    console.log('▶ [7/8] Verifying retention pruning for DEAD_LETTER (>30d) & ERROR/UNMATCHED_SAMPLE (>30d)...');
    await prisma.$executeRawUnsafe('DELETE FROM "DeviceRawLog";');
    await prisma.$executeRawUnsafe('DELETE FROM "OutboxJob";');

    const dev = await prisma.labDevice.create({
      data: {
        id: 'dev-ret-w2',
        name: 'Retention Test Analyzer',
        brand: 'Mindray',
        model: 'BC-30s',
        category: 'CBC',
        connectionType: 'TCP_IP',
      },
    });

    const nowMs = Date.now();
    const DAY = 24 * 60 * 60 * 1000;

    // DeviceRawLog: old ERROR (35d) + old UNMATCHED_SAMPLE (40d) -> PRUNE; recent ERROR (5d) + old PENDING (45d) -> KEEP
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-err', dev.id, 'INBOUND', 'err', 'raw', 'ERROR', nowMs - 35 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-unmatched', dev.id, 'INBOUND', 'unm', 'raw', 'UNMATCHED_SAMPLE', nowMs - 40 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-recent-err-keep', dev.id, 'INBOUND', 'err2', 'raw', 'ERROR', nowMs - 5 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "DeviceRawLog" ("id","deviceId","direction","message","rawPayload","status","createdAt") VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'drl-old-pending-keep', dev.id, 'INBOUND', 'pend', 'raw', 'PENDING', nowMs - 45 * DAY
    );

    // OutboxJob: old DEAD_LETTER (35d) -> PRUNE; recent DEAD_LETTER (10d) + exact 30d boundary -> KEEP
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-dead-35d', 'WHATSAPP', '{}', 'DEAD_LETTER', 5, nowMs - 35 * DAY, nowMs - 35 * DAY, nowMs - 35 * DAY
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "OutboxJob" ("id","channel","payloadJson","status","attempts","nextRetryAt","createdAt","updatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'obx-dead-10d-keep', 'WHATSAPP', '{}', 'DEAD_LETTER', 5, nowMs - 10 * DAY, nowMs - 10 * DAY, nowMs - 10 * DAY
    );

    const retReport = await runRetentionPruning({ now: nowMs, batchSize: 100 });
    assert.strictEqual(retReport.deleted.deviceRawLog, 2, 'Old ERROR and UNMATCHED_SAMPLE >30d must be pruned');
    assert.strictEqual(retReport.deleted.outboxJob, 1, 'Aged DEAD_LETTER >30d must be pruned');

    const remDrl = (await prisma.deviceRawLog.findMany({ select: { id: true } })).map((r) => r.id).sort();
    assert.deepStrictEqual(remDrl, ['drl-old-pending-keep', 'drl-recent-err-keep']);
    const remObx = (await prisma.outboxJob.findMany({ select: { id: true } })).map((r) => r.id).sort();
    assert.deepStrictEqual(remObx, ['obx-dead-10d-keep']);
    console.log('   ✅ Retention DEAD_LETTER & ERROR/UNMATCHED_SAMPLE hygiene verified');

    // -------------------------------------------------------------------
    // 8. Strangler Cleanup: Zero `serverStore` Fallbacks in Owned Repos
    // -------------------------------------------------------------------
    console.log('▶ [8/8] Verifying zero serverStore fallback branches in owned repo files...');
    for (const rel of [
      'apps/web/src/lib/repos/patientRepo.ts',
      'apps/web/src/lib/repos/sampleRepo.ts',
      'apps/web/src/lib/repos/financialRepo.ts',
      'apps/web/src/lib/repos/catalogRepo.ts',
      'apps/web/src/lib/repos/deviceRepo.ts',
      'apps/web/src/lib/repos/auditRepo.ts',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(
        !src.includes("import('../serverStore')"),
        `${rel} must not contain serverStore fallback imports`
      );
    }
    console.log('   ✅ Zero serverStore fallbacks across all 6 owned repositories');

    console.log('\n==================================================================');
    console.log('✅ ALL 8/8 WAVE 2A DB & BACKUP PERF VERIFICATION CHECKS PASSED!');
    console.log('==================================================================');
  } finally {
    stopRetentionScheduler();
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ WAVE 2A DB & BACKUP PERF TEST FAILED:', err);
    process.exit(1);
  });
