import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { DEVICE_PRESETS } from '../../apps/web/src/lib/devicePresets';
import { parseHl7V2 } from '../../apps/web/src/lib/deviceEngine';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';
import { parseCbcData } from '../../apps/web/src/app/api/samples/[id]/print/cbc/CbcPrintTemplates';

const require = createRequire(import.meta.url);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-acculab-4devices-'));
const tmpDataDir = path.join(tmpRoot, 'data');
const tmpDbPath = path.join(tmpRoot, 'test_acculab.db');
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

describe('1. Acculab 4-Device Presets & Catalog Integrity', () => {
  const expectedIds = ['acculab_120t', 'acculab_300t', 'acculab_clia120', 'acculab_aha5700'];

  it('registers all 4 Acculab presets on TCP_IP port 5000 with HL7_V2 and verified catalog codes', () => {
    const catalogCodeSet = new Set(
      INITIAL_TESTS_CATALOG.map((t: any) => String(t.code || '').trim().toUpperCase()).filter(Boolean)
    );
    const seenIps = new Set<string>();

    for (const id of expectedIds) {
      const preset = DEVICE_PRESETS.find((p) => p.id === id);
      assert.ok(preset, `Preset ${id} must exist in DEVICE_PRESETS`);
      assert.strictEqual(preset.brand, 'Acculab');
      assert.strictEqual(preset.connectionType, 'TCP_IP');
      assert.strictEqual(preset.protocol, 'HL7_V2');
      assert.strictEqual(preset.defaultPort, 5000, `Preset ${id} must default to port 5000 (not 5100)`);
      assert.ok(preset.defaultIpAddress, `Preset ${id} must have a default static IP`);
      assert.ok(!seenIps.has(preset.defaultIpAddress!), `Duplicate default IP ${preset.defaultIpAddress}`);
      seenIps.add(preset.defaultIpAddress!);
      assert.ok(preset.setupSteps && preset.setupSteps.length >= 3, `Preset ${id} must include Arabic setup steps`);
      assert.ok(preset.defaultMappings.length >= 25, `Preset ${id} must include full test catalog mappings`);

      const missingCodes: string[] = [];
      for (const m of preset.defaultMappings) {
        const target = String(m.testCatalogCode || '').trim().toUpperCase();
        if (!catalogCodeSet.has(target)) {
          missingCodes.push(`${m.deviceTestCode}->${target}`);
        }
      }
      assert.deepStrictEqual(
        missingCodes,
        [],
        `Every preset mapping target in ${id} must exist in INITIAL_TESTS_CATALOG`
      );
    }

    // Verify cross-domain separation on TP and PCT
    const chem120 = DEVICE_PRESETS.find((p) => p.id === 'acculab_120t')!;
    const clia120 = DEVICE_PRESETS.find((p) => p.id === 'acculab_clia120')!;
    const aha5700 = DEVICE_PRESETS.find((p) => p.id === 'acculab_aha5700')!;

    assert.strictEqual(chem120.defaultMappings.find((m) => m.deviceTestCode === 'TP')?.testCatalogCode, 'TP');
    assert.strictEqual(clia120.defaultMappings.find((m) => m.deviceTestCode === 'TP')?.testCatalogCode, 'SYPH-EIA');
    assert.strictEqual(clia120.defaultMappings.find((m) => m.deviceTestCode === 'PCT')?.testCatalogCode, 'PCT');
    assert.strictEqual(aha5700.defaultMappings.find((m) => m.deviceTestCode === 'PCT')?.testCatalogCode, 'CBC');
  });
});

describe('2. End-to-End SQLite Ingest: Alias Matching, Cross-Domain Isolation & 5-Part CBC', () => {
  it('binds all 4 Acculab devices, resolves clinical synonyms, isolates TP/PCT, and formats 5-Part CBC', async () => {
    provisionIsolatedDb();

    const { prisma } = await import('../../apps/web/src/lib/prisma');
    const {
      createDeviceSql,
      processDeviceIngestSql,
      getClinicalAliasCandidates,
      buildCbcSummaryFromAnalyzerItems,
    } = await import('../../apps/web/src/lib/repos/deviceRepo');

    // Verify FBS/RBS never cross-match each other while generic GLU covers both
    assert.ok(getClinicalAliasCandidates('FBS', 'CHEMISTRY').includes('GLU-F'));
    assert.ok(!getClinicalAliasCandidates('FBS', 'CHEMISTRY').includes('RBS'));
    assert.ok(getClinicalAliasCandidates('GLU', 'CHEMISTRY').includes('GLU-F'));
    assert.ok(getClinicalAliasCandidates('GLU', 'CHEMISTRY').includes('RBS'));
    assert.ok(getClinicalAliasCandidates('TP', 'IMMUNOLOGY').includes('SYPH-EIA'));
    assert.ok(!getClinicalAliasCandidates('TP', 'CHEMISTRY').includes('SYPH-EIA'));

    // Seed relevant TestCatalog rows directly from INITIAL_TESTS_CATALOG
    const neededCodes = new Set([
      'CBC', 'HB', 'HGB', 'PLT',
      'FBS', 'GLU-F', 'RBS', 'GLU-R', 'UREA', 'CREAT', 'UA', 'URIC',
      'ALT', 'GPT', 'AST', 'GOT', 'ALP', 'GGT', 'TBIL', 'TSB', 'DIR-BIL', 'INDIR-BIL',
      'TP', 'ALB', 'CHOL', 'TG', 'HDL', 'LDL', 'CA', 'PHOS', 'MG', 'IRON', 'TIBC', 'CRP-Q', 'ASOT',
      'TSH', 'FT4', 'FT3', 'TT4', 'TT3', 'ANTI-TPO', 'TPO', 'TGL', 'LH', 'FSH', 'PRL', 'E2', 'PROG', 'PRG',
      'TESTO', 'AMH', 'BHCG', 'VITD', 'VITB12', 'FOLATE', 'FER', 'FERR', 'INSULIN', 'CPEPTIDE', 'CALCITONIN', 'CT',
      'PSA', 'PSA-TOT', 'FPSA', 'CEA', 'AFP', 'CA125', 'CA15-3', 'CA19-9',
      'TROP-I', 'NT-PROBNP', 'DDIMER', 'PCT', 'HBSAG', 'HBSAB', 'HCVAB', 'HIV', 'SYPH-EIA',
      'TOXO-G', 'TOXO-M', 'RUB-G', 'CMV-G', 'IGE',
    ]);

    const seenCatCodes = new Set<string>();
    const catalogIdByCode = new Map<string, string>();
    for (const entry of INITIAL_TESTS_CATALOG as any[]) {
      const code = String(entry.code || '').trim().toUpperCase();
      if (!neededCodes.has(code) || seenCatCodes.has(code)) continue;
      seenCatCodes.add(code);
      await prisma.testCatalog.create({
        data: {
          id: entry.id,
          code: entry.code,
          name: entry.name,
          arabicName: entry.arabicName || entry.name,
          category: entry.category || 'General',
          price: Number(entry.price || 5000),
          unit: entry.unit || '',
          active: true,
        },
      });
      catalogIdByCode.set(code, entry.id);
    }

    // Create the 4 Acculab devices via createDeviceSql
    const dev120t = await createDeviceSql({ presetId: 'acculab_120t', ipAddress: '192.168.50.51' });
    const dev300t = await createDeviceSql({ presetId: 'acculab_300t', ipAddress: '192.168.50.52' });
    const devClia = await createDeviceSql({ presetId: 'acculab_clia120', ipAddress: '192.168.50.53' });
    const devAha = await createDeviceSql({ presetId: 'acculab_aha5700', ipAddress: '192.168.50.54' });

    assert.strictEqual(dev120t.port, 5000);
    assert.strictEqual(dev300t.port, 5000);
    assert.strictEqual(devClia.port, 5000);
    assert.strictEqual(devAha.port, 5000);
    assert.ok(dev120t.mappings.length >= 25, 'Acculab 120T must persist chemistry mappings');
    assert.ok(devClia.mappings.length >= 30, 'Acculab CLIA 120 must persist immunology mappings');
    assert.ok(devAha.mappings.length >= 25, 'Acculab AHA5700 must persist 5-part CBC mappings');

    // Verify non-CBC presets NEVER fall back to CBC for missing catalog items
    const cbcCatalogId = catalogIdByCode.get('CBC')!;
    assert.ok(
      !dev120t.mappings.some((m: any) => m.testCatalogId === cbcCatalogId),
      'Chemistry device mappings must NEVER fall back to CBC'
    );
    assert.ok(
      !devClia.mappings.some((m: any) => m.testCatalogId === cbcCatalogId),
      'CLIA device mappings must NEVER fall back to CBC'
    );

    // Create test patient
    const patient = await prisma.patient.create({
      data: { id: 'pat-acculab-1', name: 'مريض اختبار أجهزة أكيولاب', age: 35, gender: 'MALE' },
    });

    // -----------------------------------------------------------------------
    // A) Sample #7001 — Biochemistry Acculab 120T (HL7) & 300T (ASTM)
    //    Deliberately request synonym codes (GLU-F instead of FBS, ALT instead of GPT,
    //    AST instead of GOT, TBIL instead of TSB, UA instead of URIC) + TP
    // -----------------------------------------------------------------------
    const sampleChem = await prisma.sample.create({
      data: {
        id: 'smp-7001',
        sampleNumber: 7001,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 50000,
        paidAmount: 50000,
        remainingAmount: 0,
      },
    });
    const chemCodes = ['GLU-F', 'ALT', 'AST', 'TBIL', 'DIR-BIL', 'CREAT', 'UA', 'TG', 'TP'];
    for (const c of chemCodes) {
      await prisma.sampleTest.create({
        data: {
          id: `st-7001-${c}`,
          sampleId: sampleChem.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 5000,
        },
      });
    }

    const hl7Chem120 = [
      'MSH|^~\\&|120T|Acculab|LIS|LAB|20261216120000||ORU^R01|CHEM01|P|2.3.1||||||UNICODE',
      'PID|1||7001||Patient^One||19910101|M',
      'OBR|1||7001|CHEM||20261216120000',
      'OBX|1|NM|GLU^Glucose||108|mg/dL|70-100|H|||F',
      'OBX|2|NM|ALT^ALT||42|U/L|0-41|H|||F',
      'OBX|3|NM|AST^AST||31|U/L|0-40|N|||F',
      'OBX|4|NM|T-BIL^Total Bilirubin||0.9|mg/dL|0.2-1.2|N|||F',
      'OBX|5|NM|D-BIL^Direct Bilirubin||0.2|mg/dL|0.0-0.3|N|||F',
      'OBX|6|NM|TP^Total Protein||7.1|g/dL|6.4-8.3|N|||F',
    ].join('\r');

    const res120 = await processDeviceIngestSql({
      apiKey: dev120t.apiKey,
      deviceId: dev120t.id,
      protocol: 'HL7_V2',
      rawPayload: hl7Chem120,
    });
    assert.strictEqual(res120.success, true);
    assert.strictEqual(res120.appliedItems, 6);

    const astmChem300 = [
      'H|\\^&|||Acculab-300T|||||||P|1|20261216120500',
      'P|1||7001||Patient^One',
      'O|1|7001||^^^CHEM',
      'R|1|^^^CREA|1.12|mg/dL||N||F',
      'R|2|^^^UA|6.4|mg/dL||N||F',
      'R|3|^^^TRIG|168|mg/dL||H||F',
      'L|1|N',
    ].join('\r\n');

    const res300 = await processDeviceIngestSql({
      apiKey: dev300t.apiKey,
      deviceId: dev300t.id,
      protocol: 'ASTM_1394',
      rawPayload: astmChem300,
    });
    assert.strictEqual(res300.success, true);
    assert.strictEqual(res300.appliedItems, 3);

    const chemRows = await prisma.sampleTest.findMany({
      where: { sampleId: sampleChem.id },
      include: { test: true },
    });
    const chemMap = new Map(chemRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(chemMap.get('GLU-F'), '108', 'GLU must auto-resolve into sample synonym GLU-F');
    assert.strictEqual(chemMap.get('ALT'), '42', 'ALT mapped to GPT must auto-resolve into sample synonym ALT');
    assert.strictEqual(chemMap.get('AST'), '31', 'AST mapped to GOT must auto-resolve into sample synonym AST');
    assert.strictEqual(chemMap.get('TBIL'), '0.9', 'T-BIL mapped to TSB must auto-resolve into sample synonym TBIL');
    assert.strictEqual(chemMap.get('DIR-BIL'), '0.2');
    assert.strictEqual(chemMap.get('CREAT'), '1.12');
    assert.strictEqual(chemMap.get('UA'), '6.4', 'UA mapped to URIC must auto-resolve into sample synonym UA');
    assert.strictEqual(chemMap.get('TG'), '168');
    assert.strictEqual(chemMap.get('TP'), '7.1');

    // -----------------------------------------------------------------------
    // B) Sample #7002 — Acculab CLIA 120 (Hormones, Tumor, Cardiac & Infectious)
    //    Includes BOTH TP (Total Protein) and SYPH-EIA to verify CLIA TP ONLY updates SYPH-EIA
    //    and uses synonyms FERR (instead of FER) & PSA (instead of PSA-TOT)
    // -----------------------------------------------------------------------
    const sampleClia = await prisma.sample.create({
      data: {
        id: 'smp-7002',
        sampleNumber: 7002,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 90000,
        paidAmount: 90000,
        remainingAmount: 0,
      },
    });
    const cliaCodes = ['TSH', 'FT4', 'VITD', 'FERR', 'PSA', 'PCT', 'SYPH-EIA', 'TP', 'TOXO-G', 'AMH'];
    for (const c of cliaCodes) {
      await prisma.sampleTest.create({
        data: {
          id: `st-7002-${c}`,
          sampleId: sampleClia.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 10000,
        },
      });
    }

    const hl7Clia = [
      'MSH|^~\\&|CLIA120|Acculab|LIS|LAB|20261216121000||ORU^R01|CLIA01|P|2.3.1||||||UNICODE',
      'PID|1||7002||Patient^Two||19910101|F',
      'OBR|1||7002|CLIA||20261216121000',
      'OBX|1|NM|TSH^TSH||2.45|uIU/mL|0.27-4.20|N|||F',
      'OBX|2|NM|FT4^Free T4||1.32|ng/dL|0.93-1.70|N|||F',
      'OBX|3|NM|VIT-D^Vitamin D||28.4|ng/mL|30-100|L|||F',
      'OBX|4|NM|FERR^Ferritin||65.0|ng/mL|15-150|N|||F',
      'OBX|5|NM|TPSA^Total PSA||1.15|ng/mL|0-4.0|N|||F',
      'OBX|6|NM|PCT^Procalcitonin||0.08|ng/mL|<0.5|N|||F',
      'OBX|7|ST|TP^Syphilis||Non-Reactive (0.12)|S/CO|<1.0|N|||F',
      'OBX|8|NM|TOXO-IGG^Toxo IgG||0.4|IU/mL|<1.0|N|||F',
      'OBX|9|NM|AMH^AMH||3.10|ng/mL|1.0-6.8|N|||F',
    ].join('\r');

    const resClia = await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload: hl7Clia,
    });
    assert.strictEqual(resClia.success, true);
    assert.strictEqual(resClia.appliedItems, 9);

    const cliaRows = await prisma.sampleTest.findMany({
      where: { sampleId: sampleClia.id },
      include: { test: true },
    });
    const cliaMap = new Map(cliaRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(cliaMap.get('TSH'), '2.45');
    assert.strictEqual(cliaMap.get('FT4'), '1.32');
    assert.strictEqual(cliaMap.get('VITD'), '28.4');
    assert.strictEqual(cliaMap.get('FERR'), '65.0', 'FERR mapped to FER must auto-resolve into sample synonym FERR');
    assert.strictEqual(cliaMap.get('PSA'), '1.15', 'TPSA mapped to PSA-TOT must auto-resolve into sample synonym PSA');
    assert.strictEqual(cliaMap.get('PCT'), '0.08');
    assert.strictEqual(cliaMap.get('SYPH-EIA'), 'Non-Reactive (0.12)', 'CLIA TP must map to Syphilis (SYPH-EIA)');
    assert.strictEqual(cliaMap.get('TP'), null, 'CLIA TP must NEVER overwrite Chemistry Total Protein (TP)');
    assert.strictEqual(cliaMap.get('TOXO-G'), '0.4');
    assert.strictEqual(cliaMap.get('AMH'), '3.10');

    // -----------------------------------------------------------------------
    // C) Sample #7003 — Acculab AHA5700 Hematology (5-Part CBC + Histograms)
    //    Includes standalone PCT (Procalcitonin) to prove CBC PCT stays in CBC only!
    // -----------------------------------------------------------------------
    const sampleCbc = await prisma.sample.create({
      data: {
        id: 'smp-7003',
        sampleNumber: 7003,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 35000,
        paidAmount: 35000,
        remainingAmount: 0,
      },
    });
    await prisma.sampleTest.create({
      data: { id: 'st-7003-CBC', sampleId: sampleCbc.id, testId: catalogIdByCode.get('CBC')!, status: 'PENDING', priceAtTime: 10000 },
    });
    await prisma.sampleTest.create({
      data: { id: 'st-7003-PCT', sampleId: sampleCbc.id, testId: catalogIdByCode.get('PCT')!, status: 'PENDING', priceAtTime: 25000 },
    });

    const hl7Aha5700 = [
      'MSH|^~\\&|AHA5700|Acculab|LIS|LAB|20261216121500||ORU^R01|CBC501|P|2.3.1||||||UNICODE',
      'PID|1||7003||Patient^Three||19910101|M',
      'OBR|1||7003|00001^CBC 5-Part||20261216121500||||||||||||||HM',
      'OBX|1|NM|WBC||8.0|10^3/uL|4.0-10.0|N|||F',
      'OBX|2|NM|NEUT%||61.5|%|50-70|N|||F',
      'OBX|3|NM|LYMPH%||28.0|%|20-40|N|||F',
      'OBX|4|NM|MONO%||6.5|%|3-12|N|||F',
      'OBX|5|NM|EOS%||3.2|%|0.5-5|N|||F',
      'OBX|6|NM|BASO%||0.8|%|0-1|N|||F',
      'OBX|7|NM|NEUT#||4.92|10^3/uL|2.0-7.0|N|||F',
      'OBX|8|NM|LYMPH#||2.24|10^3/uL|0.8-4.0|N|||F',
      'OBX|9|NM|MONO#||0.52|10^3/uL|0.12-1.2|N|||F',
      'OBX|10|NM|EOS#||0.26|10^3/uL|0.02-0.5|N|||F',
      'OBX|11|NM|BASO#||0.06|10^3/uL|0-0.1|N|||F',
      'OBX|12|NM|RBC||4.95|10^6/uL|4.0-5.5|N|||F',
      'OBX|13|NM|HGB||14.9|g/dL|12.0-16.5|N|||F',
      'OBX|14|NM|HCT||44.5|%|36-50|N|||F',
      'OBX|15|NM|MCV||89.9|fL|80-100|N|||F',
      'OBX|16|NM|MCH||30.1|pg|27-34|N|||F',
      'OBX|17|NM|MCHC||33.5|g/dL|32-36|N|||F',
      'OBX|18|NM|RDW-CV||12.6|%|11-16|N|||F',
      'OBX|19|NM|RDW-SD||41.2|fL|35-56|N|||F',
      'OBX|20|NM|PLT||245|10^3/uL|150-400|N|||F',
      'OBX|21|NM|MPV||9.4|fL|6.5-12|N|||F',
      'OBX|22|NM|PDW||15.8|%|9-17|N|||F',
      'OBX|23|NM|PCT||0.23|%|0.11-0.28|N|||F',
      'OBX|24|NM|P-LCR||26.4|%|11-45|N|||F',
      'OBX|25|NM|P-LCC||64|10^3/uL|30-90|N|||F',
      'OBX|26|ST|WBC Histogram||0, 12, 48, 95, 130, 88, 42, 18, 5, 0||||||F',
      'OBX|27|ST|RBC Histogram||0, 20, 75, 160, 185, 110, 40, 10, 0||||||F',
      'OBX|28|ST|PLT Histogram||0, 35, 110, 90, 50, 22, 8, 2, 0||||||F',
    ].join('\r');

    const resAha = await processDeviceIngestSql({
      apiKey: devAha.apiKey,
      deviceId: devAha.id,
      protocol: 'HL7_V2',
      rawPayload: hl7Aha5700,
    });
    assert.strictEqual(resAha.success, true);

    const cbcSampleRows = await prisma.sampleTest.findMany({
      where: { sampleId: sampleCbc.id },
      include: { test: true },
    });
    const cbcRow = cbcSampleRows.find((r) => r.test.code === 'CBC')!;
    const pctRow = cbcSampleRows.find((r) => r.test.code === 'PCT')!;

    assert.ok(cbcRow.resultValue, 'CBC summary must be populated');
    assert.ok(cbcRow.resultValue!.includes('DEVICE: MINDRAY_5PART'), '5-part CBC analyzer must resolve MINDRAY_5PART profile');
    assert.strictEqual(pctRow.resultValue, null, 'AHA5700 Plateletcrit (PCT) must NEVER overwrite Procalcitonin (PCT)');

    const parsed = parseCbcData(cbcRow.resultValue!);
    assert.strictEqual(parsed.wbc, '8.0');
    assert.strictEqual(parsed.neutrophils, '61.5');
    assert.strictEqual(parsed.lymphocytes, '28.0');
    assert.strictEqual(parsed.monocytes, '6.5');
    assert.strictEqual(parsed.eosinophils, '3.2');
    assert.strictEqual(parsed.basophils, '0.8');
    assert.strictEqual(parsed.neutrophilsAbs, '4.92');
    assert.strictEqual(parsed.monocytesAbs, '0.52');
    assert.strictEqual(parsed.eosinophilsAbs, '0.26');
    assert.strictEqual(parsed.basophilsAbs, '0.06');
    assert.strictEqual(parsed.plcr, '26.4');
    assert.strictEqual(parsed.plcc, '64');
    assert.strictEqual(parsed.pct, '0.23');

    // Also verify buildCbcSummaryFromAnalyzerItems directly with NEUT%/MONO%/BASO% keys (bypassing HL7 normalizer)
    const directSummary = buildCbcSummaryFromAnalyzerItems(
      {
        WBC: '10.0',
        'NEUT%': '60.0',
        'LYMPH%': '30.0',
        'MONO%': '6.0',
        'EOS%': '3.0',
        'BASO%': '1.0',
      },
      'MINDRAY_5PART'
    );
    const parsedDirect = parseCbcData(directSummary);
    assert.strictEqual(parsedDirect.neutrophils, '60.0');
    assert.strictEqual(parsedDirect.monocytes, '6.0');
    assert.strictEqual(parsedDirect.eosinophils, '3.0');
    assert.strictEqual(parsedDirect.basophils, '1.0');
    assert.strictEqual(parsedDirect.eosinophilsAbs, '0.30');
    assert.strictEqual(parsedDirect.basophilsAbs, '0.10');

    // -----------------------------------------------------------------------
    // D) Cross-domain clinical safety when target test is ABSENT on sample:
    //    - CLIA 120 TP must NEVER fall back to Total Protein (TP) even when SYPH-EIA is absent
    //    - AHA5700 PCT must NEVER fall back to Procalcitonin (PCT) even when CBC is absent
    // -----------------------------------------------------------------------
    const sampleSafety = await prisma.sample.create({
      data: {
        id: 'smp-7004',
        sampleNumber: 7004,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
      },
    });
    await prisma.sampleTest.create({
      data: { id: 'st-7004-TP', sampleId: sampleSafety.id, testId: catalogIdByCode.get('TP')!, status: 'PENDING', priceAtTime: 5000 },
    });
    await prisma.sampleTest.create({
      data: { id: 'st-7004-PCT', sampleId: sampleSafety.id, testId: catalogIdByCode.get('PCT')!, status: 'PENDING', priceAtTime: 25000 },
    });

    await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload:
        'MSH|^~\\&|CLIA120|Acculab|LIS|LAB|20261216122000||ORU^R01|SAFE01|P|2.3.1\rPID|1||7004||Safety^Test\rOBR|1||7004|CLIA\rOBX|1|ST|TP^Syphilis||Reactive|S/CO||H|||F',
    });
    await processDeviceIngestSql({
      apiKey: devAha.apiKey,
      deviceId: devAha.id,
      protocol: 'HL7_V2',
      rawPayload:
        'MSH|^~\\&|AHA5700|Acculab|LIS|LAB|20261216122100||ORU^R01|SAFE02|P|2.3.1\rPID|1||7004||Safety^Test\rOBR|1||7004|CBC\rOBX|1|NM|PCT||0.21|%|0.11-0.28|N|||F',
    });

    const safetyRows = await prisma.sampleTest.findMany({
      where: { sampleId: sampleSafety.id },
      include: { test: true },
    });
    assert.strictEqual(
      safetyRows.find((r) => r.test.code === 'TP')?.resultValue,
      null,
      'CLIA TP must NEVER overwrite Chemistry Total Protein when SYPH-EIA is not on sample'
    );
    assert.strictEqual(
      safetyRows.find((r) => r.test.code === 'PCT')?.resultValue,
      null,
      'CBC PCT (Plateletcrit) must NEVER overwrite Procalcitonin when CBC is not on sample'
    );

    // -----------------------------------------------------------------------
    // E) Official Acculab Manual Wire-Format Verification:
    //    1) ABA SERIES (120T/300T): numeric OBX-3 + test name in OBX-4, barcode in OBR-2 vs internal seq in OBR-3
    //    2) ABA SERIES Sample No. only (empty OBR-2, sample ID in OBR-3)
    //    3) CIA3000 / CLIA 120 shifted OBX: OBX|NM|1|TEST^1|VALUE|UNIT|REF|FLAG||F
    //    4) Calibration / QC filtering via MSH-16=1|2 & FAC200 QC (zero IncomingResult pollution)
    //    5) FAC200 Coagulation wire-format (PID-2 sample ID, OBR||P|N, OBX ^PT & ^S unit)
    // -----------------------------------------------------------------------
    const sampleAbaBarcode = await prisma.sample.create({
      data: {
        id: 'smp-7010',
        sampleNumber: 7010,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 20000,
        paidAmount: 20000,
        remainingAmount: 0,
      },
    });
    for (const c of ['TBIL', 'ALT', 'AST']) {
      await prisma.sampleTest.create({
        data: {
          id: `st-7010-${c}`,
          sampleId: sampleAbaBarcode.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 5000,
        },
      });
    }

    // Exact ABA SERIES manual format (page 20): OBR-2=7010 (barcode/LIS ID), OBR-3=10 (analyzer internal seq),
    // PID-3="" (literal quotes), OBX-3=numeric channel (2,5,6), OBX-4=test name (TBil,ALT,AST)
    const abaManualWire = [
      'MSH|^~\\&|Acculab|ABA400|||20261220101830||ORU^R01|1|P|2.3.1||||0||UNICODE||',
      'PID|1||""||Mike||19851001000000|M||||||||||||||||||||||',
      'OBR|1|7010|10|Acculab^ABA400|Y|20261220073253|20261220093253||||||||Serum||||||||||||||||||||||||||||||||',
      'OBX|1|NM|2|TBil|1.15|mg/dL|0.20-1.20|N|||F||1.15|20261220093253|||',
      'OBX|2|NM|5|ALT|46.2|U/L|0-41|H|||F||46.2|20261220093253|||',
      'OBX|3|NM|6|AST|28.4|U/L|0-40|N|||F||28.4|20261220093253|||',
    ].join('\r');

    const parsedAba = parseHl7V2(abaManualWire);
    assert.strictEqual(parsedAba.sampleNumber, 7010, 'ABA OBR-2 (LIS ID/barcode) must take precedence over internal OBR-3 seq');
    assert.deepStrictEqual(
      parsedAba.items.map((i) => [i.testCode, i.value]),
      [
        ['TBIL', '1.15'],
        ['ALT', '46.2'],
        ['AST', '28.4'],
      ],
      'ABA numeric OBX-3 must resolve test symbol from OBX-4'
    );

    const resAbaWire = await processDeviceIngestSql({
      apiKey: dev300t.apiKey,
      deviceId: dev300t.id,
      protocol: 'HL7_V2',
      rawPayload: abaManualWire,
    });
    assert.strictEqual(resAbaWire.success, true);
    assert.strictEqual(resAbaWire.appliedItems, 3);
    const abaRows = await prisma.sampleTest.findMany({ where: { sampleId: sampleAbaBarcode.id }, include: { test: true } });
    const abaMap = new Map(abaRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(abaMap.get('TBIL'), '1.15');
    assert.strictEqual(abaMap.get('ALT'), '46.2');
    assert.strictEqual(abaMap.get('AST'), '28.4');

    // ABA SERIES with empty OBR-2 and Labryo Sample ID entered into Sample No. (OBR-3=7011)
    const sampleAbaManualNo = await prisma.sample.create({
      data: {
        id: 'smp-7011',
        sampleNumber: 7011,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 10000,
        paidAmount: 10000,
        remainingAmount: 0,
      },
    });
    await prisma.sampleTest.create({
      data: {
        id: 'st-7011-FBS',
        sampleId: sampleAbaManualNo.id,
        testId: catalogIdByCode.get('FBS')!,
        status: 'PENDING',
        priceAtTime: 5000,
      },
    });
    const abaSampleNoOnly = [
      'MSH|^~\\&|Acculab|ABA300|||20261220102000||ORU^R01|2|P|2.3.1||||0||UNICODE||',
      'PID|1||""||Ali||19900101000000|M',
      'OBR|1||7011|Acculab^ABA300|N|20261220101500|20261220102000||||||||Serum',
      'OBX|1|NM|12|GLU|115.4000|mg/dL|70-100|H|||F||115.4000|20261220102000|||',
    ].join('\r');
    const resAbaNoOnly = await processDeviceIngestSql({
      apiKey: dev120t.apiKey,
      deviceId: dev120t.id,
      protocol: 'HL7_V2',
      rawPayload: abaSampleNoOnly,
    });
    assert.strictEqual(resAbaNoOnly.success, true);
    assert.strictEqual(resAbaNoOnly.appliedItems, 1);
    const fbsRow = await prisma.sampleTest.findUnique({ where: { id: 'st-7011-FBS' } });
    assert.strictEqual(fbsRow?.resultValue, '115.4', 'ABA Sample No. only (OBR-3) + OBX-4 GLU must populate FBS');

    // Exact CIA3000 / CLIA 120 shifted OBX format (page 10):
    // OBX|<ValueType>|<SetID>|<Code^1>|<Value>|<Unit>|<RefRange>|<Flag>||<Status>|...
    const sampleCia = await prisma.sample.create({
      data: {
        id: 'smp-7012',
        sampleNumber: 7012,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 45000,
        paidAmount: 45000,
        remainingAmount: 0,
      },
    });
    for (const c of ['TSH', 'FT4', 'VITD']) {
      await prisma.sampleTest.create({
        data: {
          id: `st-7012-${c}`,
          sampleId: sampleCia.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 15000,
        },
      });
    }
    const cia3000ShiftedWire = [
      'MSH|^~\\&|Analyzer id|CIA3000|LIS ID||20261220114124||ORU^R01|1|P|2.3.1||||0||UNICODE|||',
      'PID|1|1|002||Jack|||M||||||||||||||||||||||2^Y|',
      'OBR|1|7012|10|CIA3000|Y||20261220082015||1|4^1||N||20261220072015|0|||||Jeam||20261220114124||||||||||||||||||||||||||',
      'OBX|NM|1|TSH^1|2.35|uIU/mL|0.27-4.20|N||F|Err||||20261220082015|||3200|',
      'OBX|NM|2|FT4^1|1.42|ng/dL|0.93-1.70|N||F|RgEx||||20261220082015|||56100|',
      'OBX|NM|3|25-OH-VD^1|31.4|ng/mL|30-100|N||F|||||20261220082015|||2705|',
    ].join('\r');

    const parsedCia = parseHl7V2(cia3000ShiftedWire);
    assert.strictEqual(parsedCia.sampleNumber, 7012);
    assert.deepStrictEqual(
      parsedCia.items.map((i) => [i.testCode, i.value, i.unit, i.flags]),
      [
        ['TSH', '2.35', 'uIU/mL', 'N'],
        ['FT4', '1.42', 'ng/dL', 'N'],
        ['25-OH-VD', '31.4', 'ng/mL', 'N'],
      ],
      'CIA3000 shifted OBX must read value from OBX-4, unit from OBX-5, flag from OBX-7, and preserve digit-leading codes like 25-OH-VD'
    );

    const resCiaWire = await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload: cia3000ShiftedWire,
    });
    assert.strictEqual(resCiaWire.success, true);
    assert.strictEqual(resCiaWire.appliedItems, 3);
    const ciaRows = await prisma.sampleTest.findMany({ where: { sampleId: sampleCia.id }, include: { test: true } });
    const ciaMap = new Map(ciaRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(ciaMap.get('TSH'), '2.35');
    assert.strictEqual(ciaMap.get('FT4'), '1.42');
    assert.strictEqual(ciaMap.get('VITD'), '31.4');

    // QC & Calibration frames (MSH-16=2 / MSH-16=1) must be acknowledged cleanly and NEVER create IncomingResult rows
    const incomingBeforeQc = await prisma.incomingResult.count();
    const ciaQcWire = [
      'MSH|^~\\&|Analyzer id|CIA3000|LIS ID||20261220114124||ORU^R01|1|P|2.3.1||||2||UNICODE|||',
      'OBR|1|1|ALT|Analyzer id|||20261220113124|||4^1|1||QC1||0||123|40|1|123.232|U/L|+3SD||1-3s',
    ].join('\r');
    const resCiaQc = await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload: ciaQcWire,
    });
    assert.strictEqual(resCiaQc.success, true);
    assert.strictEqual(resCiaQc.status, 'IGNORED_QC');
    assert.strictEqual(resCiaQc.ignored, true);

    const abaCalWire = [
      'MSH|^~\\&|Acculab|ABA400|||20261220143737||ORU^R01|1|P|2.3.1||||1||UNICODE||',
      'OBR|1|6|ASO|Acculab^ABA400|||20261220123056||8||3|1^2^3|1111^2222^3333|WATER^CALIB1^CALIB2',
    ].join('\r');
    const resAbaCal = await processDeviceIngestSql({
      apiKey: dev300t.apiKey,
      deviceId: dev300t.id,
      protocol: 'HL7_V2',
      rawPayload: abaCalWire,
    });
    assert.strictEqual(resAbaCal.success, true);
    assert.strictEqual(resAbaCal.status, 'IGNORED_QC');
    assert.strictEqual(await prisma.incomingResult.count(), incomingBeforeQc, 'QC/Calibration frames must not create IncomingResult rows');

    // FAC200 Coagulation wire-format verification (PID-2 sample ID, OBR||P|N, OBX ^PT & ^S)
    const fac200Wire = [
      'MSH|^~\\&||FAC200|LIS||20261220161137.495+0800||ORU^R01|2|P|2.3.1||||||UTF8',
      'PID||7015|||^Unknown|||M',
      'OBR||P|N',
      'OBX|1|ST|^PT||13.4|^S|10.0-14.0|||||||20261220094133.805+0800|||0',
      'OBX|1|ST|^INR||1.08||0.8-1.2|||||||20261220094133.805+0800|||0',
      'OBX|1|ST|^APTT||31.2|^S|22.0-36.0|||||||20261220094133.805+0800|||0',
    ].join('\r');
    const parsedFac = parseHl7V2(fac200Wire);
    assert.strictEqual(parsedFac.sampleNumber, 7015, 'FAC200 must ignore OBR||P|N flags and resolve sample ID from PID-2');
    assert.deepStrictEqual(
      parsedFac.items.map((i) => [i.testCode, i.value, i.unit]),
      [
        ['PT', '13.4', 'S'],
        ['INR', '1.08', ''],
        ['APTT', '31.2', 'S'],
      ]
    );

    // Wondfo SmarLumi FC-2100 real wire-format regression guard:
    // OBR-2 carries the reagent cartridge code (FY1825901F / FA4626801B), while OBR-3 carries the
    // actual Labryo Sample ID (1099 / 1098), and OBX-3 is numeric with assay name in OBX-4 (VB12 / 25-OH VD).
    const sampleWondfo1099 = await prisma.sample.create({
      data: {
        id: 'smp-1099-wondfo',
        sampleNumber: 1099,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
      },
    });
    for (const c of ['VITB12', 'VITD']) {
      await prisma.sampleTest.create({
        data: {
          id: `st-1099-${c}`,
          sampleId: sampleWondfo1099.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 15000,
        },
      });
    }

    const wondfoVb12Wire = [
      'MSH|^~\\&|wondfo|Chemiluminescence^FC21002405200021^FC2000|||20261022172313||ORU^R01^ORU_R01|FC21002405200021_282261f1-29|P|2.3.1',
      'OBR|FC21002405200021_1099_|FY1825901F|1099|FC21002405200021^FC2000|||20261022165707|20261022172313|||||||Serum||||||||||',
      'OBX|FC21002405200021_1099__1|NM|4|VB12|324.48|pg/mL|196.63-772.2||||F||1127605|20261022172313||||||',
    ].join('\r');
    const parsedWondfo1 = parseHl7V2(wondfoVb12Wire);
    assert.strictEqual(parsedWondfo1.sampleNumber, 1099, 'Wondfo OBR-3 (1099) must take precedence over cartridge code OBR-2 (FY1825901F)');
    assert.strictEqual(parsedWondfo1.sampleBarcode, '1099');
    assert.deepStrictEqual(parsedWondfo1.items.map((i) => [i.testCode, i.value]), [['VB12', '324.48']]);

    const resWondfo1 = await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload: wondfoVb12Wire,
    });
    assert.strictEqual(resWondfo1.success, true);
    assert.strictEqual(resWondfo1.appliedItems, 1);

    const wondfoVitDWire = [
      'MSH|^~\\&|wondfo|Chemiluminescence^FC21002405200021^FC2000|||20261022162623||ORU^R01^ORU_R01|FC21002405200021_68424484-74|P|2.3.1',
      'OBR|FC21002405200021_1099_|FA4626801B|1099|FC21002405200021^FC2000|||20261022161909|20261022162623|||||||Serum||||||||||',
      'OBX|FC21002405200021_1099__1|NM|11|25-OH VD|15.14|ng/mL|21-29||||F||1031928|20261022162415||||||||',
    ].join('\r');
    const resWondfo2 = await processDeviceIngestSql({
      apiKey: devClia.apiKey,
      deviceId: devClia.id,
      protocol: 'HL7_V2',
      rawPayload: wondfoVitDWire,
    });
    assert.strictEqual(resWondfo2.success, true);
    assert.strictEqual(resWondfo2.appliedItems, 1, 'Wondfo spaced code "25-OH VD" must match VITD via alias');

    const wondfoRows = await prisma.sampleTest.findMany({ where: { sampleId: sampleWondfo1099.id }, include: { test: true } });
    const wondfoMap = new Map(wondfoRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(wondfoMap.get('VITB12'), '324.48');
    assert.strictEqual(wondfoMap.get('VITD'), '15.14');

    // Generic unknown analyzer with non-sample cartridge token in OBR-2 and clean numeric sample ID in OBR-3
    const genericCartridgeWire = [
      'MSH|^~\\&|GenericCLIA|ImmunoX|||20261022170000||ORU^R01|9|P|2.3.1',
      'OBR|1|REAG9988X|1099|ImmunoX',
      'OBX|1|NM|TSH|2.10|uIU/mL|0.27-4.20|N|||F',
    ].join('\r');
    assert.strictEqual(parseHl7V2(genericCartridgeWire).sampleNumber, 1099);

    // Clinical safety check: Acculab unregistered OBR-2=99999 with internal seq OBR-3=1099 must NEVER collide with patient #1099
    const acculabUnregisteredWire = [
      'MSH|^~\\&|Acculab|ABA400|||20261220101830||ORU^R01|3|P|2.3.1||||0||UNICODE||',
      'PID|1||""||Ghost||19851001000000|M',
      'OBR|1|99999|1099|Acculab^ABA400|Y|20261220073253|20261220093253||||||||Serum',
      'OBX|1|NM|5|ALT|88.8|U/L|0-41|H|||F',
    ].join('\r');
    const resAcculabUnreg = await processDeviceIngestSql({
      apiKey: dev300t.apiKey,
      deviceId: dev300t.id,
      protocol: 'HL7_V2',
      rawPayload: acculabUnregisteredWire,
    });
    assert.strictEqual(resAcculabUnreg.sampleMatched, false, 'Unregistered Acculab OBR-2=99999 must NEVER fall back to OBR-3 seq=1099');

    // -----------------------------------------------------------------------
    // F) Snibe MAGLUMI X3 End-to-End SQLite Ingest (OUL^R22 + SPM + Cross-Domain Safety)
    //    Verifies TG (Thyroglobulin) -> TGL without overwriting Chemistry TG (Triglycerides),
    //    CT (Calcitonin) -> CALCITONIN without overwriting Coagulation CT (Clotting Time),
    //    TP (Syphilis) -> SYPH-EIA without overwriting Chemistry TP (Total Protein),
    //    and SPM-11=Q QC message ignored cleanly.
    // -----------------------------------------------------------------------
    const devSnibeX3 = await createDeviceSql({ presetId: 'snibe_maglumi_x3', ipAddress: '192.168.50.63' });
    assert.strictEqual(devSnibeX3.port, 5000);
    assert.strictEqual(devSnibeX3.category, 'IMMUNOLOGY');
    assert.ok(devSnibeX3.mappings.length >= 50, 'Snibe MAGLUMI X3 must persist immunology/hormone mappings');

    const sampleSnibeX3 = await prisma.sample.create({
      data: {
        id: 'smp-7020-snibe-x3',
        sampleNumber: 7020,
        patientId: patient.id,
        status: 'RECEIVED',
        priceTotal: 100000,
        paidAmount: 100000,
        remainingAmount: 0,
      },
    });
    for (const c of ['TSH', 'FT4', 'VITD', 'TGL', 'TG', 'CALCITONIN', 'CT', 'SYPH-EIA', 'TP']) {
      await prisma.sampleTest.create({
        data: {
          id: `st-7020-${c}`,
          sampleId: sampleSnibeX3.id,
          testId: catalogIdByCode.get(c)!,
          status: 'PENDING',
          priceAtTime: 10000,
        },
      });
    }

    const snibeX3OulR22 = [
      'MSH|^~\\&|MAGLUMI X3||Lis||20261228142000||OUL^R22|42|P|2.5|||NE|NE||UTF-8',
      'SPM|1|7020^^^A006^2||0|||||||P||||||||',
      'ORC|NW||||||0||20261228141500|||',
      'OBR|1|||TSH',
      'OBX|1||TSH||2.15|uIU/mL|0.30-4.50|N|||F',
      'OBR|2|||FT4',
      'OBX|1||FT4||1.28|ng/dL|0.89-1.76|N|||F',
      'OBR|3|||25-OH VD',
      'OBX|1||25-OH VD||36.4|ng/mL|30-100|N|||F',
      'OBR|4|||TG',
      'OBX|1||TG||14.2|ng/mL|1.4-78|N|||F',
      'OBR|5|||CT',
      'OBX|1||CT||4.5|pg/mL|0-10|N|||F',
      'OBR|6|||TP',
      'OBX|1||TP||Non-Reactive (0.09)|S/CO|<1.0|N|||F',
    ].join('\r');

    const resSnibeX3 = await processDeviceIngestSql({
      apiKey: devSnibeX3.apiKey,
      deviceId: devSnibeX3.id,
      protocol: 'HL7_V2',
      rawPayload: snibeX3OulR22,
    });
    assert.strictEqual(resSnibeX3.success, true);
    assert.strictEqual(resSnibeX3.appliedItems, 6);

    const snibeRows = await prisma.sampleTest.findMany({
      where: { sampleId: sampleSnibeX3.id },
      include: { test: true },
    });
    const snibeMap = new Map(snibeRows.map((r) => [String(r.test.code).toUpperCase(), r.resultValue]));
    assert.strictEqual(snibeMap.get('TSH'), '2.15');
    assert.strictEqual(snibeMap.get('FT4'), '1.28');
    assert.strictEqual(snibeMap.get('VITD'), '36.4');
    assert.strictEqual(snibeMap.get('TGL'), '14.2', 'Snibe MAGLUMI X3 TG must map to Thyroglobulin (TGL)');
    assert.strictEqual(snibeMap.get('TG'), null, 'Snibe MAGLUMI X3 TG must NEVER overwrite Chemistry Triglycerides (TG)');
    assert.strictEqual(snibeMap.get('CALCITONIN'), '4.5', 'Snibe MAGLUMI X3 CT must map to Calcitonin');
    assert.strictEqual(snibeMap.get('CT'), null, 'Snibe MAGLUMI X3 CT must NEVER overwrite Coagulation Clotting Time (CT)');
    assert.strictEqual(snibeMap.get('SYPH-EIA'), 'Non-Reactive (0.09)', 'Snibe MAGLUMI X3 TP must map to Syphilis');
    assert.strictEqual(snibeMap.get('TP'), null, 'Snibe MAGLUMI X3 TP must NEVER overwrite Chemistry Total Protein (TP)');

    const incomingBeforeX3Qc = await prisma.incomingResult.count();
    const resX3Qc = await processDeviceIngestSql({
      apiKey: devSnibeX3.apiKey,
      deviceId: devSnibeX3.id,
      protocol: 'HL7_V2',
      rawPayload: [
        'MSH|^~\\&|MAGLUMI X3||Lis||20261228142500||OUL^R22|43|P|2.5|||NE|NE||UTF-8',
        'SPM|1|QC-X3^^^A001^1||0|||||||Q||||||||',
        'OBR|1|||TSH',
        'OBX|1||TSH||5.10|uIU/mL|4.5-5.8|N|||F',
      ].join('\r'),
    });
    assert.strictEqual(resX3Qc.success, true);
    assert.strictEqual(resX3Qc.status, 'IGNORED_QC');
    assert.strictEqual(await prisma.incomingResult.count(), incomingBeforeX3Qc, 'Snibe MAGLUMI X3 QC must not pollute IncomingResult');
  });
});
