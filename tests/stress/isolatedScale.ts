import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

// Called only from the live runner, before it starts its own loopback server.
export async function seedIsolatedScale(dir: string, file: string, count: string) {
  const root = path.dirname(dir);
  assert.equal(path.dirname(root), os.tmpdir());
  assert.ok(path.basename(root).startsWith('labryo-live-qa-'));
  assert.equal(file, path.join(root, 'data', 'lab.db'));
  process.env.LABRYO_DATA_DIR = dir;
  process.env.DATABASE_URL = 'file:' + file.replace(/\\/g, '/');
  process.env.LABRYO_SKIP_SHUTDOWN_BACKUP = '1';
  const repos = await import('../../apps/web/src/lib/repos');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const { shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  try {
    await repos.ensureDbReady();
    await ensureSqliteCatalogSynced();
    await repos.updateSettingsSql({ labName: 'مختبر تجريبي', isConfigured: true, authMode: 'SINGLE_USER' });
  } finally {
    await shutdownDbCleanly();
  }
  execFileSync(process.execPath, [require.resolve('tsx/cli'), path.join(__dirname, 'seed_scale.ts')], {
    windowsHide: true, stdio: 'inherit', env: { ...process.env, SEED_DB: file, SEED_PATIENTS: count },
  });
}

// Short API preflight only. A worker is not a workstation or a capacity guarantee.
export async function measureIsolatedScale(base: string, file: string, output: string, count: number) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(process.env.LABRYO_DATA_DIR, path.dirname(file));
  const db = new PrismaClient({ datasources: { db: { url: 'file:' + file.replace(/\\/g, '/') } } });
  const report = path.join(output, 'scale-preflight.json');
  const rounds = [];
  try {
    const patients = await db.patient.count();
    const samples = await db.sample.count();
    const results = await db.sampleTest.count();
    const test = await db.testCatalog.findFirstOrThrow({ where: { active: true, price: { gt: 0 } } });
    assert.equal(patients, count);
    console.log('Scale preflight', { patients, samples, results, report });
    const limits = { search: 500, save: 1000, ledger: 2000 };
    let sequence = 0;
    const confirmed = new Map<string, string>();
    const cold: Record<string, number> = {};
    for (const workers of [1, 2, 5, 10, 20]) {
      const timings = { search: [] as number[], save: [] as number[], ledger: [] as number[] };
      const errors: string[] = [];
      async function worker(id: number, mode: 'cold' | 'mixed' | 'search' = 'mixed') {
        const requests = { cold: 3, mixed: 60, search: 20 }[mode];
        for (let i = 0; i < requests && !errors.length; i++) {
          const op = mode === 'search' ? 'search' : (['search', 'save', 'ledger'] as const)[(id + i) % 3];
          const route = {
            search: '/api/patients/search?q=' + encodeURIComponent('محمد') + '&limit=25',
            save: '/api/samples',
            ledger: '/api/financials/ledger?page=1&limit=200&timeframe=all',
          }[op];
          const patientName = op === 'save' ? 'مريض اختبار ' + (++sequence) : '';
          const start = performance.now();
          try {
            const response = await fetch(base + route, {
              signal: AbortSignal.timeout(30000),
              ...(op === 'save' ? {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  patientName, patientAge: 30, patientGender: 'ذكر', paymentMethod: 'نقداً',
                  testIds: [test.id], paidAmount: test.price, discount: 0,
                }),
              } : {}),
            });
            assert.ok(response.ok, 'HTTP ' + response.status);
            const data = await response.json();
            assert.ok(data && typeof data === 'object');
            if (op === 'search') {
              assert.ok(Array.isArray(data) && data.length && data.every(row => row.id && row.name.includes('محمد')),
                'invalid search results');
            } else if (op === 'ledger') {
              const rows = data.items ?? data.transactions ?? data;
              assert.ok(Array.isArray(rows) && rows.length && rows.every(row => Number.isFinite(Number(row.amount))),
                'invalid ledger');
            } else {
              assert.ok(data.id && !confirmed.has(data.id), 'missing or duplicate sample id');
              confirmed.set(data.id, patientName);
            }
            const elapsed = Math.round(performance.now() - start);
            if (mode === 'cold') cold[op] = elapsed;
            else timings[op].push(elapsed);
          } catch (err) {
            errors.push(op + ': ' + String(err).slice(0, 150));
          }
        }
      }
      if (workers === 1) await worker(0, 'cold');
      const started = performance.now();
      await Promise.all(Array.from({ length: workers }, (_, i) => worker(i)));
      const elapsedMs = Math.round(performance.now() - started);
      const summarize = () => Object.entries(timings).map(([op, times]) => {
        times.sort((a, b) => a - b);
        const p = (n: number) => times[Math.ceil(times.length * n) - 1] ?? null;
        return { op, n: times.length, p50: p(.5), p95: p(.95), p99: p(.99) };
      });
      const metrics = summarize();
      const saved = await db.sample.count() - samples;
      if (saved !== confirmed.size) errors.push('sample count mismatch');
      const ids = Array.from(confirmed.keys());
      const rows = await db.sample.findMany({ where: { id: { in: ids } },
        select: { id: true, patient: { select: { name: true } }, paidAmount: true, remainingAmount: true } });
      if (rows.length !== ids.length || rows.some(row => row.patient.name !== confirmed.get(row.id) ||
          row.paidAmount !== test.price || row.remainingAmount !== 0)) errors.push('sample or payment mismatch');
      const receipts = await db.financialTransaction.findMany({ where: { sampleId: { in: ids }, type: 'INCOME_SAMPLE' },
        select: { sampleId: true, amount: true } });
      if (receipts.length !== ids.length || new Set(receipts.map(row => row.sampleId)).size !== ids.length ||
          receipts.some(row => row.amount !== test.price)) errors.push('receipt mismatch');
      const ok = !errors.length && metrics.every(m => m.n && m.p95 !== null && m.p95 <= limits[m.op as keyof typeof limits]);
      // At a slow search level keep the same concurrency and query, removing other work.
      let searchOnly;
      if (!errors.length && metrics.some(m => m.op === 'search' && m.p95 !== null && m.p95 > limits.search)) {
        timings.search = [];
        await Promise.all(Array.from({ length: workers }, (_, i) => worker(i, 'search')));
        searchOnly = summarize().find(m => m.op === 'search');
      }
      const round = { workers, metrics, errors, saved, elapsedMs, ok, searchOnly };
      rounds.push(round);
      fs.writeFileSync(report, JSON.stringify({ patients, samples, results, cold, rounds }, null, 2));
      console.log(JSON.stringify(round));
      if (!ok) {
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    await db.$disconnect();
  }
}
