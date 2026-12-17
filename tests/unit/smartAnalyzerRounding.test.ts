import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { formatSmartAnalyzerResultValue } from '../../apps/web/src/lib/deviceEngine';

const require = createRequire(import.meta.url);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-smart-rounding-'));
const tmpDataDir = path.join(tmpRoot, 'data');
const tmpDbPath = path.join(tmpRoot, 'test_smart_rounding.db');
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

describe('1. Smart Protected Analyzer Rounding (formatSmartAnalyzerResultValue)', () => {
  it('rounds >2-decimal chemistry values to at most 2 decimals and strips redundant zeros', () => {
    assert.strictEqual(formatSmartAnalyzerResultValue('112.0000'), '112');
    assert.strictEqual(formatSmartAnalyzerResultValue('0095.0000'), '95');
    assert.strictEqual(formatSmartAnalyzerResultValue('112.4000'), '112.4');
    assert.strictEqual(formatSmartAnalyzerResultValue('34.6789'), '34.68');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.8421'), '0.84');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.1560'), '0.16');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.1000'), '0.1');
    assert.strictEqual(formatSmartAnalyzerResultValue('99.9999'), '100');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0000'), '0');
    assert.strictEqual(formatSmartAnalyzerResultValue('-0.0000'), '0');
    assert.strictEqual(formatSmartAnalyzerResultValue('-2.4567'), '-2.46');
    // IEEE-754 half-away-from-zero accuracy checks
    assert.strictEqual(formatSmartAnalyzerResultValue('1.005'), '1.01');
    assert.strictEqual(formatSmartAnalyzerResultValue('35.855'), '35.86');
    assert.strictEqual(formatSmartAnalyzerResultValue('.8421'), '0.84');
  });

  it('protects small clinical values (< 0.1) via significant digits so they never collapse to 0', () => {
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0048'), '0.0048');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0050'), '0.005');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0032'), '0.0032');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0184'), '0.018');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0456'), '0.046');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.0999'), '0.1');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.00999'), '0.01');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.000456'), '0.00046');
    assert.strictEqual(formatSmartAnalyzerResultValue('-0.0048'), '-0.0048');
  });

  it('preserves values already having <= 2 decimals when multiplier === 1 (CBC & CLIA compatibility)', () => {
    assert.strictEqual(formatSmartAnalyzerResultValue('112'), '112');
    assert.strictEqual(formatSmartAnalyzerResultValue('65.0'), '65.0');
    assert.strictEqual(formatSmartAnalyzerResultValue('3.10'), '3.10');
    assert.strictEqual(formatSmartAnalyzerResultValue('8.0'), '8.0');
    assert.strictEqual(formatSmartAnalyzerResultValue('4.90'), '4.90');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.08'), '0.08');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.00'), '0.00');
  });

  it('preserves comparison operators and qualitative/non-numeric strings intact', () => {
    assert.strictEqual(formatSmartAnalyzerResultValue('<0.005'), '<0.005');
    assert.strictEqual(formatSmartAnalyzerResultValue('<0.0050'), '<0.005');
    assert.strictEqual(formatSmartAnalyzerResultValue('>1000.0000'), '>1000');
    assert.strictEqual(formatSmartAnalyzerResultValue('>= 120.4567'), '>= 120.46');
    assert.strictEqual(formatSmartAnalyzerResultValue('<= 0.0184'), '<= 0.018');
    assert.strictEqual(formatSmartAnalyzerResultValue('Negative'), 'Negative');
    assert.strictEqual(formatSmartAnalyzerResultValue('Non-Reactive (0.12)'), 'Non-Reactive (0.12)');
    assert.strictEqual(formatSmartAnalyzerResultValue('1:160'), '1:160');
    assert.strictEqual(formatSmartAnalyzerResultValue(''), '');
  });

  it('applies unit conversion multipliers safely for both large and small values and is idempotent', () => {
    assert.strictEqual(formatSmartAnalyzerResultValue('5.5', { multiplier: 18.0182 }), '99.1');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.004', { multiplier: 1.5 }), '0.006');
    assert.strictEqual(formatSmartAnalyzerResultValue('0.1', { multiplier: 3 }), '0.3');
    assert.strictEqual(formatSmartAnalyzerResultValue('10', { multiplier: 2 }), '20');

    const samples = [
      '112.0000',
      '34.6789',
      '0.8421',
      '0.1560',
      '0.0048',
      '0.0184',
      '0.0050',
      '65.0',
      '3.10',
      '<0.0050',
      '>1000.0000',
      'Negative',
    ];
    for (const s of samples) {
      const once = formatSmartAnalyzerResultValue(s);
      const twice = formatSmartAnalyzerResultValue(once);
      assert.strictEqual(twice, once, `Formatter must be idempotent for "${s}" -> "${once}" -> "${twice}"`);
    }
  });
});

describe('2. SQLite Device Ingest & Inbox Apply Integration (Chemistry 4-Decimal & Small Values)', () => {
  it('stores smart-rounded values in SampleTest & IncomingResult while preserving 4-decimal rawPayload in DeviceRawLog', async () => {
    provisionIsolatedDb();

    const { ensureDbReady } = await import('../../apps/web/src/lib/repos/dbMode');
    const { processDeviceIngestSql, applyIncomingResultSql } = await import(
      '../../apps/web/src/lib/repos/deviceRepo'
    );

    const client = await ensureDbReady();
    const apiKey = crypto.randomBytes(24).toString('hex');

    await client.testCatalog.createMany({
      data: [
        { id: 'cat-sr-glu', code: 'GLU', name: 'Glucose', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
        { id: 'cat-sr-urea', code: 'UREA', name: 'Urea', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
        { id: 'cat-sr-crea', code: 'CREA', name: 'Creatinine', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
        { id: 'cat-sr-dbil', code: 'DBIL', name: 'Direct Bilirubin', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
        { id: 'cat-sr-tsh', code: 'TSH', name: 'TSH', category: 'Hormones', price: 10000, unit: 'uIU/mL' },
        { id: 'cat-sr-trop', code: 'TROP', name: 'Troponin I', category: 'Cardiac', price: 15000, unit: 'ng/mL' },
        { id: 'cat-sr-psa', code: 'PSA', name: 'Total PSA', category: 'Tumor', price: 15000, unit: 'ng/mL' },
        { id: 'cat-sr-ferr', code: 'FERR', name: 'Ferritin', category: 'Hormones', price: 10000, unit: 'ng/mL' },
      ],
    });

    await client.labDevice.create({
      data: {
        id: 'dev-chem-4dec',
        name: 'Mindray BS-240 Chemistry',
        brand: 'Mindray',
        model: 'BS-240',
        category: 'CHEMISTRY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        apiKey,
        isActive: true,
        autoMatchSample: true,
        status: 'ONLINE',
      },
    });

    await client.patient.create({
      data: { id: 'pat-sr-1', name: 'علي كريم', gender: 'MALE', age: 40 },
    });

    await client.sample.createMany({
      data: [
        { id: 'smp-sr-6001', sampleNumber: 6001, patientId: 'pat-sr-1', status: 'RECEIVED' },
        { id: 'smp-sr-6002', sampleNumber: 6002, patientId: 'pat-sr-1', status: 'RECEIVED' },
      ],
    });

    const codes = ['GLU', 'UREA', 'CREA', 'DBIL', 'TSH', 'TROP', 'PSA', 'FERR'];
    const idByCode: Record<string, string> = {
      GLU: 'cat-sr-glu',
      UREA: 'cat-sr-urea',
      CREA: 'cat-sr-crea',
      DBIL: 'cat-sr-dbil',
      TSH: 'cat-sr-tsh',
      TROP: 'cat-sr-trop',
      PSA: 'cat-sr-psa',
      FERR: 'cat-sr-ferr',
    };
    for (const c of codes) {
      await client.sampleTest.create({
        data: {
          id: `st-6001-${c}`,
          sampleId: 'smp-sr-6001',
          testId: idByCode[c],
          status: 'PENDING',
          priceAtTime: 5000,
        },
      });
    }
    await client.sampleTest.createMany({
      data: [
        { id: 'st-6002-GLU', sampleId: 'smp-sr-6002', testId: 'cat-sr-glu', status: 'PENDING', priceAtTime: 5000 },
        { id: 'st-6002-PSA', sampleId: 'smp-sr-6002', testId: 'cat-sr-psa', status: 'PENDING', priceAtTime: 15000 },
      ],
    });

    // 1. Matched HL7 transmission with 4-decimal chemistry + small values + <=2-decimal values
    const hl7 = [
      'MSH|^~\\&|BS240|Mindray|LIS|LAB|20261216150000||ORU^R01|CHEM401|P|2.3.1||||||UNICODE',
      'PID|1||6001||Ali^Karim',
      'OBR|1||6001|CHEM',
      'OBX|1|NM|GLU^Glucose||112.0000|mg/dL|70-110|H|||F',
      'OBX|2|NM|UREA^Urea||34.6789|mg/dL|15-45|N|||F',
      'OBX|3|NM|CREA^Creatinine||0.8421|mg/dL|0.6-1.2|N|||F',
      'OBX|4|NM|DBIL^Direct Bilirubin||0.1560|mg/dL|0-0.3|N|||F',
      'OBX|5|NM|TSH^TSH||0.0048|uIU/mL|0.27-4.2|L|||F',
      'OBX|6|NM|TROP^Troponin I||0.0184|ng/mL|<0.04|N|||F',
      'OBX|7|ST|PSA^PSA||<0.0050|ng/mL|<4.0|N|||F',
      'OBX|8|NM|FERR^Ferritin||65.0|ng/mL|15-150|N|||F',
    ].join('\r');

    const res = await processDeviceIngestSql({
      deviceId: 'dev-chem-4dec',
      protocol: 'HL7_V2',
      rawPayload: hl7,
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.appliedItems, 8);

    const rows = await client.sampleTest.findMany({
      where: { sampleId: 'smp-sr-6001' },
      include: { test: true },
    });
    const byCode = new Map(rows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(byCode.get('GLU'), '112');
    assert.strictEqual(byCode.get('UREA'), '34.68');
    assert.strictEqual(byCode.get('CREA'), '0.84');
    assert.strictEqual(byCode.get('DBIL'), '0.16');
    assert.strictEqual(byCode.get('TSH'), '0.0048');
    assert.strictEqual(byCode.get('TROP'), '0.018');
    assert.strictEqual(byCode.get('PSA'), '<0.005');
    assert.strictEqual(byCode.get('FERR'), '65.0');

    // DeviceRawLog must preserve the untouched 4-decimal raw payload for forensic/clinical audit
    const rawLog = await client.deviceRawLog.findFirst({
      where: { deviceId: 'dev-chem-4dec' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(rawLog?.rawPayload?.includes('112.0000'), 'Raw log must keep original 112.0000');
    assert.ok(rawLog?.rawPayload?.includes('34.6789'), 'Raw log must keep original 34.6789');
    assert.ok(rawLog?.rawPayload?.includes('0.0048'), 'Raw log must keep original 0.0048');

    // 2. Pre-existing legacy pending IncomingResult rows with 4 decimals are also formatted on Inbox apply
    const legacyFrame = 'LEGACY_FRAME_6002';
    const incGlu = await client.incomingResult.create({
      data: {
        deviceId: 'dev-chem-4dec',
        deviceName: 'Mindray BS-240 Chemistry',
        protocol: 'HL7_V2',
        sampleNumber: 9999,
        testCode: 'GLU',
        testName: 'Glucose',
        resultValue: '140.0000',
        rawFrame: legacyFrame,
        status: 'PENDING',
      },
    });
    await client.incomingResult.create({
      data: {
        deviceId: 'dev-chem-4dec',
        deviceName: 'Mindray BS-240 Chemistry',
        protocol: 'HL7_V2',
        sampleNumber: 9999,
        testCode: 'PSA',
        testName: 'PSA',
        resultValue: '0.0032',
        rawFrame: legacyFrame,
        status: 'PENDING',
      },
    });

    const applyRes = await applyIncomingResultSql(incGlu.id, 'smp-sr-6002');
    assert.strictEqual(applyRes.success, true);
    assert.strictEqual(applyRes.appliedItems, 2);

    const rows6002 = await client.sampleTest.findMany({
      where: { sampleId: 'smp-sr-6002' },
      include: { test: true },
    });
    const map6002 = new Map(rows6002.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(map6002.get('GLU'), '140');
    assert.strictEqual(map6002.get('PSA'), '0.0032');
  });
});
