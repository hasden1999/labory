/**
 * Issue 1 Regression Suite: Catalog Duplicate Detection (Name / Code / Both) & ReferenceRange PK Safety
 *
 * Exercises real SQLite + real `POST /api/tests` route handler on an isolated temp DB.
 * Self-bootstraps a temp SQLite DB in `os.tmpdir()` when invoked directly via `npx tsx`,
 * or reuses the isolated DB provisioned by `tools/run_test_suite.mjs`.
 *
 * Run with: npx tsx tests/unit/issue1_catalogDuplicateAndRangesPk.test.ts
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

function bootstrapIsolatedEnv() {
  const prevEnv = {
    LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
    LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
    LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    NEXT_PHASE: process.env.NEXT_PHASE,
  };

  delete process.env.LAB_LAN_CLIENT_MODE;
  delete process.env.LAB_DISABLE_DB_LOCK;
  delete process.env.NEXT_PHASE;

  const hasRunnerDb =
    typeof process.env.DATABASE_URL === 'string' &&
    process.env.DATABASE_URL.includes('isolated.db') &&
    typeof process.env.LABRYO_DATA_DIR === 'string' &&
    process.env.LABRYO_DATA_DIR.length > 0;

  let ownTmpDir: string | null = null;
  if (!hasRunnerDb) {
    ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-issue1-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);
  }

  return { prevEnv, ownTmpDir };
}

async function postTest(payload: Record<string, any>, postHandler: (req: Request) => Promise<Response>) {
  const req = new Request('http://127.0.0.1:3000/api/tests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const res = await postHandler(req);
  const body = (await res.json()) as any;
  return { status: res.status, body };
}

async function runTests() {
  console.log('==================================================================');
  console.log('🧪 ISSUE 1: CATALOG DUPLICATE DETECTION & REFERENCE RANGE PK SUITE');
  console.log('==================================================================\n');

  const { prevEnv, ownTmpDir } = bootstrapIsolatedEnv();

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { POST: testsPost } = await import('../../apps/web/src/app/api/tests/route');

  try {
    await initDbWAL();

    // 1. Add test with unique name/code -> 201 Created
    console.log('▶ [1/6] Adding unique catalog test via POST /api/tests -> 201...');
    const res1 = await postTest(
      {
        name: 'QA Alpha Marker',
        code: 'QA-ALP-1',
        category: 'Clinical Chemistry & Diabetes',
        price: 15000,
        unit: 'mg/dL',
      },
      testsPost
    );
    assert.strictEqual(res1.status, 201, `Expected 201 for unique test, got ${res1.status}: ${JSON.stringify(res1.body)}`);
    assert.ok(res1.body?.id, 'Created test must return a valid id');
    assert.strictEqual(res1.body.name, 'QA Alpha Marker');
    assert.strictEqual(res1.body.code, 'QA-ALP-1');
    console.log('   ✅ Unique test created with HTTP 201');

    // 2. SAME name + DIFFERENT code -> 409, isDuplicate: true, conflictType: 'name', no force:true jargon
    console.log('▶ [2/6] Submitting SAME name + DIFFERENT code -> 409 conflictType="name"...');
    const resDupName = await postTest(
      {
        name: 'QA Alpha Marker',
        code: 'QA-ALP-DIFF',
        category: 'Clinical Chemistry & Diabetes',
        price: 15000,
      },
      testsPost
    );
    assert.strictEqual(resDupName.status, 409, 'Duplicate name must return HTTP 409');
    assert.strictEqual(resDupName.body.isDuplicate, true, 'Duplicate name must set isDuplicate: true');
    assert.strictEqual(resDupName.body.conflictType, 'name', 'Duplicate name must set conflictType: "name"');
    assert.strictEqual(typeof resDupName.body.message, 'string');
    assert.ok(
      !/force\s*:\s*true/i.test(resDupName.body.message) && !/\bforce\b/i.test(resDupName.body.message),
      `Conflict message must not expose raw "force: true" jargon, got: ${resDupName.body.message}`
    );
    console.log('   ✅ Duplicate name blocked with 409 conflictType="name" and clean Arabic message');

    // 3. DIFFERENT name + SAME code -> 409, isDuplicate: true, conflictType: 'code'
    console.log('▶ [3/6] Submitting DIFFERENT name + SAME code -> 409 conflictType="code"...');
    const resDupCode = await postTest(
      {
        name: 'QA Distinct Test Name',
        code: 'qa-alp-1', // case-insensitive check
        category: 'Clinical Chemistry & Diabetes',
        price: 16000,
      },
      testsPost
    );
    assert.strictEqual(resDupCode.status, 409, 'Duplicate code must return HTTP 409');
    assert.strictEqual(resDupCode.body.isDuplicate, true, 'Duplicate code must set isDuplicate: true');
    assert.strictEqual(resDupCode.body.conflictType, 'code', 'Duplicate code must set conflictType: "code"');
    assert.ok(
      !/force\s*:\s*true/i.test(resDupCode.body.message),
      `Conflict message must not expose "force: true" jargon, got: ${resDupCode.body.message}`
    );
    console.log('   ✅ Duplicate code blocked with 409 conflictType="code"');

    // 4. SAME name + SAME code -> 409, isDuplicate: true, conflictType: 'both'
    console.log('▶ [4/6] Submitting SAME name + SAME code -> 409 conflictType="both"...');
    const resDupBoth = await postTest(
      {
        name: 'QA Alpha Marker',
        code: 'QA-ALP-1',
        category: 'Clinical Chemistry & Diabetes',
        price: 15000,
      },
      testsPost
    );
    assert.strictEqual(resDupBoth.status, 409, 'Duplicate name+code must return HTTP 409');
    assert.strictEqual(resDupBoth.body.isDuplicate, true, 'Duplicate both must set isDuplicate: true');
    assert.strictEqual(resDupBoth.body.conflictType, 'both', 'Duplicate both must set conflictType: "both"');
    assert.ok(
      !/force\s*:\s*true/i.test(resDupBoth.body.message),
      `Conflict message must not expose "force: true" jargon, got: ${resDupBoth.body.message}`
    );
    console.log('   ✅ Duplicate name+code blocked with 409 conflictType="both"');

    // 5. Immediately change BOTH name & code -> 201 Created without restart
    console.log('▶ [5/6] Immediately changing BOTH name & code -> 201 Created without restart...');
    const resRecovered = await postTest(
      {
        name: 'QA Gamma Recovery Test',
        code: 'QA-GAM-99',
        category: 'Clinical Chemistry & Diabetes',
        price: 18000,
      },
      testsPost
    );
    assert.strictEqual(resRecovered.status, 201, `Immediate retry with unique name & code must return 201, got ${resRecovered.status}`);
    assert.strictEqual(resRecovered.body.name, 'QA Gamma Recovery Test');
    assert.strictEqual(resRecovered.body.code, 'QA-GAM-99');
    console.log('   ✅ Immediate recovery succeeded with HTTP 201');

    // 6. Add TWO consecutive tests passing identical temp ReferenceRange ID `new_r_1` -> BOTH succeed 201 with unique DB PKs
    console.log('▶ [6/6] Adding TWO consecutive tests with referenceRanges id="new_r_1" (P2002 PK regression)...');
    const sharedRangePayload = [
      { id: 'new_r_1', label: 'Adults', text: '10 - 20', low: 10, high: 20 },
    ];
    const pkTest1 = await postTest(
      {
        name: 'QA PK Range Test One',
        code: 'QA-PK-1',
        category: 'Thyroid & Hormones',
        price: 12000,
        referenceRanges: sharedRangePayload,
      },
      testsPost
    );
    assert.strictEqual(pkTest1.status, 201, `First range test must return 201, got ${pkTest1.status}: ${JSON.stringify(pkTest1.body)}`);
    assert.strictEqual(pkTest1.body.referenceRanges?.length, 1);

    const pkTest2 = await postTest(
      {
        name: 'QA PK Range Test Two',
        code: 'QA-PK-2',
        category: 'Thyroid & Hormones',
        price: 14000,
        referenceRanges: sharedRangePayload,
      },
      testsPost
    );
    assert.strictEqual(pkTest2.status, 201, `Second range test with same temp id "new_r_1" must return 201 (no P2002 crash), got ${pkTest2.status}: ${JSON.stringify(pkTest2.body)}`);
    assert.strictEqual(pkTest2.body.referenceRanges?.length, 1);

    const rr1Id = pkTest1.body.referenceRanges[0].id;
    const rr2Id = pkTest2.body.referenceRanges[0].id;
    assert.ok(rr1Id && rr1Id !== 'new_r_1', `Expected freshly generated PK instead of temp id "new_r_1", got ${rr1Id}`);
    assert.ok(rr2Id && rr2Id !== 'new_r_1', `Expected freshly generated PK instead of temp id "new_r_1", got ${rr2Id}`);
    assert.notStrictEqual(rr1Id, rr2Id, 'Two consecutive tests must receive strictly unique ReferenceRange.id PKs');

    const dbRanges = await prisma.referenceRange.findMany({
      where: { id: { in: [rr1Id, rr2Id] } },
    });
    assert.strictEqual(dbRanges.length, 2, 'Both ReferenceRange rows must exist in SQLite DB');
    console.log(`   ✅ Both consecutive tests succeeded 201 with unique PKs (${rr1Id} vs ${rr2Id})`);

    console.log('\n==================================================================');
    console.log('✅ ALL 6/6 ISSUE 1 ASSERTIONS PASSED!');
    console.log('==================================================================');
  } finally {
    await shutdownDbCleanly().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (ownTmpDir) {
      try {
        fs.rmSync(ownTmpDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ ISSUE 1 TEST FAILED:', err);
    process.exit(1);
  });
