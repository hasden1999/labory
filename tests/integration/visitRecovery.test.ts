import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { getIsolatedE2eEnv } from '../e2e/harness/isolatedSqlite';

const lostReply = 73;
const order = (patientId: string) => ({
  patientId, testIds: ['t-fbs'], paidAmount: 1000, paymentMethod: 'نقداً',
});

async function run() {
  delete process.env.LABRYO_ARCHIVE_DIR;
  delete process.env.LABRYO_SECONDARY_BACKUP_DIR;
  process.env.LABRYO_SKIP_SHUTDOWN_BACKUP = '1';
  if (process.argv.includes('--write-once') || process.argv.includes('--recover')) {
    const dir = process.env.LABRYO_DATA_DIR!;
    assert.equal(path.dirname(dir), os.tmpdir());
    assert.ok(path.basename(dir).startsWith('labryo-e2e-suite-'));
    assert.equal(process.env.DATABASE_URL, 'file:' + path.join(dir, 'lab.db').replace(/\\/g, '/'));
    if (process.argv.includes('--recover')) return recover();
    const { createSampleSql } = await import('../../apps/web/src/lib/repos');
    await createSampleSql(order(process.env.QA_VISIT_PATIENT!));
    // The commit finished, but no sample number reached the caller.
    process.exit(lostReply);
  }

  const { repos } = await getIsolatedE2eEnv();
  const { shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const env = { ...process.env };
  try {
    const first = await repos.createPatientSql({ name: 'مريض اختبار متشابه', age: 35, gender: 'MALE', phone: '07700000001' });
    const second = await repos.createPatientSql({ name: first.name, age: 36, gender: 'MALE', phone: '07700000002' });
    assert.notEqual(second.id, first.id);
    const confirmed = await repos.createSampleSql(order(first.id));
    Object.assign(env, { QA_VISIT_PATIENT: second.id, QA_FIRST: first.id, QA_CONFIRMED: confirmed.id });
  } finally {
    await shutdownDbCleanly();
  }
  for (const [mode, code] of [['--write-once', lostReply], ['--recover', 0]] as const) {
    const child = spawnSync(process.execPath, [require.resolve('tsx/cli'), __filename, mode], {
      env, windowsHide: true, stdio: 'inherit', timeout: 120000,
    });
    assert.equal(child.status, code, 'Unexpected child exit in ' + mode);
  }
}

async function recover() {
  const repos = await import('../../apps/web/src/lib/repos');
  const { prisma, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  try {
    await repos.ensureDbReady();
    const first = { id: process.env.QA_FIRST! };
    const second = { id: process.env.QA_VISIT_PATIENT! };
    const confirmed = await prisma.sample.findUniqueOrThrow({ where: { id: process.env.QA_CONFIRMED! } });
    const persisted = await prisma.sample.findFirstOrThrow({ where: { patientId: second.id } });
    assert.notEqual(persisted.id, confirmed.id);
    assert.notEqual(persisted.sampleNumber, confirmed.sampleNumber);
    const [retry] = await Promise.allSettled([repos.createSampleSql(order(second.id))]);
    const visits = await prisma.sample.findMany({ orderBy: { sampleNumber: 'asc' } });
    const receipts = await prisma.financialTransaction.findMany({ where: { type: 'INCOME_SAMPLE' } });
    console.log('[REC-04]', { retry: retry.status, visits: visits.length, receipts: receipts.length });
    assert.equal(visits.length, 2, 'Lost reply followed by one retry created an extra visit');
    assert.equal(receipts.length, 2, 'Expected one receipt per visit');
    if (retry.status === 'fulfilled') assert.equal(retry.value.id, persisted.id);
    else assert.match(String(retry.reason), /duplicate|مكرر|مسبق|تكرار|بالفعل|مسجل|موجود/i);
    for (const [patient, sample] of [[first, confirmed], [second, persisted]] as const) {
      assert.equal(visits.find(row => row.id === sample.id)?.patientId, patient.id);
      const payments = receipts.filter(row => row.sampleId === sample.id);
      assert.equal(payments.length, 1);
      assert.equal(payments[0].amount, 1000);
      assert.equal(payments[0].patientId, patient.id);
    }
    assert.deepEqual(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check'), []);
    console.log('[REC-04] PASS');
  } finally {
    await shutdownDbCleanly();
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
