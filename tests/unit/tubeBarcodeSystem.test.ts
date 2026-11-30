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

  await check('Auto-splits tube when tests exceed maxTestsPerTube', () => {
    const manyChem = Array.from({ length: 13 }, (_, idx) => ({
      testId: `chem-${idx + 1}`,
      code: `CHEM${idx + 1}`,
      name: `Chemistry ${idx + 1}`,
      category: 'Biochemistry',
    }));
    const planned = partitionSampleTestsToTubes(manyChem, { maxTestsPerTube: 10 });
    assert.equal(planned.length, 2);
    assert.equal(planned[0].tests.length + planned[1].tests.length, 13);
    assert.match(planned[0].departmentName, /\(1\/2\)/);
    assert.match(planned[1].departmentName, /\(2\/2\)/);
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

  await check('deriveTubeBadges matches unified domain tube partitions', () => {
    const badges = deriveTubeBadges([
      { id: '1', code: 'CBC', name: 'CBC', category: 'Hematology', price: 5000 },
      { id: '2', code: 'FBS', name: 'FBS', category: 'Biochemistry', price: 5000 },
      { id: '3', code: 'TSH', name: 'TSH', category: 'Hormones', price: 10000 },
      { id: '4', code: 'GUE', name: 'GUE', category: 'Urinalysis', price: 5000 },
    ] as any);
    assert.deepEqual(
      badges.map((b) => b.id),
      ['sst', 'sst_hormones', 'edta', 'urine']
    );
  });

  // 3. Isolated SQLite Integration: SampleTube persistence, lifecycle, recollection, aliquot, lookup, & ASTM/HL7 ingest
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-tube-barcode-test-'));
  const dbPath = path.join(tmpDir, 'test_tubes.db');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=15000`;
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

    await check('SQLite ensureSampleTubesSql generates 3 unique CLSI-ordered tubes (SST, SST_HORMONES, EDTA)', async () => {
      const ensured = await ensureSampleTubesSql(sample.id);
      assert.ok(ensured);
      assert.equal(ensured.tubes.length, 3);
      assert.deepEqual(
        ensured.tubes.map((t) => t.tubeCode),
        ['SST', 'SST_HORMONES', 'EDTA']
      );
      assert.deepEqual(
        ensured.tubes.map((t) => t.barcode),
        ['5001-1', '5001-2', '5001-3']
      );
      edtaTubeId = ensured.tubes[2].id;
      edtaBarcode = ensured.tubes[2].barcode;
    });

    await check('SQLite markTubesPrintedSql & collectAllSampleTubesSql update printCount and COLLECTED status', async () => {
      await markTubesPrintedSql([edtaTubeId]);
      const collected = await collectAllSampleTubesSql(sample.id, 'فني السحب 1');
      assert.ok(collected);
      assert.equal(collected.length, 3);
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
      assert.equal(res.recollectionTube.barcode, '5001-4');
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
      assert.equal(allNow.length, 4, 'Duplicate REJECT must not create extra recollection tubes');

      edtaBarcode = res.recollectionTube.barcode;
      edtaTubeId = res.recollectionTube.id;
    });

    await check('SQLite createAliquotTubeSql appends extra tube & lookupTubeByBarcodeSql resolves exact tube', async () => {
      const aliquot = await createAliquotTubeSql(sample.id, {
        tubeCode: 'ALIQUOT',
        notes: 'Send-out reference lab',
      });
      assert.ok(aliquot);
      assert.equal(aliquot.barcode, '5001-5');

      const found = await lookupTubeByBarcodeSql(edtaBarcode);
      assert.ok(found);
      assert.equal(found.matchedBy, 'EXACT_TUBE_BARCODE');
      assert.equal(found.tube?.id, edtaTubeId);
      assert.equal(found.sample.id, sample.id);

      const queue = await listPhlebotomyQueueSql({ dateFilter: 'today', status: 'PENDING' });
      assert.ok(queue.items.some((i) => i.sampleId === sample.id && i.pendingCount >= 2));
    });

    await check('SQLite ASTM/HL7 analyzer ingest matches SampleTube barcode (5001-4) and transitions tube to IN_ANALYSIS', async () => {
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
        rawPayload: `MSH|^~\\&|Mindray|Lab|Labryo|Lab|20261128170000||ORU^R01|1|P|2.3.1\rPID|1||5001-4||Salim\rOBR|1|${edtaBarcode}|${edtaBarcode}|RUN\rOBX|1|NM|FBS^Glucose||98|mg/dL|70-110|N|||F`,
      });
      assert.equal(ingestRes.sampleMatched, true);
      assert.equal(ingestRes.appliedItems, 1);

      const refreshedTube = await client.sampleTube.findUnique({ where: { id: edtaTubeId } });
      assert.equal(refreshedTube?.status, 'IN_ANALYSIS');
    });

    await check('Thermal barcode HTML print templates anchor root at LTR top-left (0,0) with RTL inner frame and reset min-height', () => {
      const testLabelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/app/api/barcode/test-label/route.ts'),
        'utf8'
      );
      assert.ok(testLabelSrc.includes('<html lang="ar" dir="ltr">'), 'test-label root html must be dir="ltr" to prevent right-edge A4 shift');
      assert.ok(testLabelSrc.includes('<div class="frame" dir="rtl">'), 'test-label inner frame must preserve RTL Arabic layout');
      assert.ok(testLabelSrc.includes('direction: ltr !important;'), 'test-label @media print must enforce LTR origin');

      const sampleBarcodeSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/app/api/samples/[id]/barcode/route.ts'),
        'utf8'
      );
      assert.ok(sampleBarcodeSrc.includes('min-height: 0 !important;'), 'sample barcode @media print must reset body min-height: 100vh');
      assert.ok(sampleBarcodeSrc.includes('direction: ltr !important;'), 'sample barcode @media print must anchor root at LTR top-left');
      assert.ok(sampleBarcodeSrc.includes('<div class="label-inner" dir="rtl">'), 'sample barcode inner label must preserve RTL Arabic layout');

      const panelSrc = fs.readFileSync(
        path.resolve(__dirname, '../../apps/web/src/features/barcode-labels/ui/BarcodeSettingsPanel.tsx'),
        'utf8'
      );
      assert.ok(panelSrc.includes('handleTestPrint(false)'), 'BarcodeSettingsPanel must expose interactive system print dialog fallback');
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
