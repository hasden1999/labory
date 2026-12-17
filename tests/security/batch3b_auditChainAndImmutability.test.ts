/**
 * Batch 3B Security & Schema Migration Regression Suite:
 * - AUD-33: SampleTest tracks enteredById/enteredAt, modifiedById/modifiedAt, and verifiedById/verifiedAt distinctly
 * - AUD-80: Cryptographic SHA-256 hash chain on AuditLog (prevHash -> rowHash) + SQLite BEFORE UPDATE/DELETE triggers
 * - Pre-migration safety backup on schema upgrade (v150 -> v151) + legacy unchained rows compatibility
 * - GET /api/audit-logs?verifyChain=1 endpoint & tamper detection (ROW_HASH_MISMATCH, PREV_HASH_MISMATCH)
 *
 * Run with: npx tsx tests/security/batch3b_auditChainAndImmutability.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { PrismaClient } from '@prisma/client';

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
  console.log('🔐 BATCH 3B SECURITY: SAMPLETEST ATTRIBUTION & AUDIT HASH CHAIN');
  console.log('==================================================================\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-batch3b-'));
  const dbPath = path.join(tmpDir, 'lab.db');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    LABRYO_TRUSTED_PROXY_ACTIVE: process.env.LABRYO_TRUSTED_PROXY_ACTIVE,
    LABRYO_PEER_HMAC_KEY: process.env.LABRYO_PEER_HMAC_KEY,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
  delete process.env.LABRYO_PEER_HMAC_KEY;
  process.env.LABRYO_DATA_DIR = tmpDir;
  process.env.DATABASE_URL = dbUrl;

  pushSchemaToTempDb(dbPath);

  // Seed a simulated pre-Batch-3B (v150) database state with one legacy unchained AuditLog row
  const seedClient = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    await seedClient.$queryRawUnsafe('PRAGMA user_version = 150;');
    await seedClient.auditLog.create({
      data: {
        id: 'audit-legacy-pre-v151',
        action: 'UPDATE',
        entity: 'SETTINGS',
        entityId: 'default',
        details: 'Legacy pre-v151 unchained entry',
        userId: 'legacy_admin',
        userName: 'مدير سابق',
        ipAddress: '127.0.0.1',
        prevHash: null,
        rowHash: null,
      },
    });
  } finally {
    await seedClient.$disconnect();
  }

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const authSession = await import('../../apps/web/src/lib/authSession');
  const { SCALE_SCHEMA_VERSION, dropAuditLogImmutabilityTriggers, ensureAuditLogImmutabilityTriggers } =
    await import('../../apps/web/src/lib/dbMigration');
  const { AUDIT_CHAIN_GENESIS } = await import('../../apps/web/src/lib/auditHashChain');
  const { verifyAuditLogChainSql } = await import('../../apps/web/src/lib/repos/auditRepo');
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { createTestSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql } = await import('../../apps/web/src/lib/repos/sampleRepo');

  const sampleResultsRoute = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const sampleStatusRoute = await import('../../apps/web/src/app/api/samples/[id]/status/route');
  const deviceApplyRoute = await import(
    '../../apps/web/src/app/api/devices/incoming-results/[id]/apply/route'
  );
  const auditLogsRoute = await import('../../apps/web/src/app/api/audit-logs/route');

  try {
    // ── TEST 1: Auto-upgrade v150 -> v151 + Pre-Migration Safety Backup + Triggers ──
    console.log('[TEST 1] v150 -> v151 upgrade creates pre-migration backup & installs immutability triggers...');
    await initDbWAL();

    const bakDir = path.join(tmpDir, 'backups');
    assert.strictEqual(fs.existsSync(bakDir), true, 'backups directory must be created on schema upgrade');
    const preBackups = fs
      .readdirSync(bakDir)
      .filter((f) => f.startsWith(`pre_schema_v150_to_v${SCALE_SCHEMA_VERSION}_`) && f.endsWith('.db'));
    assert.ok(preBackups.length >= 1, 'Pre-migration safety backup file must exist');
    assert.ok(
      fs.statSync(path.join(bakDir, preBackups[0])).size > 0,
      'Pre-migration safety backup must be non-empty'
    );

    const vRows: any[] = await prisma.$queryRawUnsafe('PRAGMA user_version;');
    assert.strictEqual(Number(vRows[0]?.user_version), SCALE_SCHEMA_VERSION, 'user_version must bump to 151');

    const trigRows: Array<{ name: string }> = await prisma.$queryRawUnsafe(
      `SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('audit_log_no_update', 'audit_log_no_delete') ORDER BY name ASC;`
    );
    assert.deepStrictEqual(
      trigRows.map((r) => r.name),
      ['audit_log_no_delete', 'audit_log_no_update'],
      'Both AuditLog immutability triggers must be installed'
    );
    console.log('   ✅ PASS\n');

    // ── Setup MULTI_USER staff & clinical entities ──
    await updateSettingsSql({ labName: 'مختبر السلسلة التشفيرية', authMode: 'MULTI_USER' } as any);

    const roles = [
      { role: 'OWNER', username: 'b3b_owner', name: 'د. مالك المختبر' },
      { role: 'PATHOLOGIST', username: 'b3b_patho', name: 'د. سلمى أخصائية' },
      { role: 'TECHNICIAN', username: 'b3b_tech', name: 'حيدر فني' },
    ] as const;

    const users: Record<string, { id: string; name: string; cookie: string }> = {};
    for (const spec of roles) {
      const staff = await prisma.staff.create({
        data: {
          name: spec.name,
          username: spec.username,
          passwordHash: await authSession.hashPasswordAsync(`Pass_${spec.username}!26`),
          role: spec.role,
          active: true,
        },
      });
      const sess = await authSession.createSessionSql({
        userId: staff.id,
        userName: staff.name,
        role: spec.role,
        ipAddress: '127.0.0.1',
      });
      users[spec.role] = {
        id: staff.id,
        name: staff.name,
        cookie: `${authSession.SESSION_COOKIE_NAME}=${sess.signedToken}`,
      };
    }

    const glu = await createTestSql({
      name: 'Fasting Blood Sugar',
      code: 'GLU',
      category: 'Chemistry',
      price: 5000,
      unit: 'mg/dL',
      refRangeLow: 70,
      refRangeHigh: 110,
      criticalLow: 40,
      criticalHigh: 400,
    });
    const patient = await createPatientSql({
      name: 'مريض اختبار السلسلة',
      age: 38,
      gender: 'MALE',
      phone: '07709998877',
    });
    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: [glu.id],
      paidAmount: 5000,
    });
    const sampleTestId = sample.tests[0].id;

    // ── TEST 2: SampleTest 3-stage attribution (enter -> modify -> verify -> forceOverwrite) ──
    console.log('[TEST 2] SampleTest preserves enteredById while stamping modifiedById & verifiedById...');

    // 2a. Technician enters initial result "95"
    const res1 = await sampleResultsRoute.PUT(
      new NextRequest(`http://127.0.0.1:3000/api/samples/${sample.id}/results`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: users.TECHNICIAN.cookie },
        body: JSON.stringify({
          results: [{ sampleTestId, resultValue: '95', status: 'COMPLETED' }],
        }),
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res1.status, 200);
    const afterEnter = await prisma.sampleTest.findUnique({ where: { id: sampleTestId } });
    assert.strictEqual(afterEnter?.enteredById, users.TECHNICIAN.id, 'enteredById must be TECHNICIAN');
    assert.ok(afterEnter?.enteredAt instanceof Date, 'enteredAt must be set');
    assert.strictEqual(afterEnter?.modifiedById, null, 'modifiedById must remain null on initial entry');
    assert.strictEqual(afterEnter?.modifiedAt, null, 'modifiedAt must remain null on initial entry');
    assert.strictEqual(afterEnter?.verifiedById, null, 'verifiedById must remain null before verification');

    // 2b. Pathologist modifies result "95" -> "142"
    const res2 = await sampleResultsRoute.PUT(
      new NextRequest(`http://127.0.0.1:3000/api/samples/${sample.id}/results`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: users.PATHOLOGIST.cookie },
        body: JSON.stringify({
          results: [{ sampleTestId, resultValue: '142', status: 'COMPLETED' }],
        }),
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res2.status, 200);
    const afterModify = await prisma.sampleTest.findUnique({ where: { id: sampleTestId } });
    assert.strictEqual(
      afterModify?.enteredById,
      users.TECHNICIAN.id,
      'Original enteredById MUST NOT be overwritten when Pathologist edits result'
    );
    assert.strictEqual(
      afterModify?.enteredAt?.getTime(),
      afterEnter?.enteredAt?.getTime(),
      'Original enteredAt MUST remain unchanged on edit'
    );
    assert.strictEqual(afterModify?.modifiedById, users.PATHOLOGIST.id, 'modifiedById must be PATHOLOGIST');
    assert.ok(afterModify?.modifiedAt instanceof Date, 'modifiedAt must be stamped');
    assert.strictEqual(afterModify?.verifiedById, null, 'verifiedById must still be null');

    // 2c. Pathologist verifies sample via PATCH /api/samples/[id]/status
    const res3 = await sampleStatusRoute.PATCH(
      new NextRequest(`http://127.0.0.1:3000/api/samples/${sample.id}/status`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: users.PATHOLOGIST.cookie },
        body: JSON.stringify({ status: 'VERIFIED' }),
      }),
      { params: { id: sample.id } }
    );
    assert.strictEqual(res3.status, 200);
    const verifyDto = await res3.json();
    const dtoTest = (verifyDto.tests || []).find((t: any) => t.id === sampleTestId);
    assert.strictEqual(dtoTest?.enteredById, users.TECHNICIAN.id, 'DTO must expose preserved enteredById');
    assert.strictEqual(dtoTest?.modifiedById, users.PATHOLOGIST.id, 'DTO must expose modifiedById');
    assert.strictEqual(dtoTest?.verifiedById, users.PATHOLOGIST.id, 'DTO must expose verifiedById immediately');
    assert.ok(dtoTest?.verifiedAt, 'DTO must expose verifiedAt immediately');

    // 2d. Owner forceOverwrites verified result via device inbox apply
    const device = await prisma.labDevice.create({
      data: {
        name: 'Mindray BS-240',
        brand: 'Mindray',
        model: 'BS-240',
        category: 'CHEMISTRY',
        protocol: 'HL7_V2',
        connectionType: 'TCP_IP',
        port: 5511,
        isActive: true,
      },
    });
    const inc = await prisma.incomingResult.create({
      data: {
        deviceId: device.id,
        deviceName: device.name,
        protocol: 'HL7',
        sampleNumber: sample.sampleNumber,
        testCode: 'GLU',
        testName: 'Glucose',
        resultValue: '148',
        status: 'PENDING',
      },
    });
    const res4 = await deviceApplyRoute.POST(
      new NextRequest(`http://127.0.0.1:3000/api/devices/incoming-results/${inc.id}/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: users.OWNER.cookie },
        body: JSON.stringify({
          sampleId: sample.id,
          testCatalogId: glu.id,
          forceOverwrite: true,
        }),
      }),
      { params: { id: inc.id } }
    );
    assert.strictEqual(res4.status, 200);
    const afterForce = await prisma.sampleTest.findUnique({ where: { id: sampleTestId } });
    assert.strictEqual(afterForce?.resultValue, '148');
    assert.strictEqual(
      afterForce?.enteredById,
      users.TECHNICIAN.id,
      'Original enteredById MUST remain TECHNICIAN even after forceOverwrite'
    );
    assert.strictEqual(afterForce?.modifiedById, users.OWNER.id, 'modifiedById must update to OWNER');
    assert.strictEqual(afterForce?.verifiedById, users.OWNER.id, 'verifiedById must update to approving OWNER');
    assert.ok(afterForce?.verifiedAt instanceof Date, 'verifiedAt must be updated');
    console.log('   ✅ PASS\n');

    // ── TEST 3: Cryptographic SHA-256 chain verification + API endpoint ──
    console.log('[TEST 3] AuditLog SHA-256 hash chain links linearly from GENESIS & passes API verification...');
    const allLogs = await prisma.$queryRawUnsafe<
      Array<{ id: string; action: string; prevHash: string | null; rowHash: string | null }>
    >(`SELECT "id", "action", "prevHash", "rowHash" FROM "AuditLog" ORDER BY rowid ASC;`);

    assert.ok(allLogs.length >= 6, `Expected >= 6 audit rows, got ${allLogs.length}`);
    assert.strictEqual(allLogs[0].id, 'audit-legacy-pre-v151');
    assert.strictEqual(allLogs[0].prevHash, null, 'Legacy pre-v151 row remains unchained');
    assert.strictEqual(allLogs[0].rowHash, null, 'Legacy pre-v151 row remains unchained');
    assert.strictEqual(allLogs[1].prevHash, AUDIT_CHAIN_GENESIS, 'First post-v151 row must chain from GENESIS');
    assert.match(String(allLogs[1].rowHash || ''), /^[a-f0-9]{64}$/, 'rowHash must be 64-char SHA-256 hex');

    for (let i = 2; i < allLogs.length; i++) {
      assert.strictEqual(
        allLogs[i].prevHash,
        allLogs[i - 1].rowHash,
        `Audit row #${i} (${allLogs[i].id}) prevHash must equal row #${i - 1} rowHash`
      );
      assert.match(String(allLogs[i].rowHash || ''), /^[a-f0-9]{64}$/);
    }

    const directVerify = await verifyAuditLogChainSql();
    assert.strictEqual(directVerify.valid, true, 'verifyAuditLogChainSql must report valid=true');
    assert.strictEqual(directVerify.legacyUnchainedRows, 1, 'Should count 1 legacy pre-v151 row');
    assert.strictEqual(directVerify.chainedRows, allLogs.length - 1, 'All post-v151 rows must be chained');
    assert.strictEqual(directVerify.firstBrokenId, null);

    // RBAC check: TECHNICIAN gets 403 on /api/audit-logs?verifyChain=1
    const techAuditRes = await auditLogsRoute.GET(
      new NextRequest('http://127.0.0.1:3000/api/audit-logs?verifyChain=1', {
        method: 'GET',
        headers: { cookie: users.TECHNICIAN.cookie },
      })
    );
    assert.strictEqual(techAuditRes.status, 403, 'TECHNICIAN must be denied /api/audit-logs?verifyChain=1');

    // OWNER gets 200 + chainIntegrity
    const ownerAuditRes = await auditLogsRoute.GET(
      new NextRequest('http://127.0.0.1:3000/api/audit-logs?verifyChain=1', {
        method: 'GET',
        headers: { cookie: users.OWNER.cookie },
      })
    );
    assert.strictEqual(ownerAuditRes.status, 200);
    const auditPayload = await ownerAuditRes.json();
    assert.strictEqual(auditPayload.chainIntegrity?.valid, true);
    assert.strictEqual(auditPayload.chainIntegrity?.legacyUnchainedRows, 1);
    assert.strictEqual(auditPayload.chainIntegrity?.chainedRows, allLogs.length - 1);
    console.log('   ✅ PASS\n');

    // ── TEST 4: SQLite immutability triggers block direct UPDATE and DELETE ──
    console.log('[TEST 4] SQLite triggers block direct UPDATE & DELETE on AuditLog...');
    const targetRow = allLogs[2];
    let updateBlocked = false;
    try {
      await prisma.$executeRawUnsafe(
        `UPDATE "AuditLog" SET "details" = 'FORGED' WHERE "id" = ?;`,
        targetRow.id
      );
    } catch (err: any) {
      updateBlocked = /AuditLog is immutable/i.test(String(err?.message || err));
    }
    assert.strictEqual(updateBlocked, true, 'Direct UPDATE on AuditLog MUST be rejected by trigger');

    let deleteBlocked = false;
    try {
      await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "id" = ?;`, targetRow.id);
    } catch (err: any) {
      deleteBlocked = /AuditLog is immutable/i.test(String(err?.message || err));
    }
    assert.strictEqual(deleteBlocked, true, 'Direct DELETE on AuditLog MUST be rejected by trigger');
    console.log('   ✅ PASS\n');

    // ── TEST 5: Offline tamper detection (ROW_HASH_MISMATCH & PREV_HASH_MISMATCH) ──
    console.log('[TEST 5] Offline SQLite tampering is caught immediately by verifyAuditLogChainSql()...');
    await dropAuditLogImmutabilityTriggers(prisma);
    await prisma.$executeRawUnsafe(
      `UPDATE "AuditLog" SET "details" = '{"tampered":true}' WHERE "id" = ?;`,
      targetRow.id
    );
    await ensureAuditLogImmutabilityTriggers(prisma);

    const tamperVerify = await verifyAuditLogChainSql();
    assert.strictEqual(tamperVerify.valid, false, 'Tampered row MUST fail verification');
    assert.strictEqual(tamperVerify.firstBrokenId, targetRow.id);
    assert.strictEqual(tamperVerify.firstBrokenReason, 'ROW_HASH_MISMATCH');

    const ownerTamperRes = await auditLogsRoute.GET(
      new NextRequest('http://127.0.0.1:3000/api/audit-logs?verifyChain=1', {
        method: 'GET',
        headers: { cookie: users.OWNER.cookie },
      })
    );
    assert.strictEqual(ownerTamperRes.status, 200);
    const tamperApiBody = await ownerTamperRes.json();
    assert.strictEqual(tamperApiBody.chainIntegrity?.valid, false);
    assert.strictEqual(tamperApiBody.chainIntegrity?.firstBrokenReason, 'ROW_HASH_MISMATCH');

    // Also test deleted middle row -> PREV_HASH_MISMATCH on next row
    await dropAuditLogImmutabilityTriggers(prisma);
    await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "id" = ?;`, targetRow.id);
    await ensureAuditLogImmutabilityTriggers(prisma);

    const deleteTamperVerify = await verifyAuditLogChainSql();
    assert.strictEqual(deleteTamperVerify.valid, false, 'Deleted chained row MUST break next row prevHash');
    assert.strictEqual(deleteTamperVerify.firstBrokenId, allLogs[3].id);
    assert.strictEqual(deleteTamperVerify.firstBrokenReason, 'PREV_HASH_MISMATCH');
    console.log('   ✅ PASS\n');

    console.log('==================================================================');
    console.log('🎉 ALL 5 BATCH 3B AUDIT CHAIN & IMMUTABILITY CHECKS PASSED!');
    console.log('==================================================================');
  } finally {
    await shutdownDbCleanly();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Batch 3B test suite failed:', err);
  process.exit(1);
});
