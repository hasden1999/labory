import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getIsolatedE2eEnv } from '../e2e/harness/isolatedSqlite';

async function drill() {
  delete process.env.LABRYO_ARCHIVE_DIR;
  delete process.env.LABRYO_SECONDARY_BACKUP_DIR;
  process.env.LABRYO_SKIP_SHUTDOWN_BACKUP = '1';
  const { tmpDir, repos, getPrintRoute, putResultsRoute } = await getIsolatedE2eEnv();
  const { prisma, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { archiveYearData, lookupArchivedSampleSql } = await import('../../apps/web/src/lib/archiveEngine');
  const { createBackupSnapshotUnified, restoreBackupUnified } = await import('../../apps/web/src/lib/backupEngine');
  const years = [2020, 2021];
  const reason = 'تصحيح نتيجة اصطناعية بعد إعادة الفحص';
  const request = (id: string, action: string, body: object) => new Request(
    'http://localhost/api/samples/' + id + '/' + action,
    { method: action === 'results' ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body) }
  );
  async function saveResult(id: string) {
    const saved = await putResultsRoute(request(id, 'results', {
      results: [{ testId: 't-fbs', resultValue: '92' }], status: 'COMPLETED',
    }), { params: { id } });
    assert.equal(saved.status, 200);
  }
  try {
    if (!process.argv.includes('--recover')) {
      const mirror = path.join(tmpDir, 'external');
      await repos.updateSettingsSql({ labName: 'مختبر الاستعادة', isConfigured: true,
        authMode: 'SINGLE_USER', secondaryBackupDir: mirror });
      const patient = await repos.createPatientSql({ name: 'مريض تجربة الاستعادة', age: 30, gender: 'MALE' });
      for (const year of years) {
        await prisma.sample.create({ data: {
          id: 'history-' + year, sampleNumber: year, patientId: patient.id, status: 'DELIVERED',
          priceTotal: 10000, paidAmount: 10000, remainingAmount: 0, paymentStatus: 'PAID',
          paymentMethod: 'نقداً', createdAt: new Date(year, 4, 15),
          tests: { create: [{ testId: 't-fbs', resultValue: String(year - 1900), status: 'VERIFIED', priceAtTime: 10000 }] },
        } });
        const archived = await archiveYearData({ year, minRetentionYears: 3 });
        assert.equal(archived.archivedSamples, 1);
        assert.ok(archived.secondaryArchivePath);
      }
      const revised = await repos.createSampleSql({ patientId: patient.id, testIds: ['t-fbs'], paidAmount: 1000 });
      const id = revised.id;
      await saveResult(id);
      const printed = await import('../../apps/web/src/app/api/samples/[id]/mark-printed/route');
      const amend = await import('../../apps/web/src/app/api/samples/[id]/amend/route');
      const mark = await printed.POST(request(id, 'mark-printed', { source: 'qa', paperSize: 'A4' }), { params: { id } });
      assert.equal(mark.status, 200);
      const revision = await amend.POST(request(id, 'amend', {
        reason, results: [{ testId: 't-fbs', resultValue: '104' }],
      }), { params: { id } });
      assert.equal(revision.status, 200);
      const recent = await repos.createSampleSql({ patientId: patient.id, testIds: ['t-fbs'], paidAmount: 0, allowDuplicate: true });
      assert.ok(recent.remainingAmount > 0);
      const password = randomUUID();
      const snapshot = await createBackupSnapshotUnified({ encrypt: true, password, secondaryBackupDir: mirror });
      assert.ok(snapshot.secondaryMirror?.copied);
      for (let run = 1; run <= 3; run++) {
        const start = Date.now();
        execFileSync(process.execPath, [require.resolve('tsx/cli'), __filename, '--recover'], {
          windowsHide: true, stdio: 'inherit', timeout: 300000,
          env: {
            ...process.env, QA_SNAPSHOT: path.join(mirror, snapshot.fileName), QA_PASSPHRASE: password,
            QA_PATIENT: patient.id, QA_REVISED: id, QA_RECENT: recent.id, QA_DUE: String(recent.remainingAmount), QA_RUN: String(run),
          },
        });
        console.log('[REC-02]', run, 'PASS', Date.now() - start, 'ms');
      }
      return;
    }

    const filePath = process.env.QA_SNAPSHOT!;
    const destination = path.join(tmpDir, 'archives');
    fs.mkdirSync(destination, { recursive: true });
    const restore = () => restoreBackupUnified({ kind: 'labbakFile', filePath, password: process.env.QA_PASSPHRASE });
    const sentinel = await repos.createPatientSql({ name: 'سجل مؤقت قبل الاستعادة', age: 40, gender: 'MALE' });
    if (process.env.QA_RUN === '1') {
      const partial = path.join(tmpDir, 'partial.labbak');
      fs.writeFileSync(partial, fs.readFileSync(filePath).subarray(0, 120));
      const truncated = await restoreBackupUnified({ kind: 'labbakFile', filePath: partial, password: process.env.QA_PASSPHRASE });
      assert.equal(truncated.success, false);
      assert.ok(await prisma.patient.findUnique({ where: { id: sentinel.id } }));
      const missing = await restore();
      assert.equal(missing.success, false);
      assert.match(missing.message, /2020/);
      assert.ok(await prisma.patient.findUnique({ where: { id: sentinel.id } }));
    }
    for (const year of years) {
      const name = 'archive_' + year + '.db';
      const src = path.join(path.dirname(filePath), 'archives', name);
      const dst = path.join(destination, name);
      fs.copyFileSync(src + '.sha256.json', dst + '.sha256.json');
      if (year === 2020 && process.env.QA_RUN === '1') {
        fs.writeFileSync(dst, 'incomplete');
        const incomplete = await restore();
        assert.equal(incomplete.success, false);
        assert.match(incomplete.message, /2020/);
        assert.ok(await prisma.patient.findUnique({ where: { id: sentinel.id } }));
      }
      fs.copyFileSync(src, dst);
    }
    const restored = await restore();
    assert.ok(restored.success, restored.message);
    assert.equal(await prisma.patient.count({ where: { id: sentinel.id } }), 0);
    const recent = await prisma.sample.findUniqueOrThrow({ where: { id: process.env.QA_RECENT! } });
    assert.equal(recent.patientId, process.env.QA_PATIENT);
    assert.equal(String(recent.remainingAmount), process.env.QA_DUE);
    assert.equal((await repos.getSettingsSql()).labName, 'مختبر الاستعادة');
    const revisedId = process.env.QA_REVISED!;
    const amendment = await prisma.sampleAmendment.findFirstOrThrow({ where: { sampleId: revisedId } });
    assert.equal(amendment.version, 2);
    assert.equal(JSON.parse(amendment.previousSnapshotJson).tests[0].resultValue, '92');
    const revised = await prisma.sample.findUniqueOrThrow({ where: { id: revisedId } });
    assert.equal(revised.lastAmendmentReason, reason);
    assert.equal((await prisma.sampleTest.findFirstOrThrow({ where: { sampleId: revisedId } })).resultValue, '104');
    const receipts = await prisma.financialTransaction.findMany({ where: { sampleId: revisedId, type: 'INCOME_SAMPLE' } });
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].amount, 1000);
    for (const year of years) {
      const id = 'history-' + year;
      const archived = await lookupArchivedSampleSql(id);
      assert.equal(archived?.sample.patient.id, recent.patientId);
      assert.equal(archived?.sample.tests[0].resultValue, String(year - 1900));
      const print = await getPrintRoute(new Request(`http://localhost/api/samples/${id}/print?force=true`),
        { params: { id } });
      assert.equal(print.status, 200);
      assert.ok((await print.text()).includes('مريض تجربة الاستعادة'));
    }
    const next = await repos.createSampleSql({ patientId: recent.patientId, testIds: ['t-fbs'], allowDuplicate: true });
    assert.notEqual(next.id, recent.id);
    await saveResult(next.id);
    const report = await getPrintRoute(new Request('http://localhost/api/samples/' + next.id + '/print?force=true'),
      { params: { id: next.id } });
    assert.equal(report.status, 200);
    assert.ok((await report.text()).includes('مريض تجربة الاستعادة'));
    assert.deepEqual(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check'), []);
  } finally {
    await shutdownDbCleanly();
  }
}

drill().catch(error => { console.error(error); process.exitCode = 1; });
