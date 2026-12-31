import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import {
  clearingResults, emptyResult, reconcileResults, resultTag, resultWriteOptions,
} from '../../apps/web/src/lib/resultSafety';

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-result-safety-'));
  process.env.LABRYO_DATA_DIR = dir;
  process.env.DATABASE_URL = prepareSqliteFixture(path.join(dir, 'test.db'));
  execFileSync(process.execPath, [
    require.resolve('prisma/build/index.js'), 'db', 'push', '--schema', 'apps/web/prisma/schema.prisma', '--skip-generate',
  ], { windowsHide: true });
  const repo = await import('../../apps/web/src/lib/repos');
  const { PUT } = await import('../../apps/web/src/app/api/samples/[id]/results/route');
  const { GET } = await import('../../apps/web/src/app/api/samples/route');
  const { POST } = await import('../../apps/web/src/app/api/samples/[id]/amend/route');
  const db = await repo.ensureDbReady();
  try {
    await repo.updateSettingsSql({ authMode: 'SINGLE_USER', lockReportsAfterPrint: false });
    await db.testCatalog.createMany({ data: [
      { id: 'cbc', code: 'CBC', name: 'CBC', category: 'Hematology', price: 1000 },
      { id: 'glu', code: 'GLU', name: 'Glucose', category: 'Chemistry', price: 1000 },
    ] });
    for (const category of ['CBC', 'CHEMISTRY']) {
      await db.labDevice.create({ data: {
        id: category, category, name: category, brand: 'Synthetic', model: 'Fixture', apiKey: category,
        connectionType: 'TCP_IP', protocol: 'ASTM_1394', autoMatchSample: true, isActive: true, status: 'ONLINE',
      } });
    }
    const visit = await repo.createSampleSql({
      patient: { name: 'Synthetic fixture', age: 35, gender: 'MALE' }, testIds: ['cbc', 'glu'],
    });
    const id = visit.id;
    const read = () => repo.lookupSampleByIdOrNumber(id);
    const readList = async () => {
      const list = await GET(new NextRequest('http://127.0.0.1:8080/api/samples?page=1&limit=50&includeDeltaCheck=false'));
      assert.equal(list.status, 200);
      return (await list.json()).samples.find((sample: any) => sample.id === id);
    };
    const row = (sample: any, key: string) => sample.tests.find((st: any) => st.testId === key);
    const ingest = (deviceId: string, code: string, value: string) => repo.processDeviceIngestSql({
      deviceId, protocol: 'ASTM_1394',
      rawPayload: ['H|\\^&|||Synthetic', 'P|1||P001||Synthetic', 'O|1|' + visit.sampleNumber + '||^^^' + code,
        'R|1|^^^' + code + '|' + value + '|unit||N||F', 'L|1|N'].join('\n'),
    });
    const save = async (base: any, results: any[], reason?: string) => {
      const req = new NextRequest('http://127.0.0.1:8080/api/samples/' + id + (reason ? '/amend' : '/results'), {
        method: reason ? 'POST' : 'PUT', headers: base ? { 'If-Match': resultWriteOptions(base).ifMatch } : {},
        body: JSON.stringify({ results, reason, status: 'IN_PROGRESS' }),
      });
      return (reason ? POST : PUT)(req, { params: Promise.resolve({ id }) });
    };
    assert.ok(resultTag(visit));
    assert(!row(await readList(), 'cbc').resultValue);
    assert.equal((await ingest('CBC', 'HGB', '13.8')).appliedItems, 1);
    const imported = await read();
    const report = row(imported, 'cbc').resultValue;
    assert.match(report, /HGB: 13\.8/);
    assert.equal(row(await readList(), 'cbc').resultValue, report, 'Device import must invalidate a cached visit immediately');
    assert.notEqual(resultTag(imported), resultTag(visit));
    const other = reconcileResults(visit.tests, imported.tests, st => st.testId === 'glu');
    assert.deepEqual(other.conflicts, []);
    assert(other.retained.has(row(visit, 'glu').id));
    assert.deepEqual(reconcileResults(visit.tests, imported.tests, st => st.testId === 'cbc').conflicts, ['CBC']);
    assert.equal((await save(visit, [{testId: 'cbc', resultValue: 'old'}])).status, 412);
    assert.equal((await save(null, [{testId: 'cbc', resultValue: ''}])).status, 422);
    const shell = '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]\nDEVICE: CUSTOM_CBC\nDIAGNOSTIC_REPORT: Enabled: OFF';
    assert(emptyResult(shell));
    assert(!emptyResult(report));
    assert(!emptyResult('0'));
    for (const value of [null, '   ', shell]) {
      const entries = [{testId: 'glu', resultValue: '100'}, {testId: 'cbc', resultValue: value}];
      assert.equal(clearingResults(imported.tests, entries).length, 1);
      assert.equal((await save(imported, entries)).status, 422);
      assert.equal(row(await read(), 'cbc').resultValue, report);
      assert(!row(await read(), 'glu').resultValue, 'No partial writes on conflict');
    }
    assert.equal((await save(imported, [{testId: 'glu', resultValue: '0'}])).status, 200);
    assert.equal((await save(imported, [{testId: 'glu', resultValue: '45'}])).status, 412);
    const zero = await read();
    assert.equal(row(zero, 'glu').resultValue, '0');
    assert.equal((await save(zero, [{testId: 'glu', resultValue: '', status: 'PENDING'}])).status, 200);
    assert(!row(await read(), 'glu').resultValue);
    assert.equal((await ingest('CHEMISTRY', 'GLU', '101')).appliedItems, 1);
    await repo.markSamplePrintedSql(id);
    const printed = await read();
    await db.labDevice.update({where: {id:'CBC'}, data: {status: 'OFFLINE'}});
    assert.equal(row(await read(), 'cbc').resultValue, report);
    assert.equal((await ingest('CBC', 'HGB', '15.4')).appliedItems, 0);
    assert.equal((await ingest('CHEMISTRY', 'GLU', '113')).appliedItems, 0);
    assert.equal(row(await read(), 'glu').resultValue, '101');
    const pending = await db.incomingResult.findFirstOrThrow({where: {deviceId:'CBC',resultValue:'15.4',status:'PENDING'}});
    assert.equal((await repo.applyIncomingResultSql(pending.id, id)).locked, true);
    assert.equal((await save(printed, [{testId: 'cbc', resultValue: 'old'}])).status, 409);
    assert.equal((await save(printed, [{testId: 'cbc', resultValue: ''}], 'Clear without confirmation')).status, 422);
    const correction = [{testId: 'cbc', resultValue: report.replace('13.8','14.1')}];
    assert.equal((await save(printed, correction, 'Reviewed synthetic correction')).status, 200);
    assert.equal((await save(printed, correction, 'Stale second station')).status, 412);
    const history = await db.sampleAmendment.findMany({where: {sampleId:id}});
    assert.equal(history.length, 1);
    assert.equal(JSON.parse(history[0].previousSnapshotJson).tests.find((st:any)=>st.code==='CBC').resultValue, report);
    console.log('PASS: device import, draft merge, stale/empty saves, explicit reset, print lock, inbox and amendments');
  } finally {
    await db.$disconnect();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
