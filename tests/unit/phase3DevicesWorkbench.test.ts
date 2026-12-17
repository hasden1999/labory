import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  parseHl7V2,
  parseHl7V2Messages,
  sanitizeHistogramCurve,
  renderCbcHistogramsSvg,
  MAX_CBC_HISTOGRAM_POINTS,
} from '../../apps/web/src/lib/deviceEngine';
import {
  parseCbcData,
  renderCbcTemplate,
} from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';

const require = createRequire(import.meta.url);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase3-devices-'));
const tmpDataDir = path.join(tmpRoot, 'data');
const tmpDbPath = path.join(tmpRoot, 'test_phase3_devices.db');
fs.mkdirSync(tmpDataDir, { recursive: true });

const prevDbUrl = process.env.DATABASE_URL;
const prevDataDir = process.env.LABRYO_DATA_DIR;

function provisionIsolatedDb(): void {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [process.cwd()] });
  const schemaPath = path.resolve(process.cwd(), 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(tmpDbPath);
  const res = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: dbUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (res.status !== 0) {
    throw new Error(`Prisma db push failed:\n${res.stdout}\n${res.stderr}`);
  }
  process.env.DATABASE_URL = dbUrl;
  process.env.LABRYO_DATA_DIR = tmpDataDir;
}

after(async () => {
  try {
    const prismaMod = await import('../../apps/web/src/lib/prisma');
    await prismaMod.prisma.$disconnect().catch(() => {});
  } catch {}

  if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevDbUrl;
  if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
  else process.env.LABRYO_DATA_DIR = prevDataDir;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      break;
    } catch {
      const end = Date.now() + 100;
      while (Date.now() < end) {}
    }
  }
});

describe('1. HL7 CBC Histogram Parsing (HISTOGRAM.BINARY & Numeric Arrays)', () => {
  it('extracts base64 Mindray/Dymind HISTOGRAM.BINARY and comma/space numeric curves without polluting items', () => {
    // Generate 300-point WBC curve to verify downsampling strictly bounds to <= 256 points
    const rawWbcBytes = Uint8Array.from({ length: 300 }, (_, i) => {
      const peak1 = Math.round(180 * Math.exp(-Math.pow((i - 75) / 22, 2)));
      const peak2 = Math.round(220 * Math.exp(-Math.pow((i - 190) / 35, 2)));
      return Math.min(255, peak1 + peak2);
    });
    const wbcBase64 = Buffer.from(rawWbcBytes).toString('base64');

    const rawRbcBytes = Uint8Array.from({ length: 128 }, (_, i) =>
      Math.round(200 * Math.exp(-Math.pow((i - 64) / 18, 2)))
    );
    const rbcBase64 = Buffer.from(rawRbcBytes).toString('base64');

    const hl7 = [
      'MSH|^~\\&|BC-30s|Mindray|LIS|LAB|20261125120000||ORU^R01|MSG501|P|2.3.1||||||UNICODE',
      'PID|1||9101||Ali^Hassan||19910505|M',
      'OBR|1||9101|00001^Automated Count^99MRC||20261125120000||||||||||||||HM',
      'OBX|1|IS|08001^Take Mode^99MRC||O||||||F',
      'OBX|2|NM|6690-2^WBC^LN||7.8|10*9/L|4.0-10.0|N|||F',
      'OBX|3|NM|789-8^RBC^LN||4.90|10*12/L|3.80-5.80|N|||F',
      'OBX|4|NM|718-7^HGB^LN||14.6|g/dL|11.5-16.5|N|||F',
      'OBX|5|NM|777-3^PLT^LN||265|10*9/L|100-300|N|||F',
      // Scalar histogram metadata lines that MUST be ignored (must not corrupt curves or items)
      'OBX|6|NM|15004^WBC Histogram. Total^99MRC||256||||||F',
      'OBX|7|NM|15005^WBC Histogram. Left Line^99MRC||35||||||F',
      // Real base64 ED Mindray binary histograms
      `OBX|8|ED|15000^WBC Histogram. Binary^99MRC||^Application^Octet-stream^Base64^${wbcBase64}||||||F`,
      `OBX|9|ED|HISTOGRAM.BINARY^RBC Histogram||${rbcBase64}||||||F`,
      // Comma/space-separated numeric PLT histogram
      'OBX|10|ST|PLT Histogram||0, 8, 35, 92, 140, 118, 72, 34, 12, 4, 1, 0||||||F',
    ].join('\r');

    const parsed = parseHl7V2(hl7);
    assert.strictEqual(parsed.sampleNumber, 9101);
    assert.deepStrictEqual(
      parsed.items.map((i) => i.testCode),
      ['WBC', 'RBC', 'HGB', 'PLT'],
      'Histogram segments and metadata must NEVER pollute scalar parsed items'
    );
    assert.ok(parsed.histograms, 'histograms object must be populated');
    assert.ok(Array.isArray(parsed.histograms?.wbc), 'WBC curve must be extracted from ED Base64');
    assert.strictEqual(
      parsed.histograms!.wbc!.length,
      MAX_CBC_HISTOGRAM_POINTS,
      'Curves > 256 points must be bounded to MAX_CBC_HISTOGRAM_POINTS (256)'
    );
    assert.strictEqual(parsed.histograms?.rbc?.length, 128, 'RBC Base64 curve must preserve 128 points');
    assert.deepStrictEqual(
      parsed.histograms?.plt,
      [0, 8, 35, 92, 140, 118, 72, 34, 12, 4, 1, 0],
      'Comma-separated numeric PLT histogram must parse accurately'
    );
  });

  it('parses space-separated numeric curves and keeps histograms undefined when absent', () => {
    const withSpaces = [
      'MSH|^~\\&|DH33|Dymind|LIS|LAB|20261125120000||ORU^R01|MSG502|P|2.3.1',
      'PID|1||9102||Noor',
      'OBR|1||9102|CBC',
      'OBX|1|NM|WBC^WBC||6.4|10^3/uL||N|||F',
      'OBX|2|ST|WBC Histogram||0 12 48 95 60 22 5 0||||||F',
    ].join('\r');
    const parsedSpace = parseHl7V2Messages(withSpaces)[0];
    assert.deepStrictEqual(parsedSpace.histograms?.wbc, [0, 12, 48, 95, 60, 22, 5, 0]);
    assert.strictEqual(parsedSpace.histograms?.rbc, undefined);

    const noHistHl7 = [
      'MSH|^~\\&|DH33|Dymind|LIS|LAB|20261125120000||ORU^R01|MSG503|P|2.3.1',
      'PID|1||9103||Plain',
      'OBR|1||9103|CBC',
      'OBX|1|NM|WBC^WBC||6.9|10^3/uL||N|||F',
    ].join('\r');
    const parsedPlain = parseHl7V2(noHistHl7);
    assert.strictEqual(parsedPlain.histograms, undefined, 'Messages without histograms must omit histograms');

    // Sanitizer rejects invalid / all-zero / short curves
    assert.strictEqual(sanitizeHistogramCurve([10, 20]), undefined);
    assert.strictEqual(sanitizeHistogramCurve([0, 0, 0, 0, 0]), undefined);
  });
});

describe('2. SQLite Storage, Incoming Inbox 1-Click Apply & Raw Logs API (Isolated DB)', () => {
  it('stores/retrieves SampleHistogram rows (without polluting SystemKV), applies unmatched Inbox rows, protects VERIFIED locks, and lists raw logs + spool count', async () => {
    provisionIsolatedDb();

    const { ensureDbReady } = await import('../../apps/web/src/lib/repos/dbMode');
    const {
      processDeviceIngestSql,
      getSampleCbcHistogramsSql,
      getCbcHistogramKvKey,
      applyIncomingResultSql,
      dismissIncomingResultSql,
      listDeviceRawLogsSql,
    } = await import('../../apps/web/src/lib/repos/deviceRepo');
    const { GET: rawLogsGet } = await import('../../apps/web/src/app/api/devices/raw-logs/route');
    const {
      GET: incomingGet,
      PATCH: incomingPatch,
    } = await import('../../apps/web/src/app/api/devices/incoming-results/route');
    const { POST: applyPost } = await import(
      '../../apps/web/src/app/api/devices/incoming-results/[id]/apply/route'
    );

    const client = await ensureDbReady();
    const apiKey = crypto.randomBytes(24).toString('hex');

    await client.testCatalog.createMany({
      data: [
        { id: 'cat-cbc', code: 'CBC', name: 'Complete Blood Count (CBC)', category: 'Hematology', price: 15000 },
        { id: 'cat-glu', code: 'GLU', name: 'Glucose', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
      ],
    });

    await client.labDevice.create({
      data: {
        id: 'dev-bc30-p3',
        name: 'Mindray BC-30s Workbench',
        brand: 'Mindray',
        model: 'BC-30s',
        category: 'CBC',
        connectionType: 'TCP_CLIENT',
        protocol: 'HL7_V2',
        apiKey,
        isActive: true,
        autoMatchSample: true,
        status: 'ONLINE',
      },
    });

    await client.deviceTestMapping.create({
      data: {
        id: 'map-p3-glu',
        deviceId: 'dev-bc30-p3',
        deviceTestCode: 'GLU',
        deviceTestName: 'Glucose',
        testCatalogId: 'cat-glu',
        unit: 'mg/dL',
        multiplier: 1,
      },
    });

    await client.patient.createMany({
      data: [
        { id: 'pat-p3-1', name: 'Zainab Ali', gender: 'FEMALE', age: 30 },
        { id: 'pat-p3-2', name: 'Mustafa Karim', gender: 'MALE', age: 42 },
      ],
    });

    await client.sample.createMany({
      data: [
        { id: 'smp-p3-matched', sampleNumber: 8801, patientId: 'pat-p3-1', status: 'IN_PROGRESS' },
        { id: 'smp-p3-target', sampleNumber: 8802, patientId: 'pat-p3-2', status: 'RECEIVED' },
        { id: 'smp-p3-verified', sampleNumber: 8803, patientId: 'pat-p3-1', status: 'VERIFIED' },
      ],
    });

    await client.sampleTest.createMany({
      data: [
        { id: 'st-8801-cbc', sampleId: 'smp-p3-matched', testId: 'cat-cbc', status: 'PENDING', priceAtTime: 15000 },
        { id: 'st-8802-cbc', sampleId: 'smp-p3-target', testId: 'cat-cbc', status: 'PENDING', priceAtTime: 15000 },
        { id: 'st-8802-glu', sampleId: 'smp-p3-target', testId: 'cat-glu', status: 'PENDING', priceAtTime: 5000 },
        {
          id: 'st-8803-glu',
          sampleId: 'smp-p3-verified',
          testId: 'cat-glu',
          status: 'VERIFIED',
          resultValue: '92',
          priceAtTime: 5000,
        },
      ],
    });

    // A. Ingest HL7 with histograms into MATCHED sample #8801 -> verify SampleHistogram row (Batch 5B AUD-26)
    const wbcBytes = Buffer.from([0, 10, 45, 110, 80, 40, 95, 150, 90, 30, 5, 0]).toString('base64');
    const rbcBytes = Buffer.from([0, 5, 30, 120, 195, 140, 55, 12, 2, 0]).toString('base64');
    const matchedHl7 = [
      'MSH|^~\\&|BC-30s|Mindray|LIS|LAB|20261125130000||ORU^R01|MSG601|P|2.3.1',
      'PID|1||8801||Zainab Ali',
      'OBR|1||8801|CBC',
      'OBX|1|NM|6690-2^WBC^LN||7.5|10*9/L||N|||F',
      'OBX|2|NM|789-8^RBC^LN||4.60|10*12/L||N|||F',
      'OBX|3|NM|718-7^HGB^LN||13.2|g/dL||N|||F',
      'OBX|4|NM|777-3^PLT^LN||240|10*9/L||N|||F',
      `OBX|5|ED|15000^WBC Histogram. Binary^99MRC||^Application^Octet-stream^Base64^${wbcBytes}||||||F`,
      `OBX|6|ED|15050^RBC Histogram. Binary^99MRC||^Application^Octet-stream^Base64^${rbcBytes}||||||F`,
      'OBX|7|ST|PLT Histogram||0, 18, 85, 130, 90, 40, 12, 2||||||F',
    ].join('\r');

    const matchedRes = await processDeviceIngestSql({
      deviceId: 'dev-bc30-p3',
      protocol: 'HL7_V2',
      rawPayload: matchedHl7,
    });
    assert.strictEqual(matchedRes.success, true);

    const histRow = await client.sampleHistogram.findUnique({
      where: { sampleId: 'smp-p3-matched' },
    });
    assert.ok(histRow, 'SampleHistogram must store histograms for smp-p3-matched');
    assert.strictEqual(histRow!.sampleId, 'smp-p3-matched');

    const kvRow = await client.systemKV.findUnique({
      where: { key: getCbcHistogramKvKey('smp-p3-matched') },
    });
    assert.strictEqual(kvRow, null, 'New histograms must live in SampleHistogram and not bloat SystemKV');

    const fetchedHist = await getSampleCbcHistogramsSql('smp-p3-matched');
    assert.ok(fetchedHist, 'getSampleCbcHistogramsSql must return stored histograms');
    assert.deepStrictEqual(fetchedHist?.wbc, [0, 10, 45, 110, 80, 40, 95, 150, 90, 30, 5, 0]);
    assert.deepStrictEqual(fetchedHist?.rbc, [0, 5, 30, 120, 195, 140, 55, 12, 2, 0]);
    assert.deepStrictEqual(fetchedHist?.plt, [0, 18, 85, 130, 90, 40, 12, 2]);

    // Verify fast-path GET /api/devices/incoming-results?histogramsForSampleId=<id>
    const histApiRes = await incomingGet(
      new Request('http://127.0.0.1:8080/api/devices/incoming-results?histogramsForSampleId=smp-p3-matched')
    );
    assert.strictEqual(histApiRes.status, 200);
    const histApiJson = await histApiRes.json();
    assert.deepStrictEqual(histApiJson.histograms?.plt, [0, 18, 85, 130, 90, 40, 12, 2]);

    // B. Ingest UNMATCHED sample #9998 (with CBC + histograms) -> lands in IncomingResult Inbox!
    const unmatchedHl7 = [
      'MSH|^~\\&|BC-30s|Mindray|LIS|LAB|20261125130500||ORU^R01|MSG602|P|2.3.1',
      'PID|1||9998||Unmatched^Barcode',
      'OBR|1||9998|CBC',
      'OBX|1|NM|6690-2^WBC^LN||11.4|10*9/L||H|||F',
      'OBX|2|NM|789-8^RBC^LN||4.95|10*12/L||N|||F',
      'OBX|3|NM|718-7^HGB^LN||15.1|g/dL||N|||F',
      'OBX|4|NM|777-3^PLT^LN||280|10*9/L||N|||F',
      'OBX|5|ST|WBC Histogram||0, 15, 70, 135, 95, 45, 18, 4||||||F',
    ].join('\r');

    const unmatchedRes = await processDeviceIngestSql({
      deviceId: 'dev-bc30-p3',
      protocol: 'HL7_V2',
      rawPayload: unmatchedHl7,
    });
    assert.strictEqual(unmatchedRes.success, false);
    assert.strictEqual(unmatchedRes.status, 'UNMATCHED_SAMPLE');

    // Verify enriched Inbox GET returns grouped pending packet with parsedItemsPreview & hasHistograms
    const inboxRes = await incomingGet(
      new Request('http://127.0.0.1:8080/api/devices/incoming-results?status=PENDING')
    );
    assert.strictEqual(inboxRes.status, 200);
    const inboxJson = await inboxRes.json();
    assert.ok(inboxJson.pendingCount >= 4, 'Unmatched HL7 items must appear in IncomingResult inbox');
    const targetGroup = inboxJson.groups.find((g: any) => g.sampleNumber === 9998);
    assert.ok(targetGroup, 'Grouped inbox packet for sample #9998 must exist');
    assert.strictEqual(targetGroup.hasHistograms, true);
    assert.strictEqual(targetGroup.items.length, 4);

    // 1-Click Manual Assignment via POST /api/devices/incoming-results/[id]/apply with { sampleNumber: 8802 }
    const applyApiRes = await applyPost(
      new Request(`http://127.0.0.1:8080/api/devices/incoming-results/${targetGroup.id}/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sampleNumber: 8802 }),
      }),
      { params: { id: targetGroup.id } }
    );
    assert.strictEqual(applyApiRes.status, 200);
    const applyApiJson = await applyApiRes.json();
    assert.strictEqual(applyApiJson.success, true);
    assert.strictEqual(applyApiJson.histogramsSaved, true);

    const updatedCbc = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-8802-cbc' } });
    assert.strictEqual(updatedCbc.status, 'COMPLETED');
    assert.ok(String(updatedCbc.resultValue || '').includes('Total WBC: 11.4'), 'CBC summary must be applied');
    assert.ok(String(updatedCbc.resultValue || '').includes('HGB: 15.1'), 'HGB must be applied');

    const hist8802 = await getSampleCbcHistogramsSql('smp-p3-target');
    assert.deepStrictEqual(
      hist8802?.wbc,
      [0, 15, 70, 135, 95, 45, 18, 4],
      'Applying unmatched CBC result must also persist its histograms to SampleHistogram'
    );

    // C. Verify VERIFIED sample overwrite lock & explicit technician forceOverwrite
    const pendingGlu = await client.incomingResult.create({
      data: {
        deviceId: 'dev-bc30-p3',
        deviceName: 'Mindray BC-30s Workbench',
        protocol: 'HL7_V2',
        sampleNumber: 9999,
        testCode: 'GLU',
        testName: 'Glucose',
        resultValue: '210',
        unit: 'mg/dL',
        isAbnormal: true,
        status: 'PENDING',
      },
    });

    const lockedAttempt = await applyIncomingResultSql(pendingGlu.id, 'smp-p3-verified');
    assert.strictEqual(lockedAttempt.success, false, 'VERIFIED sample must refuse silent overwrite');
    assert.strictEqual(lockedAttempt.locked, true, 'Must signal locked: true');
    assert.ok(lockedAttempt.warning, 'Must provide clear Arabic warning');

    const still92 = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-8803-glu' } });
    assert.strictEqual(still92.resultValue, '92', 'Locked VERIFIED result must remain untouched');

    // Explicit technician forceOverwrite succeeds with warning and preserves VERIFIED status
    const forcedAttempt = await applyPost(
      new Request(`http://127.0.0.1:8080/api/devices/incoming-results/${pendingGlu.id}/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sampleId: 'smp-p3-verified', forceOverwrite: true }),
      }),
      { params: { id: pendingGlu.id } }
    );
    assert.strictEqual(forcedAttempt.status, 200);
    const forcedJson = await forcedAttempt.json();
    assert.strictEqual(forcedJson.success, true);
    assert.ok(forcedJson.warning, 'Forced overwrite must return explicit warning');

    const updated8803 = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-8803-glu' } });
    assert.strictEqual(updated8803.resultValue, '210');
    const smp8803 = await client.sample.findUniqueOrThrow({ where: { id: 'smp-p3-verified' } });
    assert.strictEqual(smp8803.status, 'VERIFIED', 'Verified sample status must NOT be downgraded');

    // D. Verify dismissIncomingResultSql & PATCH /api/devices/incoming-results
    const toDismiss1 = await client.incomingResult.create({
      data: {
        deviceId: 'dev-bc30-p3',
        deviceName: 'Mindray BC-30s Workbench',
        protocol: 'ASTM_1394',
        testCode: 'GLU',
        resultValue: '101',
        status: 'PENDING',
      },
    });
    const toDismiss2 = await client.incomingResult.create({
      data: {
        deviceId: 'dev-bc30-p3',
        deviceName: 'Mindray BC-30s Workbench',
        protocol: 'ASTM_1394',
        testCode: 'GLU',
        resultValue: '102',
        status: 'PENDING',
      },
    });

    const dis1 = await dismissIncomingResultSql(toDismiss1.id);
    assert.strictEqual(dis1.success, true);
    const dis1Row = await client.incomingResult.findUniqueOrThrow({ where: { id: toDismiss1.id } });
    assert.strictEqual(dis1Row.status, 'IGNORED');

    const patchRes = await incomingPatch(
      new Request('http://127.0.0.1:8080/api/devices/incoming-results', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: toDismiss2.id, action: 'DISMISS' }),
      })
    );
    assert.strictEqual(patchRes.status, 200);
    const dis2Row = await client.incomingResult.findUniqueOrThrow({ where: { id: toDismiss2.id } });
    assert.strictEqual(dis2Row.status, 'IGNORED');

    // E. Verify listDeviceRawLogsSql filtering + GET /api/devices/raw-logs + local spool count
    await client.deviceRawLog.create({
      data: {
        deviceId: 'dev-bc30-p3',
        direction: 'INBOUND',
        protocol: 'HL7_V2',
        message: 'Simulated parser error',
        rawPayload: 'CORRUPT_FRAME',
        status: 'ERROR',
        error: 'Malformed MLLP frame',
      },
    });

    const processedLogs = await listDeviceRawLogsSql({ status: 'PROCESSED', deviceId: 'dev-bc30-p3' });
    assert.ok(processedLogs.length >= 1, 'PROCESSED filter must include APPLIED raw logs');
    assert.strictEqual(processedLogs[0].deviceName, 'Mindray BC-30s Workbench');

    const unmatchedLogs = await listDeviceRawLogsSql({ status: 'UNMATCHED_SAMPLE' });
    assert.ok(unmatchedLogs.length >= 1, 'UNMATCHED_SAMPLE filter must return unmatched raw logs');

    const errorLogs = await listDeviceRawLogsSql({ status: 'ERROR' });
    assert.strictEqual(errorLogs.length, 1);
    assert.strictEqual(errorLogs[0].error, 'Malformed MLLP frame');

    // Create mock device_bridge_spool.ndjson in isolated LABRYO_DATA_DIR
    const spoolPath = path.join(tmpDataDir, 'device_bridge_spool.ndjson');
    fs.writeFileSync(
      spoolPath,
      [
        JSON.stringify({ deviceId: 'dev-bc30-p3', rawPayload: 'MSG1' }),
        JSON.stringify({ deviceId: 'dev-bc30-p3', rawPayload: 'MSG2' }),
        JSON.stringify({ deviceId: 'dev-bc30-p3', rawPayload: 'MSG3' }),
      ].join('\n') + '\n',
      'utf8'
    );

    const rawLogsApiRes = await rawLogsGet(
      new Request('http://127.0.0.1:8080/api/devices/raw-logs?status=ALL&limit=20')
    );
    assert.strictEqual(rawLogsApiRes.status, 200);
    const rawLogsJson = await rawLogsApiRes.json();
    assert.strictEqual(rawLogsJson.spoolCount, 3, 'Must report exact local bridge spool queue count');
    assert.strictEqual(rawLogsJson.spoolFileExists, true);
    assert.ok(rawLogsJson.logs.length >= 3);
    assert.ok(rawLogsJson.counts.processed >= 1);
    assert.ok(rawLogsJson.counts.unmatched >= 1);
    assert.strictEqual(rawLogsJson.counts.error, 1);
  });
});

describe('3. CBC Histogram SVG Renderer & Print Template Integration (XSS-Safe)', () => {
  it('renders smooth inline SVG curves, escapes XSS payloads, and returns empty string when absent', () => {
    assert.strictEqual(renderCbcHistogramsSvg(null), '');
    assert.strictEqual(renderCbcHistogramsSvg({}), '');
    assert.strictEqual(renderCbcHistogramsSvg({ wbc: [0, 0, 0, 0] }), '');

    const xssTitle = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    const svgHtml = renderCbcHistogramsSvg(
      {
        wbc: [0, 12, 48, 95, 62, 110, 80, 25, 4, 0],
        rbc: [0, 5, 35, 115, 160, 120, 45, 10, 0],
        plt: [0, 22, 95, 130, 82, 35, 12, 2, 0],
      },
      { title: xssTitle }
    );

    assert.ok(svgHtml.includes('data-cbc-histograms="true"'));
    assert.ok(svgHtml.includes('<svg'), 'Must output valid inline SVG elements');
    assert.ok(svgHtml.includes('WBC Histogram'));
    assert.ok(svgHtml.includes('RBC Histogram'));
    assert.ok(svgHtml.includes('PLT Histogram'));
    assert.ok(svgHtml.includes('Q '), 'Must use smooth quadratic Bezier path curves');
    assert.ok(!svgHtml.includes('<script>'), 'Raw <script> tag must NEVER appear in SVG output');
    assert.ok(!svgHtml.includes('<img '), 'Raw <img> tag must NEVER appear in SVG output');
    assert.ok(svgHtml.includes('&lt;script&gt;'), 'Title must be strictly HTML-escaped');
  });

  it('includes compact printed histogram strip in CbcPrintTemplates ONLY when histograms are attached', () => {
    const sampleRawCbc = [
      '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
      'DEVICE: MINDRAY_3PART',
      'ERYTHROID: RBC: 4.80 10^6/uL | HGB: 14.5 g/dL | HCT: 43.2 % | MCV: 90.0 fL | MCH: 30.2 pg | MCHC: 33.5 g/dL | RDW: 12.6 %',
      'PLATELETS: PLT: 250 10^3/uL | MPV: 9.4 fL | PDW: 13.0 % | PCT: 0.24 %',
      'LEUKOCYTES: Total WBC: 7.4 10^3/uL',
      'DIFFERENTIAL: Neut: 60.0% | Lymph: 32.0% | Mono: 5.0% | Eos: 2.5% | Baso: 0.5% (Sum: 100%)',
    ].join('\n');
    const parsed = parseCbcData(sampleRawCbc);
    const patient = { name: 'Print Test', ageYears: 32, gender: 'MALE' };

    const baseCtx = {
      layout: 'COMPACT_GRID',
      cbc: { resultValue: sampleRawCbc },
      parsed,
      priorCbcParsed: null,
      priorCbcDate: '',
      isFemale: false,
      specialFormFontSize: 12,
      customCellPadding: '4px 8px',
      textColor: '#0f172a',
      headerBgColor: '#0284c7',
      borderColor: '#cbd5e1',
      settings: { cbcRangeMode: 'DEMOGRAPHIC' },
      generateHistogramSvg: () => '<svg></svg>',
      sample: { sampleNumber: 301, patient },
      patient,
    };

    const withoutHist = renderCbcTemplate(baseCtx);
    assert.ok(
      !withoutHist.includes('data-cbc-histograms="true"'),
      'Must NOT inject histogram strip when histograms are absent'
    );

    const withHist = renderCbcTemplate({
      ...baseCtx,
      histograms: {
        wbc: [0, 15, 65, 110, 75, 40, 12, 0],
        rbc: [0, 8, 45, 130, 95, 30, 4, 0],
        plt: [0, 30, 110, 85, 35, 10, 2, 0],
      },
    });
    assert.ok(
      withHist.includes('data-cbc-histograms="true"'),
      'Must include compact printed histogram SVG strip when histograms are attached'
    );
    assert.ok(withHist.includes('WBC Histogram') && withHist.includes('RBC Histogram') && withHist.includes('PLT Histogram'));
  });
});
