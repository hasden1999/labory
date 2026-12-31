import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';
import { DEVICE_PRESETS } from '../../apps/web/src/lib/devicePresets';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-device-fixes-'));
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDeviceSecret = process.env.LABRYO_DEVICE_SECRET;
  const prevBridgeSecret = process.env.LABRYO_BRIDGE_SECRET;
  const prevProxyKey = process.env.LABRYO_PEER_HMAC_KEY;
  const prevProxyActive = process.env.LABRYO_TRUSTED_PROXY_ACTIVE;

  process.env.LABRYO_DATA_DIR = dir;
  process.env.DATABASE_URL = prepareSqliteFixture(path.join(dir, 'test.db'));

  execFileSync(
    process.execPath,
    [
      require.resolve('prisma/build/index.js'),
      'db',
      'push',
      '--schema',
      'apps/web/prisma/schema.prisma',
      '--skip-generate',
    ],
    { windowsHide: true }
  );

  const repo = await import('../../apps/web/src/lib/repos');
  const { GET: getDevicesRoute } = await import('../../apps/web/src/app/api/devices/route');
  const { GET: getSamplesRoute } = await import('../../apps/web/src/app/api/samples/route');
  const { signTrustedPeerHeadersSync } = await import('../../apps/web/src/lib/trustedPeerIpNode');
  const db = await repo.ensureDbReady();

  try {
    // =========================================================================
    // 1) Preset default ports & Mindray BS-230 catalog integrity
    // =========================================================================
    const catalogCodes = new Set(INITIAL_TESTS_CATALOG.map((t) => String(t.code || '').toUpperCase()));
    for (const presetId of ['mindray_bs200', 'snibe_maglumi', 'snibe_maglumi_x3', 'generic_hl7_tcp']) {
      const preset = DEVICE_PRESETS.find((p) => p.id === presetId);
      assert.ok(preset, `Preset ${presetId} must exist`);
      assert.equal(preset.connectionType, 'TCP_IP', `${presetId} must remain TCP_IP`);
      assert.equal(preset.defaultPort, 5000, `${presetId} defaultPort must be 5000 (Labryo TCP listener)`);
    }

    const bsPreset = DEVICE_PRESETS.find((p) => p.id === 'mindray_bs200')!;
    assert.match(bsPreset.model, /BS-230/i);
    assert.ok(
      !bsPreset.defaultMappings.some((m) => m.deviceTestCode.toUpperCase() === 'HB-2'),
      'Hb-2 (HbA1c channel) must NEVER be mapped to CBC HB'
    );
    for (const m of bsPreset.defaultMappings) {
      assert.ok(
        catalogCodes.has(m.testCatalogCode.toUpperCase()),
        `BS-230 preset mapping ${m.deviceTestCode} -> ${m.testCatalogCode} must exist in INITIAL_TESTS_CATALOG`
      );
    }

    // Seed required catalog rows in isolated test DB
    const testSeedRows = [
      { id: 't-cbc', code: 'CBC', name: 'Complete Blood Count (CBC)', category: 'Hematology', price: 10000 },
      { id: 't-hb', code: 'HB', name: 'Hemoglobin (Hb)', category: 'Hematology', price: 3000 },
      { id: 't-plt', code: 'PLT', name: 'Platelet Count', category: 'Hematology', price: 3000 },
      { id: 't-tsh', code: 'TSH', name: 'TSH', category: 'Hormones', price: 15000 },
      { id: 't-fbs', code: 'FBS', name: 'Fasting Blood Sugar (FBS)', category: 'Chemistry', price: 3000 },
      { id: 't-crpq', code: 'CRP-Q', name: 'CRP Quantitative', category: 'Chemistry', price: 8000 },
      { id: 't-creat', code: 'CREAT', name: 'Serum Creatinine', category: 'Chemistry', price: 4000 },
      { id: 't-tsb', code: 'TSB', name: 'Total Bilirubin (TSB)', category: 'Chemistry', price: 4000 },
      { id: 't-dbil', code: 'DIR-BIL', name: 'Direct Bilirubin', category: 'Chemistry', price: 4000 },
      { id: 't-alb', code: 'ALB', name: 'Albumin', category: 'Chemistry', price: 4000 },
      { id: 't-mg', code: 'MG', name: 'Magnesium', category: 'Chemistry', price: 5000 },
      { id: 't-amy', code: 'AMY', name: 'Amylase', category: 'Chemistry', price: 6000 },
      { id: 't-fer', code: 'FER', name: 'Serum Ferritin', category: 'Chemistry', price: 12000 },
      { id: 't-k', code: 'K', name: 'Potassium (K)', category: 'Electrolytes', price: 5000 },
      { id: 't-zinc', code: 'ZINC', name: 'Serum Zinc', category: 'Chemistry', price: 10000 },
    ];
    await db.testCatalog.createMany({ data: testSeedRows });

    // Create Mindray BC-5000 device (TCP_CLIENT 5100) via createDeviceSql
    const bc5000Preset = DEVICE_PRESETS.find((p) => p.id === 'mindray_bc5000')!;
    const bc5000 = await repo.createDeviceSql({
      name: 'Mindray BC-5000',
      brand: 'Mindray',
      model: bc5000Preset.model,
      category: 'CBC',
      connectionType: 'TCP_CLIENT',
      protocol: 'HL7_V2',
      ipAddress: '192.168.0.51',
      port: 5100,
      isActive: true,
      mappings: bc5000Preset.defaultMappings,
    });

    // =========================================================================
    // 2) MULTI_USER mode: Device Bridge loopback auth with LABRYO_DEVICE_SECRET
    // =========================================================================
    await repo.updateSettingsSql({ authMode: 'MULTI_USER', lockReportsAfterPrint: true });
    const deviceSecret = 'a'.repeat(64);
    const legacyBridgeSecret = 'b'.repeat(64);
    const proxySecret = 'c'.repeat(64);
    process.env.LABRYO_DEVICE_SECRET = deviceSecret;
    delete process.env.LABRYO_BRIDGE_SECRET;
    process.env.LABRYO_PEER_HMAC_KEY = proxySecret;
    process.env.LABRYO_TRUSTED_PROXY_ACTIVE = '1';

    const peerHeaders = (ip: string) => signTrustedPeerHeadersSync(ip, proxySecret) || {};

    // 2a. Valid loopback + LABRYO_DEVICE_SECRET -> 200 OK with live SQLite devices
    const okReq = new NextRequest('http://127.0.0.1:8080/api/devices?bridge=1', {
      headers: {
        ...peerHeaders('127.0.0.1'),
        'x-labryo-bridge-secret': deviceSecret,
      },
    });
    const okRes = await getDevicesRoute(okReq);
    assert.equal(okRes.status, 200, 'MULTI_USER /api/devices?bridge=1 must accept LABRYO_DEVICE_SECRET on loopback');
    const okBody = await okRes.json();
    assert.ok(
      okBody.devices.some((d: any) => d.ipAddress === '192.168.0.51' && Number(d.port) === 5100),
      'Bridge must read live SQLite device 192.168.0.51:5100 in MULTI_USER mode'
    );

    // 2b. Missing or wrong secret on loopback -> 401
    const noSecretRes = await getDevicesRoute(
      new NextRequest('http://127.0.0.1:8080/api/devices?bridge=1', {
        headers: peerHeaders('127.0.0.1'),
      })
    );
    assert.equal(noSecretRes.status, 401, 'Missing bridge secret in MULTI_USER must return 401');

    const badSecretRes = await getDevicesRoute(
      new NextRequest('http://127.0.0.1:8080/api/devices?bridge=1', {
        headers: {
          ...peerHeaders('127.0.0.1'),
          'x-labryo-bridge-secret': 'wrong-secret',
        },
      })
    );
    assert.equal(badSecretRes.status, 401, 'Wrong bridge secret in MULTI_USER must return 401');

    // 2c. Non-loopback peer IP WITH valid secret -> denied (401/403)
    const remoteRes = await getDevicesRoute(
      new NextRequest('http://192.168.0.1:8080/api/devices?bridge=1', {
        headers: {
          ...peerHeaders('192.168.0.100'),
          'x-labryo-bridge-secret': deviceSecret,
        },
      })
    );
    assert.ok(
      remoteRes.status === 401 || remoteRes.status === 403,
      `Non-loopback client with bridge secret must be rejected (got ${remoteRes.status})`
    );

    // 2d. Backward-compat LABRYO_BRIDGE_SECRET still works on loopback
    delete process.env.LABRYO_DEVICE_SECRET;
    process.env.LABRYO_BRIDGE_SECRET = legacyBridgeSecret;
    const legacyRes = await getDevicesRoute(
      new NextRequest('http://127.0.0.1:8080/api/devices?bridge=1', {
        headers: {
          ...peerHeaders('127.0.0.1'),
          'x-labryo-bridge-secret': legacyBridgeSecret,
        },
      })
    );
    assert.equal(legacyRes.status, 200, 'Legacy LABRYO_BRIDGE_SECRET must remain supported on loopback');

    // Switch back to SINGLE_USER for samples API cache checks below
    process.env.LABRYO_DEVICE_SECRET = deviceSecret;
    delete process.env.LABRYO_BRIDGE_SECRET;
    await repo.updateSettingsSql({ authMode: 'SINGLE_USER', lockReportsAfterPrint: true });

    const readSampleFromList = async (sampleId: string) => {
      const res = await getSamplesRoute(
        new NextRequest('http://127.0.0.1:8080/api/samples?page=1&limit=50&includeDeltaCheck=false', {
          headers: peerHeaders('127.0.0.1'),
        })
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      return (body.samples || []).find((s: any) => s.id === sampleId);
    };

    // =========================================================================
    // 3) CBC panel absorption: zero ghost PENDING HGB/PLT + lock/unmatched safety
    // =========================================================================
    // 3a. Sample with ONLY CBC ordered (unlocked) -> 0 PENDING rows + instant cache refresh
    const sCbcOnly = await repo.createSampleSql({
      patient: { name: 'Synthetic CBC Patient', age: 29, gender: 'MALE' },
      testIds: ['t-cbc'],
    });
    // Warm /api/samples cache BEFORE device sends result
    const cachedBeforeCbc = await readSampleFromList(sCbcOnly.id);
    assert.ok(!cachedBeforeCbc.tests[0].resultValue, 'Cache must initially be empty before ingest');

    const bc5000Hl7 = (sampleNum: number, msgId: string, hgb = '11.9', plt = '210') =>
      [
        `MSH|^~\\&|BC-5000|Mindray|LIS|LAB|20261230205045||ORU^R01|${msgId}|P|2.3.1||||||UNICODE`,
        `PID|1||${sampleNum}||Synthetic^Patient||19970101|M`,
        `OBR|1||${sampleNum}|00001^Automated Count^99MRC||20261230205045`,
        'OBX|1|NM|6690-2^WBC^LN||7.54|10^9/L|4.0-10.0|N|||F',
        'OBX|2|NM|789-8^RBC^LN||4.96|10^12/L|4.5-5.5|N|||F',
        `OBX|3|NM|718-7^HGB^LN||${hgb}|g/dL|12.0-16.0|L|||F`,
        'OBX|4|NM|4544-3^HCT^LN||38.1|%|36.0-48.0|N|||F',
        'OBX|5|NM|787-2^MCV^LN||78.9|fL|80.0-100.0|L|||F',
        'OBX|6|NM|785-6^MCH^LN||23.9|pg|27.0-34.0|L|||F',
        'OBX|7|NM|786-4^MCHC^LN||30.3|g/dL|32.0-36.0|L|||F',
        `OBX|8|NM|777-3^PLT^LN||${plt}|10^9/L|150-450|N|||F`,
        'OBX|9|NM|770-8^NEU%^LN||58.2|%|50.0-70.0|N|||F',
        'OBX|10|NM|736-9^LYM%^LN||31.4|%|20.0-40.0|N|||F',
        'OBX|11|NM|5905-5^MON%^LN||6.8|%|3.0-12.0|N|||F',
        'OBX|12|NM|713-8^EOS%^LN||2.9|%|0.5-5.0|N|||F',
        'OBX|13|NM|706-2^BAS%^LN||0.7|%|0.0-1.0|N|||F',
      ].join('\r');

    const cbcIngest = await repo.processDeviceIngestSql({
      apiKey: bc5000.apiKey,
      deviceId: bc5000.id,
      protocol: 'HL7_V2',
      rawPayload: bc5000Hl7(sCbcOnly.sampleNumber, 'MSG-CBC-1'),
    });
    assert.equal(cbcIngest.success, true);

    const pendingAfterCbc = await db.incomingResult.findMany({
      where: { sampleNumber: sCbcOnly.sampleNumber, status: 'PENDING' },
    });
    assert.equal(
      pendingAfterCbc.length,
      0,
      `CBC-only sample must leave 0 PENDING ghost rows (got: ${pendingAfterCbc.map((r) => r.testCode).join(',')})`
    );
    const appliedAfterCbc = await db.incomingResult.findMany({
      where: { sampleNumber: sCbcOnly.sampleNumber, status: 'APPLIED' },
    });
    assert.equal(appliedAfterCbc.length, 13, 'All 13 absorbed CBC components must be recorded as APPLIED');

    const cachedAfterCbc = await readSampleFromList(sCbcOnly.id);
    assert.equal(cachedAfterCbc.status, 'READY');
    assert.match(cachedAfterCbc.tests[0].resultValue, /MINDRAY_5PART/);
    assert.match(cachedAfterCbc.tests[0].resultValue, /HGB: 11\.9/);
    assert.match(cachedAfterCbc.tests[0].resultValue, /PLT: 210/);

    // 3b. Sample with CBC + standalone HB ordered -> BOTH updated, 0 PENDING rows
    const sCbcAndHb = await repo.createSampleSql({
      patient: { name: 'Synthetic CBC+HB Patient', age: 31, gender: 'FEMALE' },
      testIds: ['t-cbc', 't-hb'],
    });
    const cbcHbIngest = await repo.processDeviceIngestSql({
      apiKey: bc5000.apiKey,
      deviceId: bc5000.id,
      protocol: 'HL7_V2',
      rawPayload: bc5000Hl7(sCbcAndHb.sampleNumber, 'MSG-CBC-2', '12.4', '195'),
    });
    assert.equal(cbcHbIngest.success, true);
    const sCbcAndHbFresh = await repo.lookupSampleByIdOrNumber(sCbcAndHb.id);
    const hbRow = sCbcAndHbFresh.tests.find((t: any) => t.testId === 't-hb');
    const cbcRow2 = sCbcAndHbFresh.tests.find((t: any) => t.testId === 't-cbc');
    assert.equal(hbRow.resultValue, '12.4', 'Standalone HB must receive HGB value');
    assert.match(cbcRow2.resultValue, /HGB: 12\.4/, 'Composite CBC must also contain HGB value');
    assert.equal(
      await db.incomingResult.count({ where: { sampleNumber: sCbcAndHb.sampleNumber, status: 'PENDING' } }),
      0,
      'CBC+HB sample must leave 0 PENDING rows'
    );

    // 3c. Locked/printed CBC sample -> stays protected, ALL incoming rows remain PENDING
    await repo.markSamplePrintedSql(sCbcOnly.id);
    const lockedIngest = await repo.processDeviceIngestSql({
      apiKey: bc5000.apiKey,
      deviceId: bc5000.id,
      protocol: 'HL7_V2',
      rawPayload: bc5000Hl7(sCbcOnly.sampleNumber, 'MSG-CBC-LOCKED', '15.2', '333'),
    });
    assert.equal(lockedIngest.appliedItems, 0, 'Printed/locked CBC must NOT be overwritten');
    assert.ok(lockedIngest.conflictCount > 0);
    assert.equal(
      await db.incomingResult.count({ where: { sampleNumber: sCbcOnly.sampleNumber, status: 'PENDING' } }),
      13,
      'Locked CBC sample must retain all 13 conflict rows as PENDING for supervisor review'
    );

    // 3d. Sample WITHOUT CBC ordered (only TSH) -> ALL CBC rows remain PENDING
    const sNoCbc = await repo.createSampleSql({
      patient: { name: 'Synthetic TSH-only Patient', age: 40, gender: 'MALE' },
      testIds: ['t-tsh'],
    });
    await repo.processDeviceIngestSql({
      apiKey: bc5000.apiKey,
      deviceId: bc5000.id,
      protocol: 'HL7_V2',
      rawPayload: bc5000Hl7(sNoCbc.sampleNumber, 'MSG-CBC-NOCBC'),
    });
    assert.equal(
      await db.incomingResult.count({ where: { sampleNumber: sNoCbc.sampleNumber, status: 'PENDING' } }),
      13,
      'Sample without CBC ordered must leave all 13 CBC rows PENDING in unmatched inbox'
    );

    // =========================================================================
    // 4) Mindray BS-230 live assay synonyms (even with ZERO pre-saved mappings) + Hb-2 guard
    // =========================================================================
    const bs230Legacy = await db.labDevice.create({
      data: {
        id: 'dev-bs230-legacy',
        name: 'Mindray BS-230 Legacy',
        brand: 'Mindray',
        model: 'BS-230',
        category: 'CHEMISTRY',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        ipAddress: '192.168.0.52',
        port: 5000,
        apiKey: 'key-bs230-legacy',
        autoMatchSample: true,
        isActive: true,
        status: 'ONLINE',
      },
    });

    const sChem = await repo.createSampleSql({
      patient: { name: 'Synthetic BS230 Patient', age: 35, gender: 'MALE' },
      testIds: ['t-fbs', 't-crpq', 't-creat', 't-tsb', 't-dbil', 't-alb', 't-mg', 't-amy', 't-fer', 't-k', 't-zinc', 't-hb'],
    });
    // Warm /api/samples cache before BS-230 ingest
    const cachedBeforeBs = await readSampleFromList(sChem.id);
    assert.ok(!cachedBeforeBs.tests.find((t: any) => t.testId === 't-fbs').resultValue);

    const bs230Hl7 = [
      'MSH|^~\\&|BS-230|Mindray|LIS|LAB|20261230213500||ORU^R01|BS230-1|P|2.3.1||||||UNICODE',
      `PID|1||${sChem.sampleNumber}||Synthetic^Chem`,
      `OBR|1||${sChem.sampleNumber}|CHEM||20261230213500`,
      'OBX|1|NM|Glu-G^Glu-G||112|mg/dL|70-100|H|||F',
      'OBX|2|NM|CRP II^CRP II||14.5|mg/L|0-5|H|||F',
      'OBX|3|NM|CREA-S^CREA-S||0.95|mg/dL|0.6-1.2|N|||F',
      'OBX|4|NM|T-Bil-V^T-Bil-V||0.8|mg/dL|0.2-1.2|N|||F',
      'OBX|5|NM|D-Bil-V^D-Bil-V||0.2|mg/dL|0.0-0.3|N|||F',
      'OBX|6|NM|ALB II^ALB II||4.3|g/dL|3.5-5.2|N|||F',
      'OBX|7|NM|Mg II^Mg II||2.1|mg/dL|1.6-2.6|N|||F',
      'OBX|8|NM|α-AMY^α-AMY||68|U/L|28-100|N|||F',
      'OBX|9|NM|FER BIO^FER BIO||85|ng/mL|30-400|N|||F',
      'OBX|10|NM|potassium^potassium||4.2|mmol/L|3.5-5.1|N|||F',
      'OBX|11|NM|zinc^zinc||92|ug/dL|70-120|N|||F',
      'OBX|12|NM|Hb-2^Hb-2||13.1|g/dL||N|||F',
    ].join('\r');

    const bsIngest = await repo.processDeviceIngestSql({
      apiKey: bs230Legacy.apiKey,
      deviceId: bs230Legacy.id,
      protocol: 'HL7_V2',
      rawPayload: bs230Hl7,
    });
    assert.equal(bsIngest.success, true);
    assert.equal(bsIngest.appliedItems, 11, 'All 11 BS-230 clinical chemistry tests must auto-match via aliases (excluding Hb-2)');

    const cachedAfterBs = await readSampleFromList(sChem.id);
    const valById = new Map<string, any>(cachedAfterBs.tests.map((t: any) => [t.testId, t.resultValue]));
    assert.equal(valById.get('t-fbs'), '112');
    assert.equal(valById.get('t-crpq'), '14.5');
    assert.equal(valById.get('t-creat'), '0.95');
    assert.equal(valById.get('t-tsb'), '0.8');
    assert.equal(valById.get('t-dbil'), '0.2');
    assert.equal(valById.get('t-alb'), '4.3');
    assert.equal(valById.get('t-mg'), '2.1');
    assert.equal(valById.get('t-amy'), '68');
    assert.equal(valById.get('t-fer'), '85');
    assert.equal(valById.get('t-k'), '4.2');
    assert.equal(valById.get('t-zinc'), '92');
    assert.ok(!valById.get('t-hb'), 'Hb-2 must NEVER silently overwrite HB');

    const pendingBs = await db.incomingResult.findMany({
      where: { sampleNumber: sChem.sampleNumber, status: 'PENDING' },
    });
    assert.equal(pendingBs.length, 1);
    assert.equal(pendingBs[0].testCode, 'HB-2');

    console.log('PASS: deviceBridgeMultiUserAndBs230Fixes (MULTI_USER bridge secret, CBC absorbed incoming rows, cache invalidation, BS-230 aliases & preset ports)');
  } finally {
    await db.$disconnect();
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevDeviceSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
    else process.env.LABRYO_DEVICE_SECRET = prevDeviceSecret;
    if (prevBridgeSecret === undefined) delete process.env.LABRYO_BRIDGE_SECRET;
    else process.env.LABRYO_BRIDGE_SECRET = prevBridgeSecret;
    if (prevProxyKey === undefined) delete process.env.LABRYO_PEER_HMAC_KEY;
    else process.env.LABRYO_PEER_HMAC_KEY = prevProxyKey;
    if (prevProxyActive === undefined) delete process.env.LABRYO_TRUSTED_PROXY_ACTIVE;
    else process.env.LABRYO_TRUSTED_PROXY_ACTIVE = prevProxyActive;
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
