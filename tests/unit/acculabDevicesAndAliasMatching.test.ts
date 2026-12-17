import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { DEVICE_PRESETS } from '../../apps/web/src/lib/devicePresets';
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
      'TSH', 'FT4', 'FT3', 'TT4', 'TT3', 'ANTI-TPO', 'TPO', 'LH', 'FSH', 'PRL', 'E2', 'PROG', 'PRG',
      'TESTO', 'AMH', 'BHCG', 'VITD', 'VITB12', 'FOLATE', 'FER', 'FERR', 'INSULIN', 'CPEPTIDE',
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
  });
});
