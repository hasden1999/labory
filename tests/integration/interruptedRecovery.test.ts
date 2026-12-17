import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getIsolatedE2eEnv } from '../e2e/harness/isolatedSqlite';

async function run() {
  delete process.env.LABRYO_ARCHIVE_DIR;
  delete process.env.LABRYO_SECONDARY_BACKUP_DIR;
  process.env.LABRYO_SKIP_SHUTDOWN_BACKUP = '1';
  const mode = process.argv[2];
  if (mode) return scenario(mode);

  const { repos, tmpDir } = await getIsolatedE2eEnv();
  const { shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { createBackupSnapshotUnified } = await import('../../apps/web/src/lib/backupEngine');
  const password = randomUUID();
  const env = { ...process.env, QA_PASSPHRASE: password };
  try {
    const initial = await repos.createPatientSql({ name: 'قبل النسخ', age: 40, gender: 'MALE' });
    const original = await createBackupSnapshotUnified({ encrypt: true, password });
    const latest = await repos.createPatientSql({ name: 'بعد النسخ', age: 45, gender: 'MALE' });
    Object.assign(env, { QA_ORIGINAL: original.fileName, QA_BEFORE: initial.id, QA_AFTER: latest.id });
    fs.writeFileSync(path.join(tmpDir, 'qa-interrupt'), original.fileName, { flag: 'wx' });
  } finally {
    await shutdownDbCleanly();
  }
  for (const [step, code] of [['full', 0], ['backup', 74], ['restore', 75], ['reopen', 0]] as const) {
    const result = spawnSync(process.execPath, [require.resolve('tsx/cli'), __filename, step], {
      env, windowsHide: true, stdio: 'inherit', timeout: 180000,
    });
    assert.equal(result.status, code, 'Unexpected child exit at ' + step);
    console.log('[REC-03]', step, 'PASS');
  }
}

async function scenario(mode: string) {
  const dir = fs.realpathSync(process.env.LABRYO_DATA_DIR!);
  assert.equal(path.dirname(dir), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith('labryo-e2e-suite-'));
  assert.equal(process.env.DATABASE_URL, 'file:' + path.join(dir, 'lab.db').replace(/\\/g, '/'));
  const fileName = fs.readFileSync(path.join(dir, 'qa-interrupt'), 'utf8');
  assert.equal(fileName, process.env.QA_ORIGINAL);
  const { prisma, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  const { ensureDbReady } = await import('../../apps/web/src/lib/repos');
  const { createBackupSnapshotUnified, restoreBackupUnified, listBackupSnapshotsUnified, resolveBackupDir } =
    await import('../../apps/web/src/lib/backupEngine');
  const password = process.env.QA_PASSPHRASE!;
  const rename = fs.renameSync;
  try {
    await ensureDbReady();
    assert.deepEqual(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check'), []);
    assert.equal(await prisma.patient.count(), 2);
    for (const id of [process.env.QA_BEFORE!, process.env.QA_AFTER!]) {
      assert.ok(await prisma.patient.findUnique({ where: { id } }));
    }
    const published = listBackupSnapshotsUnified();
    assert.ok(published.some(item => item.fileName === fileName));
    if (mode !== 'reopen') assert.equal(published.length, 1);
    if (mode === 'full' || mode === 'backup') {
      fs.renameSync = (source, dest) => {
        if (path.dirname(String(dest)) === resolveBackupDir() && String(dest).endsWith('.labbak')) {
          assert.ok(fs.statSync(source).size > 0);
          if (mode === 'backup') process.exit(74);
          throw Object.assign(new Error('ENOSPC (simulation)'), { code: 'ENOSPC' });
        }
        return rename(source, dest);
      };
      await assert.rejects(createBackupSnapshotUnified({ encrypt: true, password }), /ENOSPC/);
      assert.deepEqual(listBackupSnapshotsUnified().map(item => item.fileName), [fileName]);
      return;
    }
    if (mode === 'restore') {
      // Stop this disposable process in the open transaction after the old patient rows were cleared.
      prisma.$use(async (params, next) => {
        const result = await next(params);
        const sql = params.args?.query ?? params.args?.[0];
        if (params.action === 'executeRaw' && String(sql).includes('DELETE FROM main."Patient"')) {
          assert.ok(params.runInTransaction);
          assert.equal(Number(result), 2);
          process.exit(75);
        }
        return result;
      });
    }
    const restored = await restoreBackupUnified({ kind: 'fileName', fileName, password });
    assert.ok(restored.success, restored.message);
    assert.equal(await prisma.patient.count(), 1);
    assert.ok(await prisma.patient.findUnique({ where: { id: process.env.QA_BEFORE! } }));
    assert.deepEqual(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check'), []);
  } finally {
    fs.renameSync = rename;
    await shutdownDbCleanly();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
