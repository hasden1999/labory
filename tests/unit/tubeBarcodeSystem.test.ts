import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  classifyTestToTubeSpec,
  formatTubeBarcode,
  normalizeExplicitTubeType,
  parseTubeBarcode,
  partitionSampleTestsToTubes,
  resolveBarcodeLabelDimensions,
  resolveTubeClassificationOptionsFromSettings,
} from '../../packages/domain/src/tubeCatalog';
import { generateRealCode128Svg } from '../../apps/web/src/lib/barcodeQr';
import { deriveTubeBadges } from '../../apps/web/src/widgets/unified-workspace/lib/tubeBadges';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/catalog/catalogData';

async function runTests() {
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  };

  console.log('\n=== Tube Barcode & Phlebotomy System Tests ===');

  // 1. Domain Classification & CLSI Order of Draw
  await check('CLSI Order of Draw sorts Blood Culture -> Citrate -> SST -> SST_HORMONES -> EDTA -> Urine -> Stool -> Semen', () => {
    const planned = partitionSampleTestsToTubes(
      [
        { testId: 't-sfa', code: 'SFA', name: 'Seminal Fluid Analysis', category: 'Semen' },
        { testId: 't-cbc', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology' },
        { testId: 't-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone', category: 'Hormones' },
        { testId: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar', category: 'Clinical Chemistry' },
        { testId: 't-pt', code: 'PT-INR', name: 'Prothrombin Time', category: 'Coagulation' },
        { testId: 't-gue', code: 'GUE', name: 'General Urine Exam', category: 'Urinalysis' },
        { testId: 't-gse', code: 'GSE', name: 'General Stool Exam', category: 'Stool' },
        { testId: 't-bc', code: 'BLOOD-CULTURE', name: 'Blood Culture', category: 'Microbiology' },
      ],
      { splitHormonesTube: true }
    );

    assert.deepEqual(
      planned.map((p) => p.tubeCode),
      ['BLOOD_CULTURE', 'CITRATE', 'SST', 'SST_HORMONES', 'EDTA', 'URINE', 'STOOL', 'SEMEN']
    );
    assert.deepEqual(
      planned.map((p) => p.tubeSequence),
      [1, 2, 3, 4, 5, 6, 7, 8]
    );
  });

  await check('splitHormonesTube=false merges Hormones into SST; splitHormonesTube=true separates them', () => {
    const merged = partitionSampleTestsToTubes(
      [
        { testId: 't1', code: 'FBS', name: 'Glucose', category: 'Chemistry' },
        { testId: 't2', code: 'TSH', name: 'TSH', category: 'Hormones' },
      ],
      { splitHormonesTube: false }
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].tubeCode, 'SST');
    assert.equal(merged[0].tests.length, 2);

    const split = partitionSampleTestsToTubes(
      [
        { testId: 't1', code: 'FBS', name: 'Glucose', category: 'Chemistry' },
        { testId: 't2', code: 'TSH', name: 'TSH', category: 'Hormones' },
      ],
      { splitHormonesTube: true }
    );
    assert.equal(split.length, 2);
    assert.deepEqual(split.map((p) => p.tubeCode), ['SST', 'SST_HORMONES']);
  });

  await check('Ferritin & Serum Iron never get misclassified into EDTA even if category is Hematology', () => {
    const fer = classifyTestToTubeSpec(
      { code: 'FER', name: 'Serum Ferritin', category: 'Hematology' },
      { splitHormonesTube: true }
    );
    const iron = classifyTestToTubeSpec(
      { code: 'IRON', name: 'Serum Iron', category: 'Hematology' },
      { splitHormonesTube: true }
    );
    assert.notEqual(fer.tubeCode, 'EDTA');
    assert.notEqual(iron.tubeCode, 'EDTA');
  });

  await check('Real INITIAL_TESTS_CATALOG Hematology & Coagulation tests classify CBC/HB/ESR to EDTA, PT/APTT/DDIMER to CITRATE, and FERR/TIBC to Serum', () => {
    const byCode = new Map(INITIAL_TESTS_CATALOG.map((t) => [String(t.code).toUpperCase(), t]));
    for (const code of ['CBC', 'HB', 'HCT', 'PLT', 'WBC', 'RBC', 'RETIC', 'BG', 'G6PD']) {
      const item = byCode.get(code);
      assert.ok(item, `Missing catalog test ${code}`);
      const res = classifyTestToTubeSpec(item, { splitHormonesTube: true });
      assert.equal(res.tubeCode, 'EDTA', `Expected ${code} (${item.category} / ${item.sampleType}) -> EDTA, got ${res.tubeCode}`);
    }
    const esr = byCode.get('ESR');
    assert.ok(esr);
    assert.equal(classifyTestToTubeSpec(esr, { separateEsrTube: false }).tubeCode, 'EDTA');
    assert.equal(classifyTestToTubeSpec(esr, { separateEsrTube: true }).tubeCode, 'ESR_BLACK');

    for (const code of ['INR', 'APTT', 'PTT', 'DDIMER', 'PT-INR', 'FIB']) {
      const item = byCode.get(code);
      if (!item) continue;
      const res = classifyTestToTubeSpec(item, { splitHormonesTube: true });
      assert.equal(res.tubeCode, 'CITRATE', `Expected ${code} -> CITRATE, got ${res.tubeCode}`);
    }
    for (const code of ['FERR', 'FER', 'TIBC', 'IRON']) {
      const item = byCode.get(code);
      if (!item) continue;
      const res = classifyTestToTubeSpec(item, { splitHormonesTube: true });
      assert.notEqual(res.tubeCode, 'EDTA', `Expected serum test ${code} NOT to be EDTA`);
    }
  });

  await check('Explicit TestCatalog.tubeType overrides default heuristic classification', () => {
    const custom = classifyTestToTubeSpec({
      code: 'FBS',
      name: 'Fasting Blood Sugar',
      category: 'Clinical Chemistry',
      tubeType: 'FLUORIDE',
    });
    assert.equal(custom.tubeCode, 'FLUORIDE');
    assert.equal(normalizeExplicitTubeType('بنفسجي EDTA'), 'EDTA');
    assert.equal(normalizeExplicitTubeType('أزرق سترات'), 'CITRATE');
  });

  await check('separateEsrTube=true puts ESR in ESR_BLACK; false merges ESR with EDTA', () => {
    const sep = classifyTestToTubeSpec({ code: 'ESR', name: 'ESR' }, { separateEsrTube: true });
    const shared = classifyTestToTubeSpec({ code: 'ESR', name: 'ESR' }, { separateEsrTube: false });
    assert.equal(sep.tubeCode, 'ESR_BLACK');
    assert.equal(shared.tubeCode, 'EDTA');
  });

  await check('Unified default merges Chemistry + Glucose + Hormones + Serology + Vitamins + categoryUserEdited into ONE Gel Tube (SST)', () => {
    const byCode = new Map(INITIAL_TESTS_CATALOG.map((t) => [String(t.code).toUpperCase(), t]));
    const glu = byCode.get('GLU-F')!;
    const urea = byCode.get('UREA')!;
    const creat = byCode.get('CREAT')!;
    const tsh = byCode.get('TSH')!;
    const crp = byCode.get('CRP')!;
    const vitd = byCode.get('VITD')!;
    const ferr = byCode.get('FERR')!;
    const cbc = byCode.get('CBC')!;
    const hba1c = byCode.get('HBA1C')!;
    const pt = byCode.get('PT-INR')!;
    const gue = byCode.get('GUE')!;

    const planned = partitionSampleTestsToTubes([
      { ...glu, categoryUserEdited: true },
      { ...urea, category: 'Kidney Function', categoryUserEdited: true },
      { ...creat, category: 'Renal Profile', categoryUserEdited: true },
      { ...tsh, category: 'Thyroid Custom', categoryUserEdited: true },
      { ...crp, category: 'Serology Custom', categoryUserEdited: true },
      vitd,
      ferr,
      cbc,
      hba1c,
      pt,
      gue,
    ]);

    assert.deepEqual(
      planned.map((p) => p.tubeCode),
      ['CITRATE', 'SST', 'EDTA', 'URINE']
    );
    const sst = planned.find((p) => p.tubeCode === 'SST')!;
    assert.equal(sst.tests.length, 7, 'All 7 serum/gel-compatible tests (including Glucose, Urea, TSH, CRP, VitD, Ferritin) must share ONE Gel Tube');
    assert.equal(sst.departmentName, 'Serum / Gel');

    const edta = planned.find((p) => p.tubeCode === 'EDTA')!;
    assert.deepEqual(
      edta.tests.map((t) => t.code),
      ['CBC', 'HBA1C']
    );

    // Pure non-serum Fluoride (Lactate) and pure Heparin (ABG) still remain clinically protected;
    // Ionized Calcium ("Heparin Whole Blood / Serum") must merge into SST (NEVER EDTA, which chelates Ca2+)
    const lact = byCode.get('LACT')!;
    const abg = byCode.get('BLOODGAS')!;
    const caIon = byCode.get('CA-ION')!;
    assert.equal(classifyTestToTubeSpec(lact).tubeCode, 'FLUORIDE');
    assert.equal(classifyTestToTubeSpec(abg).tubeCode, 'HEPARIN');
    assert.equal(classifyTestToTubeSpec(caIon).tubeCode, 'SST');
    assert.equal(classifyTestToTubeSpec(caIon, { mergeSerumCompatibleIntoGel: false }).tubeCode, 'HEPARIN');

    // Disabling mergeSerumCompatibleIntoGel routes Glucose back to FLUORIDE
    assert.equal(
      classifyTestToTubeSpec(glu, { mergeSerumCompatibleIntoGel: false }).tubeCode,
      'FLUORIDE'
    );

    // Enabling splitByCustomDepartment restores per-edited-section splitting
    const splitCustom = partitionSampleTestsToTubes(
      [
        { ...urea, category: 'Kidney Function', categoryUserEdited: true },
        { ...tsh, category: 'Hormones', categoryUserEdited: true },
      ],
      { splitByCustomDepartment: true }
    );
    assert.equal(splitCustom.length, 2);
  });

  await check('Unified default (maxTestsPerTube=0) keeps 16 serum tests in ONE Gel Tube; explicit cap splits cleanly', () => {
    const manyChem = Array.from({ length: 16 }, (_, idx) => ({
      testId: `chem-${idx + 1}`,
      code: `CHEM${idx + 1}`,
      name: `Chemistry ${idx + 1}`,
      category: idx < 8 ? 'Biochemistry' : 'Hormones',
    }));
    const singleTube = partitionSampleTestsToTubes(manyChem);
    assert.equal(singleTube.length, 1);
    assert.equal(singleTube[0].tubeCode, 'SST');
    assert.equal(singleTube[0].tests.length, 16);

    const explicitCap = partitionSampleTestsToTubes(manyChem.slice(0, 13), { maxTestsPerTube: 10 });
    assert.equal(explicitCap.length, 2);
    assert.equal(explicitCap[0].tests.length + explicitCap[1].tests.length, 13);
    assert.match(explicitCap[0].departmentName, /\(1\/2\)/);
    assert.match(explicitCap[1].departmentName, /\(2\/2\)/);
  });

  await check('Custom tubeSectionRules customize serum sections while preserving clinical safety of HbA1c, CBC, PT/INR, and Ferritin', () => {
    const byCode = new Map(INITIAL_TESTS_CATALOG.map((t) => [String(t.code).toUpperCase(), t]));
    const rules = {
      BIOCHEMISTRY: 'PLAIN' as const,
      HORMONES: 'SST_HORMONES' as const,
      HEMATOLOGY: 'EDTA' as const,
    };

    assert.equal(classifyTestToTubeSpec(byCode.get('UREA')!, { tubeSectionRules: rules }).tubeCode, 'PLAIN');
    assert.equal(classifyTestToTubeSpec(byCode.get('TSH')!, { tubeSectionRules: rules }).tubeCode, 'SST_HORMONES');
    // Clinical safety guards: HbA1c stays EDTA, PT-INR stays CITRATE, Ferritin stays SST
    assert.equal(classifyTestToTubeSpec(byCode.get('HBA1C')!, { tubeSectionRules: rules }).tubeCode, 'EDTA');
    assert.equal(classifyTestToTubeSpec(byCode.get('PT-INR')!, { tubeSectionRules: rules }).tubeCode, 'CITRATE');
    assert.equal(classifyTestToTubeSpec(byCode.get('FERR')!, { tubeSectionRules: rules }).tubeCode, 'SST');
  });

  // 2. Barcode Formatting, Parsing & Code-128B/C SVG
  await check('formatTubeBarcode & parseTubeBarcode support all 4 formats cleanly', () => {
    assert.equal(formatTubeBarcode(1042, 1, 'SHORT_DASH'), '1042-1');
    assert.equal(formatTubeBarcode(1042, 2, 'NUMERIC_COMPACT'), '104202');
    assert.equal(formatTubeBarcode(1042, 3, 'PREFIXED'), 'S1042-3');
    assert.equal(formatTubeBarcode(1042, 1, 'SAMPLE_ONLY'), 'S1042');

    const p1 = parseTubeBarcode('*S1042-2*');
    assert.equal(p1.sampleNumber, 1042);
    assert.equal(p1.tubeSequence, 2);

    const p2 = parseTubeBarcode('١٠٤٢-٣');
    assert.equal(p2.sampleNumber, 1042);
    assert.equal(p2.tubeSequence, 3);
  });

  await check('generateRealCode128Svg generates valid Code-128B & dense Code-128C with ISO quiet zones', () => {
    const svgB = generateRealCode128Svg('1042-1', 28);
    const svgC = generateRealCode128Svg('104201', 28);
    assert.ok(svgB.startsWith('<svg') && svgB.includes('<rect'));
    assert.ok(svgC.startsWith('<svg') && svgC.includes('<rect'));
    const widthB = Number(svgB.match(/viewBox="0 0 ([\d.]+)/)?.[1] || 0);
    const widthC = Number(svgC.match(/viewBox="0 0 ([\d.]+)/)?.[1] || 0);
    assert.ok(widthC > 0 && widthC < widthB, `Expected Code-128C (${widthC}) to be more compact than Code-128B (${widthB})`);
  });

  await check('resolveBarcodeLabelDimensions handles presets and bounded custom dimensions', () => {
    assert.deepEqual(resolveBarcodeLabelDimensions({ barcodeLabelSize: '50x25' }), {
      preset: '50x25',
      widthMm: 50,
      heightMm: 25,
    });
    assert.deepEqual(resolveBarcodeLabelDimensions({ barcodeLabelSize: '40x20' }), {
      preset: '40x20',
      widthMm: 40,
      heightMm: 20,
    });
    assert.deepEqual(
      resolveBarcodeLabelDimensions({
        barcodeLabelSize: 'custom',
        barcodeLabelWidthMm: 55,
        barcodeLabelHeightMm: 32,
      }),
      { preset: 'custom', widthMm: 55, heightMm: 32 }
    );
  });

  await check('deriveTubeBadges matches unified default and explicit split mode', () => {
    const sampleItems = [
      { id: '1', code: 'CBC', name: 'CBC', category: 'Hematology', price: 5000 },
      { id: '2', code: 'FBS', name: 'FBS', category: 'Biochemistry', price: 5000 },
      { id: '3', code: 'TSH', name: 'TSH', category: 'Hormones', price: 10000 },
      { id: '4', code: 'GUE', name: 'GUE', category: 'Urinalysis', price: 5000 },
    ] as any;

    const unifiedBadges = deriveTubeBadges(sampleItems);
    assert.deepEqual(
      unifiedBadges.map((b) => b.id),
      ['sst', 'edta', 'urine']
    );
    const sstBadge = unifiedBadges.find((b) => b.id === 'sst')!;
    assert.equal(sstBadge.count, 1);
    assert.deepEqual(sstBadge.testCodes, ['FBS', 'TSH']);

    const splitBadges = deriveTubeBadges(sampleItems, { splitHormonesTube: true });
    assert.deepEqual(
      splitBadges.map((b) => b.id),
      ['sst', 'sst_hormones', 'edta', 'urine']
    );
  });

  // 3. Isolated SQLite Integration: SampleTube persistence, lifecycle, recollection, aliquot, lookup, & ASTM/HL7 ingest
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-tube-barcode-test-'));
  const dbPath = path.join(tmpDir, 'test_tubes.db');
  const dbUrl = prepareSqliteFixture(dbPath);
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDataDir = process.env.LABRYO_DATA_DIR;

  try {
    process.env.DATABASE_URL = dbUrl;
    process.env.LABRYO_DATA_DIR = tmpDir;

    const req = createRequire(import.meta.url);
    const prismaCli = req.resolve('prisma/build/index.js', { paths: [process.cwd()] });
    execFileSync(
      process.execPath,
      [prismaCli, 'db', 'push', '--skip-generate', '--schema=apps/web/prisma/schema.prisma'],
      { cwd: process.cwd(), stdio: 'pipe', env: { ...process.env, DATABASE_URL: dbUrl } }
    );

    const {
      ensureDbReady,
      ensureSampleTubesSql,
      createAliquotTubeSql,
      updateTubeStatusSql,
      collectAllSampleTubesSql,
      markTubesPrintedSql,
      lookupTubeByBarcodeSql,
      listPhlebotomyQueueSql,
      processDeviceIngestSql,
    } = await import('../../apps/web/src/lib/repos');

    const client = await ensureDbReady();

    // Seed Patient, Tests, Sample, and Analyzer Device
    const patient = await client.patient.create({
      data: { name: 'سالم كريم', gender: 'MALE', age: 35, phone: '07701112222' },
    });
    const tCbc = await client.testCatalog.create({
      data: { code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000 },
    });
    const tFbs = await client.testCatalog.create({
      data: { code: 'FBS', name: 'Fasting Blood Sugar', category: 'Clinical Chemistry', price: 5000 },
    });
    const tTsh = await client.testCatalog.create({
      data: { code: 'TSH', name: 'TSH', category: 'Hormones', price: 15000 },
    });

    const sample = await client.sample.create({
      data: {
        sampleNumber: 5001,
        patientId: patient.id,
        status: 'RECEIVED',
        isUrgent: true,
        priceTotal: 30000,
        tests: {
          create: [
            { testId: tCbc.id, priceAtTime: 10000 },
            { testId: tFbs.id, priceAtTime: 5000 },
            { testId: tTsh.id, priceAtTime: 15000 },
          ],
        },
      },
    });

    let edtaTubeId = '';
    let edtaBarcode = '';

    await check('SQLite ensureSampleTubesSql unified default generates 2 tubes (merged SST for FBS+TSH, EDTA for CBC)', async () => {
      const ensured = await ensureSampleTubesSql(sample.id);
      assert.ok(ensured);
      assert.equal(ensured.tubes.length, 2);
      assert.deepEqual(
        ensured.tubes.map((t) => t.tubeCode),
        ['SST', 'EDTA']
      );
      assert.deepEqual(
        ensured.tubes.map((t) => t.barcode),
        ['5001-1', '5001-2']
      );
      assert.equal(ensured.tubes[0].tests.length, 2, 'Unified SST tube must merge FBS and TSH into one Gel Tube');
      assert.equal(ensured.tubes[0].departmentName, 'Serum / Gel');
      edtaTubeId = ensured.tubes[1].id;
      edtaBarcode = ensured.tubes[1].barcode;
    });

    await check('SQLite adding another serum test while SST is PENDING_DRAW merges into SAME Gel Tube when maxTestsPerTube=0', async () => {
      const tCrp = await client.testCatalog.create({
        data: { code: 'CRP', name: 'C-Reactive Protein', category: 'Immunology & Serology', sampleType: 'Serum', price: 8000 },
      });
      await client.sampleTest.create({
        data: { sampleId: sample.id, testId: tCrp.id, priceAtTime: 8000 },
      });
      const synced = await ensureSampleTubesSql(sample.id, { syncNewTests: true });
      assert.ok(synced);
      assert.equal(synced.tubes.length, 2, 'Adding CRP must merge into the existing PENDING_DRAW SST tube, not spawn a new tube');
      assert.equal(synced.tubes[0].tests.length, 3);
    });

    await check('SQLite markTubesPrintedSql & collectAllSampleTubesSql update printCount and COLLECTED status', async () => {
      await markTubesPrintedSql([edtaTubeId]);
      const collected = await collectAllSampleTubesSql(sample.id, 'فني السحب 1');
      assert.ok(collected);
      assert.equal(collected.length, 2);
      assert.ok(collected.every((t) => t.status === 'COLLECTED' && Boolean(t.collectedAt)));
      const edta = collected.find((t) => t.id === edtaTubeId)!;
      assert.equal(edta.printCount, 1);
      assert.ok(edta.lastPrintedAt);
    });

    await check('SQLite REJECT creates automatic RECOLLECT replacement tube with unique barcode', async () => {
      const res = await updateTubeStatusSql(edtaTubeId, {
        action: 'REJECT',
        rejectionReason: 'CLOTTED',
        createRecollection: true,
        actorName: 'د. الفاحص',
      });
      assert.ok(res);
      assert.equal(res.tube.status, 'REJECTED');
      assert.equal(res.tube.rejectionReason, 'CLOTTED');
      assert.ok(res.recollectionTube);
      assert.equal(res.recollectionTube.isRecollection, true);
      assert.equal(res.recollectionTube.parentTubeId, edtaTubeId);
      assert.equal(res.recollectionTube.barcode, '5001-3');
      assert.equal(res.recollectionTube.status, 'PENDING_DRAW');

      // Idempotency guard: re-submitting REJECT on the already-rejected tube must NOT spawn duplicate recollection tubes
      const dupRes = await updateTubeStatusSql(edtaTubeId, {
        action: 'REJECT',
        rejectionReason: 'CLOTTED',
        createRecollection: true,
        actorName: 'د. الفاحص',
      });
      assert.ok(dupRes);
      assert.equal(dupRes.tube.status, 'REJECTED');
      assert.equal(dupRes.recollectionTube?.id, res.recollectionTube.id);
      const allNow = await client.sampleTube.findMany({ where: { sampleId: sample.id } });
      assert.equal(allNow.length, 3, 'Duplicate REJECT must not create extra recollection tubes');

      edtaBarcode = res.recollectionTube.barcode;
      edtaTubeId = res.recollectionTube.id;
    });

    await check('SQLite createAliquotTubeSql appends extra tube & lookupTubeByBarcodeSql resolves exact tube', async () => {
      const aliquot = await createAliquotTubeSql(sample.id, {
        tubeCode: 'ALIQUOT',
        notes: 'Send-out reference lab',
      });
      assert.ok(aliquot);
      assert.equal(aliquot.barcode, '5001-4');

      const found = await lookupTubeByBarcodeSql(edtaBarcode);
      assert.ok(found);
      assert.equal(found.matchedBy, 'EXACT_TUBE_BARCODE');
      assert.equal(found.tube?.id, edtaTubeId);
      assert.equal(found.sample.id, sample.id);

      const queue = await listPhlebotomyQueueSql({ dateFilter: 'today', status: 'PENDING' });
      assert.ok(queue.items.some((i) => i.sampleId === sample.id && i.pendingCount >= 2));
    });

    await check('SQLite ASTM/HL7 analyzer ingest matches SampleTube barcode (5001-3) and transitions tube to IN_ANALYSIS', async () => {
      const device = await client.labDevice.create({
        data: {
          name: 'Mindray BC-30',
          brand: 'Mindray',
          model: 'BC-30',
          category: 'CHEMISTRY',
          connectionType: 'TCP_IP',
          protocol: 'HL7_V2',
          isActive: true,
          autoMatchSample: true,
        },
      });

      const ingestRes = await processDeviceIngestSql({
        deviceId: device.id,
        protocol: 'HL7_V2',
        rawPayload: `MSH|^~\\&|Mindray|Lab|Labryo|Lab|20261128170000||ORU^R01|1|P|2.3.1\rPID|1||${edtaBarcode}||Salim\rOBR|1|${edtaBarcode}|${edtaBarcode}|RUN\rOBX|1|NM|FBS^Glucose||98|mg/dL|70-110|N|||F`,
      });
      assert.equal(ingestRes.sampleMatched, true);
      assert.equal(ingestRes.appliedItems, 1);

      const refreshedTube = await client.sampleTube.findUnique({ where: { id: edtaTubeId } });
      assert.equal(refreshedTube?.status, 'IN_ANALYSIS');
    });

    await check('Option A legacy Settings hydration: untouched labs get Unified Default, explicitly customized barcode labs preserve split mode', async () => {
      const { hydrateSettingsFromRow } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');

      // 1. Existing lab that only edited labName/reportTemplate (old defaults copied into extendedJson, never touched Barcode Settings)
      const untouchedLegacy = hydrateSettingsFromRow({
        id: 'singleton',
        labName: 'مختبر الأمل',
        extendedJson: JSON.stringify({
          labName: 'مختبر الأمل',
          splitHormonesTube: true,
          separateEsrTube: false,
          barcodePrinterName: '',
          barcodeLabelSize: '50x25',
          barcodeFormat: 'SHORT_DASH',
          barcodeMaxTestsPerTube: 10,
          barcodeOffsetXMm: 0,
          barcodeOffsetYMm: 0,
          barcodePrintScale: 100,
        }),
      });
      assert.equal(untouchedLegacy.tubeGroupingMode, 'UNIFIED_BY_TUBE');
      assert.equal(untouchedLegacy.splitHormonesTube, false);
      assert.equal(untouchedLegacy.mergeSerumCompatibleIntoGel, true);
      assert.equal(untouchedLegacy.barcodeMaxTestsPerTube, 0);

      // 2. Existing lab that explicitly configured Barcode Settings (dedicated printer + splitHormonesTube=true) -> preserved!
      const customizedLegacy = hydrateSettingsFromRow({
        id: 'singleton',
        labName: 'مختبر التخصصي الكبير',
        extendedJson: JSON.stringify({
          labName: 'مختبر التخصصي الكبير',
          barcodePrinterName: 'Xprinter XP-365B',
          splitHormonesTube: true,
          barcodeMaxTestsPerTube: 10,
        }),
      });
      assert.equal(customizedLegacy.tubeGroupingMode, 'SPLIT_BY_SECTION');
      assert.equal(customizedLegacy.splitHormonesTube, true);
      assert.equal(customizedLegacy.barcodeMaxTestsPerTube, 10);

      // 3. Explicit tubeGroupingMode saved via new UI is always honored verbatim even with default printer
      const explicitSplit = hydrateSettingsFromRow({
        id: 'singleton',
        labName: 'مختبر',
        extendedJson: JSON.stringify({
          tubeGroupingMode: 'SPLIT_BY_SECTION',
          splitHormonesTube: true,
          barcodePrinterName: '',
          barcodeMaxTestsPerTube: 12,
        }),
      });
      assert.equal(explicitSplit.tubeGroupingMode, 'SPLIT_BY_SECTION');
      assert.equal(explicitSplit.splitHormonesTube, true);
      assert.equal(explicitSplit.barcodeMaxTestsPerTube, 12);

      const resolvedOpts = resolveTubeClassificationOptionsFromSettings(untouchedLegacy);
      assert.equal(resolvedOpts.tubeGroupingMode, 'UNIFIED_BY_TUBE');
      assert.equal(resolvedOpts.splitHormonesTube, false);
      assert.equal(resolvedOpts.mergeSerumCompatibleIntoGel, true);
      assert.equal(resolvedOpts.maxTestsPerTube, 0);
    });

    await check('Thermal barcode HTML print templates anchor root at LTR top-left (0,0) with RTL inner frame and reset min-height', () => {
      const testLabelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/app/api/barcode/test-label/route.ts'),
        'utf8'
      );
      assert.ok(testLabelSrc.includes('<html lang="ar" dir="ltr">'), 'test-label root html must be dir="ltr" to prevent right-edge A4 shift');
      assert.ok(testLabelSrc.includes('<div class="frame" dir="rtl">'), 'test-label inner frame must preserve RTL Arabic layout');
      assert.ok(testLabelSrc.includes('direction: ltr !important;'), 'test-label @media print must enforce LTR origin');
      assert.ok(testLabelSrc.includes('transform-origin: top center;'), 'test-label must anchor scale transform at top center to protect bottom edge');
      assert.ok(testLabelSrc.includes('.mid-name'), 'test-label patient name must prevent 2-line wrap on narrow labels');
      assert.ok(testLabelSrc.includes('barcodePrintScale'), 'test-label must support barcodePrintScale calibration');

      const sampleBarcodeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/app/api/samples/[id]/barcode/route.ts'),
        'utf8'
      );
      assert.ok(sampleBarcodeSrc.includes('min-height: 0 !important;'), 'sample barcode @media print must reset body min-height: 100vh');
      assert.ok(sampleBarcodeSrc.includes('direction: ltr !important;'), 'sample barcode @media print must anchor root at LTR top-left');
      assert.ok(sampleBarcodeSrc.includes('<div class="label-inner" dir="rtl">'), 'sample barcode inner label must preserve RTL Arabic layout');
      assert.ok(sampleBarcodeSrc.includes('transform-origin: top center;'), 'sample barcode must anchor scale transform at top center');
      assert.ok(sampleBarcodeSrc.includes('barcodePrintScale'), 'sample barcode must support barcodePrintScale calibration');

      const panelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/features/barcode-labels/ui/BarcodeSettingsPanel.tsx'),
        'utf8'
      );
      assert.ok(panelSrc.includes('handleTestPrint(false)'), 'BarcodeSettingsPanel must expose interactive system print dialog fallback');
      assert.ok(panelSrc.includes('barcodePrintScale'), 'BarcodeSettingsPanel must persist barcodePrintScale calibration setting');
      assert.ok(panelSrc.includes('offsetYDraft'), 'BarcodeSettingsPanel must allow typing negative/decimal Y offsets cleanly');
      assert.ok(panelSrc.includes('widthDraft') && panelSrc.includes('heightDraft'), 'BarcodeSettingsPanel must allow typing custom width/height freely without premature clamping');
      assert.ok(panelSrc.includes('lastSyncedRevRef'), 'BarcodeSettingsPanel must resync state when labProfile hydrates from server');
    });

    await check('End-to-end SQLite persistence & real route rendering verify custom height, X/Y offset, and scale actually take effect', async () => {
      const { updateSettingsSql, getSettingsSql } = await import('../../apps/web/src/lib/repos');
      const { buildSampleBarcodeUrl } = await import('../../apps/web/src/features/barcode-labels/api/barcodeApi');
      const { GET: getTestLabel } = await import('../../apps/web/src/app/api/barcode/test-label/route');
      const { GET: getSampleBarcode } = await import('../../apps/web/src/app/api/samples/[id]/barcode/route');

      await updateSettingsSql({
        barcodeLabelSize: 'custom',
        barcodeLabelWidthMm: 45,
        barcodeLabelHeightMm: 22,
        barcodeOffsetXMm: -1.5,
        barcodeOffsetYMm: -2,
        barcodePrintScale: 85,
      });

      const saved = await getSettingsSql();
      assert.equal(saved.barcodeLabelSize, 'custom');
      assert.equal(saved.barcodeLabelWidthMm, 45);
      assert.equal(saved.barcodeLabelHeightMm, 22);
      assert.equal(saved.barcodeOffsetXMm, -1.5);
      assert.equal(saved.barcodeOffsetYMm, -2);
      assert.equal(saved.barcodePrintScale, 85);

      // URL builder must carry exact saved width, height, offsets, and scale
      const builtUrl = buildSampleBarcodeUrl({ sampleId: sample.id, labProfile: saved });
      assert.ok(builtUrl.includes('widthMm=45'), `Expected widthMm=45 in ${builtUrl}`);
      assert.ok(builtUrl.includes('heightMm=22'), `Expected heightMm=22 in ${builtUrl}`);
      assert.ok(builtUrl.includes('offsetXMm=-1.5'), `Expected offsetXMm=-1.5 in ${builtUrl}`);
      assert.ok(builtUrl.includes('offsetYMm=-2'), `Expected offsetYMm=-2 in ${builtUrl}`);
      assert.ok(builtUrl.includes('scale=85'), `Expected scale=85 in ${builtUrl}`);

      // Real test-label route with NO query params must read persisted custom dims/offset/scale from SQLite
      const testLabelRes = await getTestLabel(new Request('http://127.0.0.1:8080/api/barcode/test-label'));
      assert.equal(testLabelRes.status, 200);
      const testHtml = await testLabelRes.text();
      assert.ok(testHtml.includes('@page { size: 45mm 22mm; margin: 0; }'), 'test-label must apply saved 45x22mm @page size');
      assert.ok(testHtml.includes('padding: 0.2mm 2.9mm 4.3mm 0.3mm;'), 'test-label must shift padding UP/LEFT for X=-1.5, Y=-2');
      assert.ok(testHtml.includes('scale(0.85)'), 'test-label must apply saved 85% scale');
      assert.ok(testHtml.includes('45x22mm · 85%'), 'test-label footer must reflect saved 45x22mm · 85%');

      // Real sample barcode route with NO query params must also apply persisted custom dims/offset/scale
      const sampleRes = await getSampleBarcode(
        new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/barcode`),
        { params: { id: sample.id } }
      );
      assert.equal(sampleRes.status, 200);
      const sampleHtml = await sampleRes.text();
      assert.ok(sampleHtml.includes('size: 45mm 22mm;'), 'sample barcode must apply saved 45x22mm @page size');
      assert.ok(sampleHtml.includes('padding: 0.2mm 2.9mm 4.3mm 0.3mm;'), 'sample barcode must shift padding UP/LEFT for X=-1.5, Y=-2');
      assert.ok(sampleHtml.includes('scale(0.85)'), 'sample barcode must apply saved 85% scale');

      // Positive offset & taller preset override via query params must shift DOWN/RIGHT cleanly
      const shiftedDownRes = await getTestLabel(
        new Request('http://127.0.0.1:8080/api/barcode/test-label?widthMm=50&heightMm=30&offsetXMm=2&offsetYMm=1.5&scale=95')
      );
      const shiftedDownHtml = await shiftedDownRes.text();
      assert.ok(shiftedDownHtml.includes('@page { size: 50mm 30mm; margin: 0; }'), 'query heightMm=30 must override saved height');
      assert.ok(shiftedDownHtml.includes('padding: 2.5mm 0.3mm 0.9mm 3.5mm;'), 'positive X=+2, Y=+1.5 must shift padding DOWN/RIGHT');
      assert.ok(shiftedDownHtml.includes('scale(0.95)'), 'query scale=95 must apply scale(0.95)');
    });

    await check('Extended universal barcode printer settings: presets, rotation geometry, driver modes, per-workstation override & analyzer readability', async () => {
      const { updateSettingsSql, getSettingsSql } = await import('../../apps/web/src/lib/repos');
      const {
        BARCODE_PRINTER_QUICK_PRESETS,
        applyBarcodeQueryOverrides,
        formatBarcodeTimestamp,
        formatBarcodeTubeTag,
        readBarcodeAdvancedConfig,
        resolveBarcodePhysicalGeometry,
        resolveEffectiveBarcodeProfile,
      } = await import('../../apps/web/src/lib/barcodeConfig');
      const { GET: getTestLabel } = await import('../../apps/web/src/app/api/barcode/test-label/route');
      const { GET: getSampleBarcode } = await import('../../apps/web/src/app/api/samples/[id]/barcode/route');

      // 1. Extended presets & custom bounds (20..110mm x 15..110mm)
      assert.deepEqual(resolveBarcodeLabelDimensions({ barcodeLabelSize: '30x20' }), {
        preset: '30x20',
        widthMm: 30,
        heightMm: 20,
      });
      assert.deepEqual(resolveBarcodeLabelDimensions({ barcodeLabelSize: '25x50' }), {
        preset: '25x50',
        widthMm: 25,
        heightMm: 50,
      });
      assert.deepEqual(
        resolveBarcodeLabelDimensions({
          barcodeLabelSize: 'custom',
          barcodeLabelWidthMm: 22,
          barcodeLabelHeightMm: 95,
        }),
        { preset: 'custom', widthMm: 22, heightMm: 95 }
      );
      assert.ok(BARCODE_PRINTER_QUICK_PRESETS.length >= 5, 'Must expose quick printer/analyzer presets');

      // 2. Physical rotation geometry across wide & vertical rolls
      assert.deepEqual(resolveBarcodePhysicalGeometry(50, 25, 0), {
        pageWidthMm: 50,
        pageHeightMm: 25,
        contentWidthMm: 50,
        contentHeightMm: 25,
        isQuarterTurn: false,
      });
      assert.deepEqual(resolveBarcodePhysicalGeometry(50, 25, 90), {
        pageWidthMm: 25,
        pageHeightMm: 50,
        contentWidthMm: 50,
        contentHeightMm: 25,
        isQuarterTurn: true,
      });
      assert.deepEqual(resolveBarcodePhysicalGeometry(25, 50, 90), {
        pageWidthMm: 25,
        pageHeightMm: 50,
        contentWidthMm: 50,
        contentHeightMm: 25,
        isQuarterTurn: true,
      });
      assert.deepEqual(resolveBarcodePhysicalGeometry(50, 25, 180), {
        pageWidthMm: 50,
        pageHeightMm: 25,
        contentWidthMm: 50,
        contentHeightMm: 25,
        isQuarterTurn: false,
      });

      // 3. Tube tag language & timestamp formatting helpers
      assert.equal(formatBarcodeTubeTag('بنفسجي EDTA', 'EDTA', 'EDTA Tube', 'EN'), 'EDTA');
      assert.equal(formatBarcodeTubeTag('بنفسجي', 'EDTA', 'EDTA Tube', 'BOTH'), 'بنفسجي · EDTA');
      assert.equal(formatBarcodeTimestamp('28/12/26', '22:15', 'DATE_ONLY'), '28/12/26');
      assert.equal(formatBarcodeTimestamp('28/12/26', '22:15', 'TIME_ONLY'), '22:15');
      assert.equal(formatBarcodeTimestamp('28/12/26', '22:15', 'NONE'), '');

      // 4. SQLite persistence, clamping & per-workstation override isolation
      await updateSettingsSql({
        barcodeLabelSize: '50x25',
        barcodeLabelWidthMm: 50,
        barcodeLabelHeightMm: 25,
        barcodeOffsetXMm: 0,
        barcodeOffsetYMm: 0,
        barcodePrintScale: 100,
        barcodeRotationDeg: 90,
        barcodeDriverMode: 'USE_DRIVER_DEFAULTS',
        barcodePrintMode: 'SYSTEM_DIALOG',
        barcodeLayoutStyle: 'ANALYZER_FIRST',
        barcodeBarHeightMode: 'TALL',
        barcodeQuietZoneMode: 'WIDE',
        barcodeHighContrast: true,
        barcodeFontScale: 135, // clamps to 120
        barcodeShowHumanText: false,
        barcodeTubeTagLang: 'EN',
        barcodeTimeFormat: 'DATE_ONLY',
        printerPrefs: {
          'ws-phleb-2': {
            barcodePrinterName: 'LABEL 8',
            barcodeLocalOverrideEnabled: true,
            barcodeLabelSize: '40x30',
            barcodeRotationDeg: 270,
            barcodeDriverMode: 'FORCE_LANDSCAPE',
            barcodePrintMode: 'SILENT',
            barcodeOffsetXMm: 1.5,
            barcodeOffsetYMm: -1,
            barcodePrintScale: 90,
          },
        },
      } as any);

      const persisted = await getSettingsSql();
      assert.equal(persisted.barcodeRotationDeg, 90);
      assert.equal(persisted.barcodeDriverMode, 'USE_DRIVER_DEFAULTS');
      assert.equal(persisted.barcodePrintMode, 'SYSTEM_DIALOG');
      assert.equal(persisted.barcodeLayoutStyle, 'ANALYZER_FIRST');
      assert.equal(persisted.barcodeBarHeightMode, 'TALL');
      assert.equal(persisted.barcodeQuietZoneMode, 'WIDE');
      assert.equal(persisted.barcodeHighContrast, true);
      assert.equal(persisted.barcodeFontScale, 120);
      assert.equal(persisted.barcodeShowHumanText, false);
      assert.equal(persisted.barcodeTubeTagLang, 'EN');
      assert.equal(persisted.barcodeTimeFormat, 'DATE_ONLY');
      assert.equal(persisted.barcodeShowTime, true);

      // Workstation ws-phleb-2 gets local override; ws-reception-1 keeps global lab settings
      const localEff = resolveEffectiveBarcodeProfile(persisted, 'ws-phleb-2');
      assert.equal(localEff.barcodePrinterName, 'LABEL 8');
      assert.equal(localEff.barcodeLocalOverrideEnabled, true);
      assert.equal(localEff.barcodeLabelWidthMm, 40);
      assert.equal(localEff.barcodeLabelHeightMm, 30);
      assert.equal(localEff.barcodeRotationDeg, 270);
      assert.equal(localEff.barcodeDriverMode, 'FORCE_LANDSCAPE');
      assert.equal(localEff.barcodePrintMode, 'SILENT');
      assert.equal(localEff.barcodeOffsetXMm, 1.5);
      assert.equal(localEff.barcodePrintScale, 90);

      const globalEff = resolveEffectiveBarcodeProfile(persisted, 'ws-reception-1');
      assert.equal(globalEff.barcodeLocalOverrideEnabled, false);
      assert.equal(globalEff.barcodeLabelWidthMm, 50);
      assert.equal(globalEff.barcodeLabelHeightMm, 25);
      assert.equal(globalEff.barcodeRotationDeg, 90);
      assert.equal(globalEff.barcodeDriverMode, 'USE_DRIVER_DEFAULTS');

      // Query overrides
      const qOv = applyBarcodeQueryOverrides(
        readBarcodeAdvancedConfig(persisted),
        new URLSearchParams('rotation=180&driverMode=AUTO_EXACT&layout=LARGE_PATIENT&showHumanText=1&tubeTagLang=BOTH')
      );
      assert.equal(qOv.barcodeRotationDeg, 180);
      assert.equal(qOv.barcodeDriverMode, 'AUTO_EXACT');
      assert.equal(qOv.barcodeLayoutStyle, 'LARGE_PATIENT');
      assert.equal(qOv.barcodeShowHumanText, true);
      assert.equal(qOv.barcodeTubeTagLang, 'BOTH');

      // 5. Real test-label & sample barcode HTML verify rotation, USE_DRIVER_DEFAULTS, ANALYZER_FIRST, EN tag & hidden text
      const testRes = await getTestLabel(new Request('http://127.0.0.1:8080/api/barcode/test-label'));
      assert.equal(testRes.status, 200);
      const testHtmlAdv = await testRes.text();
      assert.ok(testHtmlAdv.includes('@page { margin: 0; }'), 'USE_DRIVER_DEFAULTS must omit forced @page size');
      assert.ok(testHtmlAdv.includes('rotate(90deg)'), '90° rotation must emit CSS rotate(90deg)');
      assert.ok(testHtmlAdv.includes('<span class="tag">EDTA</span>'), 'EN tubeTagLang must render English tube tag');
      assert.ok(!testHtmlAdv.includes('<div class="bc-txt">'), 'showHumanText=false must omit human barcode caption');
      assert.ok(
        testHtmlAdv.indexOf('<div class="bc">') < testHtmlAdv.indexOf('<div class="mid">'),
        'ANALYZER_FIRST layout must render barcode above patient row'
      );

      const sampleAdvRes = await getSampleBarcode(
        new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/barcode?driverMode=AUTO_EXACT&rotation=90`),
        { params: Promise.resolve({ id: sample.id }) }
      );
      assert.equal(sampleAdvRes.status, 200);
      const sampleAdvHtml = await sampleAdvRes.text();
      assert.ok(sampleAdvHtml.includes('@page { size: 25mm 50mm; margin: 0; }'), '90° rotation on 50x25 must swap @page to 25mm 50mm');
      assert.ok(sampleAdvHtml.includes('rotate(90deg)'), 'sample barcode must emit rotate(90deg) wrapper');
      assert.ok(!sampleAdvHtml.includes('<div class="barcode-text">'), 'showHumanText=false must omit barcode text on sample labels');
      assert.ok(
        sampleAdvHtml.indexOf('<div class="barcode-row">') < sampleAdvHtml.indexOf('<div class="patient-row">'),
        'ANALYZER_FIRST layout must place barcode row before patient row on sample labels'
      );
    });

    await check('Desktop printer inspection & Windows settings helpers (printHelper.ts + BarcodeSettingsPanel.tsx) work in Electron and degrade cleanly in browser', async () => {
      const {
        isDesktopPrinterToolsAvailable,
        inspectDesktopPrinter,
        openDesktopPrinterSettings,
      } = await import('../../apps/web/src/lib/printHelper');

      const origWindow = (globalThis as any).window;
      try {
        // 1. Browser fallback (no electronDesktop bridge)
        (globalThis as any).window = {};
        assert.equal(isDesktopPrinterToolsAvailable(), false);
        const browserInspect = await inspectDesktopPrinter('LABEL 8');
        assert.equal(browserInspect.success, false);
        assert.equal(browserInspect.mode, 'unsupported');
        const browserOpen = await openDesktopPrinterSettings({ deviceName: 'LABEL 8', mode: 'properties' });
        assert.equal(browserOpen.success, false);
        assert.equal(browserOpen.mode, 'unsupported');

        // 2. Electron desktop bridge available
        const receivedCalls: Array<{ fn: string; arg: any }> = [];
        (globalThis as any).window = {
          electronDesktop: {
            inspectPrinter: async (arg: any) => {
              receivedCalls.push({ fn: 'inspectPrinter', arg });
              return {
                success: true,
                printerName: 'LABEL 8',
                paperName: '50mm x 30mm',
                paperWidthMm: 50,
                paperHeightMm: 30,
                landscape: false,
                dpiX: 203,
                dpiY: 203,
                hardMarginXMm: 0,
                hardMarginYMm: 0,
              };
            },
            openPrinterSettings: async (arg: any) => {
              receivedCalls.push({ fn: 'openPrinterSettings', arg });
              return {
                success: true,
                printerName: 'LABEL 8',
                mode: arg.mode,
              };
            },
          },
        };
        assert.equal(isDesktopPrinterToolsAvailable(), true);
        const deskInspect = await inspectDesktopPrinter('  LABEL 8  ');
        assert.equal(deskInspect.success, true);
        assert.equal(deskInspect.mode, 'electron-desktop');
        assert.equal(deskInspect.paperWidthMm, 50);
        assert.equal(deskInspect.paperHeightMm, 30);
        assert.equal(deskInspect.dpiX, 203);

        const deskOpen = await openDesktopPrinterSettings({ deviceName: 'LABEL 8', mode: 'properties' });
        assert.equal(deskOpen.success, true);
        assert.equal(deskOpen.mode, 'electron-desktop');
        assert.equal(deskOpen.settingsMode, 'properties');
        assert.deepEqual(receivedCalls, [
          { fn: 'inspectPrinter', arg: { deviceName: 'LABEL 8' } },
          { fn: 'openPrinterSettings', arg: { deviceName: 'LABEL 8', mode: 'properties' } },
        ]);
      } finally {
        if (origWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = origWindow;
      }

      const panelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/features/barcode-labels/ui/BarcodeSettingsPanel.tsx'),
        'utf8'
      );
      assert.ok(panelSrc.includes('inspectDesktopPrinter'), 'BarcodeSettingsPanel must wire inspectDesktopPrinter');
      assert.ok(panelSrc.includes('openDesktopPrinterSettings'), 'BarcodeSettingsPanel must wire openDesktopPrinterSettings');
      assert.ok(panelSrc.includes('أدوات فحص وضبط طابعة ويندوز السريعة'), 'BarcodeSettingsPanel must render Windows printer diagnostics strip');
      assert.ok(panelSrc.includes("alignItems: 'end'"), 'BarcodeSettingsPanel must align orientation/driver/print controls neatly on baseline');
    });
  } finally {
    process.env.DATABASE_URL = prevDbUrl;
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n✅ Tube Barcode System Suite: ${passed}/${passed} PASS\n`);
}

runTests().catch((err) => {
  console.error('❌ Tube Barcode System test failed:', err);
  process.exit(1);
});
