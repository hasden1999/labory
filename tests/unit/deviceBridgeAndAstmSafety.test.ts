import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  normalizeAstmTestCode,
  parseDeviceMessage,
  parseDeviceMessages,
  parseAstm1394Messages,
  parseHl7V2Messages,
} from '../../apps/web/src/lib/deviceEngine';
import { DEVICE_PRESETS } from '../../apps/web/src/lib/devicePresets';
import { INITIAL_TESTS_CATALOG } from '../../packages/data/src/index';
import {
  computeConflictBackoffMs,
  WHATSAPP_MAX_CONFLICT_RETRIES,
  WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS,
  WHATSAPP_SLOW_RECOVERY_MS,
  WHATSAPP_DIRECT_SHARE_HINT,
} from '../../apps/web/src/lib/whatsappWebEngine';

const require = createRequire(import.meta.url);
const deviceBridgeSingleton = require('../../apps/desktop/services/deviceBridgeService');
const { DeviceBridgeService } = deviceBridgeSingleton;

const STX = 0x02;
const ETX = 0x03;
const ETB = 0x17;
const ENQ = 0x05;
const ACK = 0x06;
const NAK = 0x15;
const EOT = 0x04;
const CR = 0x0d;
const LF = 0x0a;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-phase1-devices-'));
const tmpDataDir = path.join(tmpRoot, 'data');
const tmpDbPath = path.join(tmpRoot, 'test_devices.db');
fs.mkdirSync(tmpDataDir, { recursive: true });

// Provision an isolated SQLite DB before loading Prisma-backed repos/routes
const prevDbUrl = process.env.DATABASE_URL;
const prevDataDir = process.env.LABRYO_DATA_DIR;
const prevBridgeSecret = process.env.LABRYO_DEVICE_SECRET;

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

function buildAstmWireFrame(payloadStr: string, endByte: number): Buffer {
  const body = Buffer.concat([Buffer.from(payloadStr, 'utf8'), Buffer.from([endByte])]);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum = (sum + body[i]) & 0xff;
  const cs = sum.toString(16).toUpperCase().padStart(2, '0');
  return Buffer.concat([Buffer.from([STX]), body, Buffer.from(cs, 'ascii'), Buffer.from([CR, LF])]);
}

after(async () => {
  try {
    if ((global as any).__webTcpClientTimer) {
      clearInterval((global as any).__webTcpClientTimer);
      (global as any).__webTcpClientTimer = null;
    }
  } catch {}
  try {
    const prismaMod = await import('../../apps/web/src/lib/prisma');
    await prismaMod.prisma.$disconnect().catch(() => {});
  } catch {}
  try {
    const waMod = await import('../../apps/web/src/lib/whatsappWebEngine');
    waMod.whatsappWebEngine.shutdown();
  } catch {}
  if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevDbUrl;
  if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
  else process.env.LABRYO_DATA_DIR = prevDataDir;
  if (prevBridgeSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
  else process.env.LABRYO_DEVICE_SECRET = prevBridgeSecret;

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

describe('1. Multi-Patient ASTM & HL7 Clinical Safety (deviceEngine.ts)', () => {
  it('splits multi-patient ASTM batch into separate messages with zero cross-patient contamination', () => {
    const multiPatientAstm = [
      'H|\\^&|||Roche^Cobas_c311|||||||P|1394-97|20261125',
      'P|1||PAT-A||Ali^Hasan|||M',
      'O|1|1001||^^^GLU^UREA',
      'R|1|^^^GLU^Glucose|95|mg/dL||N||F',
      'R|2|^^^UREA^Urea|30|mg/dL||N||F',
      'P|2||PAT-B||Sara^Ahmed|||F',
      'O|1|1002||^^^GLU^CREA',
      'R|1|^^^GLU^Glucose|245|mg/dL||H||F',
      'R|2|^^^CREA^Creatinine|2.4|mg/dL||HH||F',
      'L|1|N',
    ].join('\r\n');

    const messages = parseDeviceMessages('ASTM_1394', multiPatientAstm);
    assert.strictEqual(messages.length, 2, 'Must emit 2 distinct patient messages');

    assert.strictEqual(messages[0].sampleNumber, 1001);
    assert.strictEqual(messages[0].patientName, 'Ali Hasan');
    assert.deepStrictEqual(
      messages[0].items.map((i) => `${i.testCode}=${i.value}`),
      ['GLU=95', 'UREA=30']
    );

    assert.strictEqual(messages[1].sampleNumber, 1002);
    assert.strictEqual(messages[1].patientName, 'Sara Ahmed');
    assert.deepStrictEqual(
      messages[1].items.map((i) => `${i.testCode}=${i.value}`),
      ['GLU=245', 'CREA=2.4']
    );

    // Backward-compatible single-message parser must NOT mix Patient A results onto Patient B's sampleNumber
    const single = parseDeviceMessage('ASTM_1394', multiPatientAstm);
    assert.strictEqual(single.sampleNumber, 1001);
    assert.strictEqual(single.items.length, 2);
  });

  it('splits multi-order ASTM batch with distinct O| sample numbers under one P|', () => {
    const multiOrderAstm = [
      'H|\\^&|||Analyzer^Chem',
      'P|1||PAT-X||Zaid',
      'O|1|2001||^^^ALT',
      'R|1|^^^ALT|22|U/L||N||F',
      'O|2|2002||^^^AST',
      'R|1|^^^AST|88|U/L||H||F',
      'L|1|N',
    ].join('\n');

    const messages = parseAstm1394Messages(multiOrderAstm);
    assert.strictEqual(messages.length, 2);
    assert.strictEqual(messages[0].sampleNumber, 2001);
    assert.deepStrictEqual(messages[0].items.map((i) => i.testCode), ['ALT']);
    assert.strictEqual(messages[1].sampleNumber, 2002);
    assert.deepStrictEqual(messages[1].items.map((i) => i.testCode), ['AST']);
  });

  it('splits multi-patient / multi-OBR HL7 v2 transmissions cleanly without mixups', () => {
    const multiPatientHl7 = [
      'MSH|^~\\&|CHEM|LAB|LIS|LAB|20261125100000||ORU^R01|MSG77|P|2.3.1',
      'PID|1||3001||Patient^One',
      'OBR|1|3001|3001|CHEM',
      'OBX|1|NM|GLU^Glucose||92|mg/dL||N|||F',
      'PID|2||3002||Patient^Two',
      'OBR|1|3002|3002|CHEM',
      'OBX|1|NM|GLU^Glucose||310|mg/dL||HH|||F',
      'OBX|2|NM|K^Potassium||5.8|mmol/L||H|||F',
    ].join('\r');

    const messages = parseHl7V2Messages(multiPatientHl7);
    assert.strictEqual(messages.length, 2);
    assert.strictEqual(messages[0].sampleNumber, 3001);
    assert.strictEqual(messages[0].patientName, 'Patient One');
    assert.deepStrictEqual(messages[0].items.map((i) => `${i.testCode}=${i.value}`), ['GLU=92']);

    assert.strictEqual(messages[1].sampleNumber, 3002);
    assert.strictEqual(messages[1].patientName, 'Patient Two');
    assert.deepStrictEqual(messages[1].items.map((i) => `${i.testCode}=${i.value}`), ['GLU=310', 'K=5.8']);
  });

  it('strips Roche cobas c501/6000 ASTM dilution suffixes and O-record rack noise without affecting ratio codes or legacy devices', () => {
    // 1. Direct helper checks — cobas numeric ACN & named dilution stripping
    assert.strictEqual(normalizeAstmTestCode('717/1'), '717');
    assert.strictEqual(normalizeAstmTestCode('114/'), '114');
    assert.strictEqual(normalizeAstmTestCode('21/not'), '21');
    assert.strictEqual(normalizeAstmTestCode('690/Inc'), '690');
    assert.strictEqual(normalizeAstmTestCode('690/Dec'), '690');
    assert.strictEqual(normalizeAstmTestCode('690/1/not'), '690');
    assert.strictEqual(normalizeAstmTestCode('989/'), '989');
    assert.strictEqual(normalizeAstmTestCode('GLUC3/1', true), 'GLUC3');
    assert.strictEqual(normalizeAstmTestCode('CREJ2/', true), 'CREJ2');
    assert.strictEqual(normalizeAstmTestCode('ALTL/Inc', true), 'ALTL');

    // 2. Regression protection: legitimate slash-containing clinical ratios MUST NEVER be altered
    assert.strictEqual(normalizeAstmTestCode('A/G', false), 'A/G');
    assert.strictEqual(normalizeAstmTestCode('A/G', true), 'A/G');
    assert.strictEqual(normalizeAstmTestCode('ALB/CR', true), 'ALB/CR');
    assert.strictEqual(normalizeAstmTestCode('PT/INR', true), 'PT/INR');
    assert.strictEqual(normalizeAstmTestCode('S/CO', true), 'S/CO');
    assert.strictEqual(normalizeAstmTestCode('WBC', false), 'WBC');
    assert.strictEqual(normalizeAstmTestCode('GLUC3/1', false), 'GLUC3/1');

    // 3. Real cobas 6000 / c501 ASTM message with O-record rack subfields + numeric ACN & named dilutions
    const cobasC501Astm = [
      'H|\\^&|||cobas6000^1|||||HOST|RSUPL^REAL|P|1|20261227120000',
      'P|1||PAT-900||Karim^Hassan|||M',
      'O|1|1042-1^0^5001^1^^S1^SC||^^^717/1\\^^^989/|R',
      'R|1|^^^717/1|95.2|mg/dL||N||F',
      'R|2|^^^114/|12.5|mg/dL||N||F',
      'R|3|^^^21/not|0.018|uIU/mL||L||F',
      'R|4|^^^690/Inc|2.4|mg/dL||H||F',
      'R|5|^^^690/1/not|2.3|mg/dL||H||F',
      'R|6|^^^989/|140|mmol/L||N||F',
      'R|7|^^^GLUC3/1|102|mg/dL||N||F',
      'R|8|^^^A/G|1.45|ratio||N||F',
      'L|1|N',
    ].join('\r\n');

    const parsed = parseAstm1394Messages(cobasC501Astm);
    assert.strictEqual(parsed.length, 1);
    assert.strictEqual(parsed[0].sampleBarcode, '1042-1', 'Must extract clean tube barcode before ^ rack subfields');
    assert.strictEqual(parsed[0].sampleNumber, 1042);
    assert.deepStrictEqual(
      parsed[0].items.map((i) => `${i.testCode}=${i.value}`),
      ['717=95.2', '114=12.5', '21=0.018', '690=2.4', '690=2.3', '989=140', 'GLUC3=102', 'A/G=1.45']
    );

    // 4. Verify roche_cobas_c501 preset & catalog integrity without disturbing legacy presets
    const c501 = DEVICE_PRESETS.find((p) => p.id === 'roche_cobas_c501');
    assert.ok(c501, 'roche_cobas_c501 preset must be registered');
    assert.strictEqual(c501.brand, 'Roche');
    assert.strictEqual(c501.category, 'CHEMISTRY');
    assert.strictEqual(c501.connectionType, 'TCP_IP');
    assert.strictEqual(c501.protocol, 'ASTM_1394');
    assert.strictEqual(c501.defaultPort, 5000);
    assert.strictEqual(c501.defaultMappings.find((m) => m.deviceTestCode === '989')?.testCatalogCode, 'NA');
    assert.strictEqual(c501.defaultMappings.find((m) => m.deviceTestCode === '990')?.testCatalogCode, 'K');
    assert.strictEqual(c501.defaultMappings.find((m) => m.deviceTestCode === '991')?.testCatalogCode, 'CL');
    assert.strictEqual(c501.defaultMappings.find((m) => m.deviceTestCode === 'GLUC3')?.testCatalogCode, 'FBS');
    assert.strictEqual(c501.defaultMappings.find((m) => m.deviceTestCode === 'CREJ2')?.testCatalogCode, 'CREAT');

    const catalogCodes = new Set(
      INITIAL_TESTS_CATALOG.map((t: any) => String(t.code || '').trim().toUpperCase()).filter(Boolean)
    );
    const missing = c501.defaultMappings
      .map((m) => m.testCatalogCode.toUpperCase())
      .filter((code) => !catalogCodes.has(code));
    assert.deepStrictEqual(missing, [], 'All roche_cobas_c501 preset catalog codes must exist in INITIAL_TESTS_CATALOG');

    // Legacy presets must remain untouched
    assert.ok(DEVICE_PRESETS.find((p) => p.id === 'roche_cobas_c111'), 'roche_cobas_c111 preset must remain intact');
    assert.ok(DEVICE_PRESETS.find((p) => p.id === 'sysmex_xp300'), 'sysmex_xp300 preset must remain intact');
  });

  it('registers Snibe MAGLUMI X3 hormone preset and parses HL7 v2.5 OUL^R22 (SPM + ACK^R22) and ASTM E1394 cleanly', async () => {
    // 1. Verify snibe_maglumi_x3 preset & catalog integrity without disturbing legacy snibe_maglumi
    const x3 = DEVICE_PRESETS.find((p) => p.id === 'snibe_maglumi_x3');
    assert.ok(x3, 'snibe_maglumi_x3 preset must be registered');
    assert.strictEqual(x3.brand, 'Snibe');
    assert.strictEqual(x3.category, 'IMMUNOLOGY');
    assert.strictEqual(x3.connectionType, 'TCP_IP');
    assert.strictEqual(x3.protocol, 'HL7_V2');
    assert.strictEqual(x3.defaultPort, 5000);
    assert.ok(x3.setupSteps && x3.setupSteps.length >= 4, 'Snibe MAGLUMI X3 must include Arabic setup steps');
    assert.ok(x3.defaultMappings.length >= 100, 'Snibe MAGLUMI X3 must include comprehensive hormone/CLIA mappings');
    assert.ok(DEVICE_PRESETS.find((p) => p.id === 'snibe_maglumi'), 'legacy snibe_maglumi preset must remain intact');

    // No duplicate deviceTestCode entries & every target catalog code exists in INITIAL_TESTS_CATALOG
    const seenDevCodes = new Set<string>();
    const dupDevCodes: string[] = [];
    const catalogCodes = new Set(
      INITIAL_TESTS_CATALOG.map((t: any) => String(t.code || '').trim().toUpperCase()).filter(Boolean)
    );
    const missingCatalogCodes: string[] = [];
    for (const m of x3.defaultMappings) {
      const devUpper = m.deviceTestCode.trim().toUpperCase();
      if (seenDevCodes.has(devUpper)) dupDevCodes.push(devUpper);
      seenDevCodes.add(devUpper);
      const targetUpper = m.testCatalogCode.trim().toUpperCase();
      if (!catalogCodes.has(targetUpper)) missingCatalogCodes.push(`${devUpper}->${targetUpper}`);
    }
    assert.deepStrictEqual(dupDevCodes, [], 'snibe_maglumi_x3 must have zero duplicate deviceTestCode entries');
    assert.deepStrictEqual(missingCatalogCodes, [], 'All snibe_maglumi_x3 mappings must exist in INITIAL_TESTS_CATALOG');
    assert.strictEqual(x3.defaultMappings.find((m) => m.deviceTestCode === 'TP')?.testCatalogCode, 'SYPH-EIA');
    assert.strictEqual(x3.defaultMappings.find((m) => m.deviceTestCode === 'TG')?.testCatalogCode, 'TGL');
    assert.strictEqual(x3.defaultMappings.find((m) => m.deviceTestCode === 'CT')?.testCatalogCode, 'CALCITONIN');

    // 2. Real Snibe MAGLUMI X3 HL7 v2.5 OUL^R22 wire format (no PID, sample ID in SPM-2, empty OBR-2/3, empty OBX-2)
    const maglumiX3Hl7 = [
      'MSH|^~\\&|MAGLUMI X3||Lis||20261228140933||OUL^R22|4|P|2.5|||NE|NE||UTF-8',
      'SPM|1|1042-1^^^A006^2||0|||||||P||||||||',
      'ORC|NW||||||0||20261228140350|||',
      'OBR|1|||FT4',
      'OBX|1||FT4||1.34|ng/dL|0.89 - 1.76|N|||F|||20261228140702||||Module1^MAGLUMI',
      'OBR|2|||TSH',
      'OBX|1||TSH||2.45|uIU/mL|0.30 - 4.50|N|||F|||20261228140812||||Module1^MAGLUMI',
      'SPM|2|1043^^^A006^3||0|||||||P||||||||',
      'ORC|NW||||||0||20261228140355|||',
      'OBR|1|||25-OH VD',
      'OBX|1||25-OH VD||18.2|ng/mL|30 - 100|L|||F|||20261228140900||||Module1^MAGLUMI',
    ].join('\r');

    const parsedX3 = parseHl7V2Messages(maglumiX3Hl7);
    assert.strictEqual(parsedX3.length, 2, 'Multi-specimen OUL^R22 must split cleanly per SPM block');
    assert.strictEqual(parsedX3[0].sampleBarcode, '1042-1');
    assert.strictEqual(parsedX3[0].sampleNumber, 1042);
    assert.strictEqual(parsedX3[0].isControlOrCalibration, undefined);
    assert.deepStrictEqual(
      parsedX3[0].items.map((i) => `${i.testCode}=${i.value}`),
      ['FT4=1.34', 'TSH=2.45']
    );
    assert.strictEqual(parsedX3[1].sampleBarcode, '1043');
    assert.strictEqual(parsedX3[1].sampleNumber, 1043);
    assert.deepStrictEqual(
      parsedX3[1].items.map((i) => `${i.testCode}=${i.value}`),
      ['25-OH VD=18.2']
    );

    // 3. Snibe MAGLUMI X3 HL7 v2.5 QC specimen (SPM-11 = Q) must be flagged as control/calibration
    const maglumiX3QcHl7 = [
      'MSH|^~\\&|MAGLUMI X3||Lis||20261228141000||OUL^R22|5|P|2.5|||NE|NE||UTF-8',
      'SPM|1|QC-LEVEL1^^^A001^1||0|||||||Q||||||||',
      'OBR|1|||TSH',
      'OBX|1||TSH||5.12|uIU/mL|4.5 - 5.8|N|||F',
    ].join('\r');
    const parsedQc = parseHl7V2Messages(maglumiX3QcHl7);
    assert.strictEqual(parsedQc[0].isControlOrCalibration, true, 'SPM-11=Q must mark message as QC/Calibration');

    // 4. Snibe MAGLUMI X3 ASTM E1394 wire format
    const maglumiX3Astm = [
      'H|\\^&|||MAGLUMI X3|||||LIS|P|E1394-97|20261228120000',
      'P|1||123456||Noor^Ali||19920101|F',
      'O|1|1042-1^1||^^^TSH|R|20261228100000',
      'R|1|^^^TSH|1.85|uIU/mL|0.35-4.94|N||F',
      'R|2|^^^AMH|3.40|ng/mL|1.0-6.8|N||F',
      'L|1|N',
    ].join('\r\n');
    const parsedAstmX3 = parseAstm1394Messages(maglumiX3Astm);
    assert.strictEqual(parsedAstmX3.length, 1);
    assert.strictEqual(parsedAstmX3[0].sampleBarcode, '1042-1');
    assert.strictEqual(parsedAstmX3[0].sampleNumber, 1042);
    assert.deepStrictEqual(
      parsedAstmX3[0].items.map((i) => `${i.testCode}=${i.value}`),
      ['TSH=1.85', 'AMH=3.40']
    );

    // 5. DeviceBridgeService must return ACK^R22 for OUL^R22 (preserving ACK^R01 for ORU^R01) and route MAGLUMI X3 cleanly
    const bridge = new DeviceBridgeService();
    const ackR22 = bridge.buildHl7Ack(maglumiX3Hl7, 'AA');
    assert.ok(ackR22.includes('||ACK^R22|4|P|2.5|'), `Expected ACK^R22 for OUL^R22, got: ${ackR22}`);
    assert.ok(ackR22.includes('MSA|AA|4|'));

    const ackR01 = bridge.buildHl7Ack(
      'MSH|^~\\&|BC-30s|Mindray|LIS|LAB|20261228120000||ORU^R01|99|P|2.3.1',
      'AA'
    );
    assert.ok(ackR01.includes('||ACK^R01|99|P|2.3.1|'), 'ORU^R01 must continue returning ACK^R01');

    bridge.cachedWebDevices = [
      { id: 'dev-mag-800', name: 'Snibe Maglumi 800', brand: 'Snibe', model: 'Maglumi 600 / 800', ipAddress: '192.168.1.60', connectionType: 'TCP_IP', protocol: 'HL7_V2', active: true },
      { id: 'dev-mag-x3', name: 'Snibe MAGLUMI X3 (Hormones & CLIA)', brand: 'Snibe', model: 'MAGLUMI X3 (Hormones & CLIA)', ipAddress: '192.168.1.60', connectionType: 'TCP_IP', protocol: 'HL7_V2', active: true },
    ];
    const resolvedX3 = await bridge.resolveInboundDevice(maglumiX3Hl7, 'HL7_V2', { remoteAddress: '192.168.1.60' });
    assert.strictEqual(resolvedX3?.id, 'dev-mag-x3', 'MAGLUMI X3 sender hint must resolve to the MAGLUMI X3 device');
  });
});

describe('2. Device Bridge ETB Continuation, DoS Caps, Polling & Local Disk Spool', () => {
  it('reassembles ASTM ETB (0x17) continuation frames directly without \\r\\n splitting or stray frame numbers', async () => {
    const bridge = new DeviceBridgeService();
    bridge.dataDir = path.join(tmpRoot, 'bridge-etb');

    const forwarded: Array<{ rawPayload: string; protocol: string; mode?: string }> = [];
    bridge.forwardToLis = async (rawPayload: string, protocol: string, _apiKey: string, extra: any = {}) => {
      forwarded.push({ rawPayload, protocol, mode: extra.mode });
      return {
        ok: true,
        statusCode: extra.mode === 'inbox' ? 201 : 200,
        data: { success: true, inboxLogId: 'inbox-etb-1', duplicate: false },
      };
    };

    const writtenBytes: number[] = [];
    const mockSocket = {
      remoteAddress: '127.0.0.1',
      write: (buf: Buffer) => writtenBytes.push(buf[0]),
      destroy: () => {},
    };
    const session = bridge.createSession('127.0.0.1:9999', 'dev-cobas', 'key-cobas', true);

    const wireStream = Buffer.concat([
      Buffer.from([ENQ]),
      buildAstmWireFrame('1H|\\^&|||Roche^Cobas_c311|||||||P|1394-97\r', ETX),
      buildAstmWireFrame('2P|1||PAT-5001||Noor^Ali\r', ETX),
      buildAstmWireFrame('3O|1|5001||^^^GLUCOSE\r', ETX),
      // Split a single long R| record across 3 frames using ETB -> ETB -> ETX
      buildAstmWireFrame('4R|1|^^^GLUCOSE^Fasting Blood ', ETB),
      buildAstmWireFrame('5Sugar|14', ETB),
      buildAstmWireFrame('62.5|mg/dL|70-110|H||F\r', ETX),
      buildAstmWireFrame('7L|1|N\r', ETX),
      Buffer.from([EOT]),
    ]);

    session.buffer = wireStream;
    await bridge.processSessionBuffer(mockSocket, session);

    assert.ok(writtenBytes.every((b) => b === ACK), 'All valid frames including ETB continuations must receive ACK');
    const inboxCall = forwarded.find((f) => f.mode === 'inbox');
    assert.ok(inboxCall, 'Must forward assembled ASTM payload to LIS inbox');
    assert.ok(
      inboxCall.rawPayload.includes('4R|1|^^^GLUCOSE^Fasting Blood Sugar|142.5|mg/dL|70-110|H||F'),
      `ETB continuation must reassemble intact single line; got:\n${inboxCall.rawPayload}`
    );

    const parsed = parseDeviceMessage('ASTM_1394', inboxCall.rawPayload);
    assert.strictEqual(parsed.sampleNumber, 5001);
    assert.strictEqual(parsed.items.length, 1);
    assert.strictEqual(parsed.items[0].testCode, 'GLUCOSE');
    assert.strictEqual(parsed.items[0].value, '142.5');
    assert.strictEqual(parsed.items[0].unit, 'mg/dL');
    assert.strictEqual(parsed.items[0].isAbnormal, true);
  });

  it('respects DEVICE_BRIDGE_ALLOW_LAN, backs off idle polling to 60s, and enforces session frame caps', async () => {
    const bridge = new DeviceBridgeService();
    const prevAllow = process.env.DEVICE_BRIDGE_ALLOW_LAN;
    const prevHost = process.env.DEVICE_BRIDGE_HOST;
    try {
      delete process.env.DEVICE_BRIDGE_ALLOW_LAN;
      delete process.env.DEVICE_BRIDGE_HOST;
      bridge.host = '127.0.0.1';
      assert.strictEqual(bridge.resolveListenHost({}), '127.0.0.1', 'Defaults to 127.0.0.1 when LAN opt-in unset');
      assert.strictEqual(
        bridge.resolveListenHost({ host: '0.0.0.0' }),
        '0.0.0.0',
        'Preserves explicit host: 0.0.0.0 passed by main.js for LAN analyzers'
      );

      process.env.DEVICE_BRIDGE_ALLOW_LAN = '0';
      assert.strictEqual(
        bridge.resolveListenHost({ host: '0.0.0.0' }),
        '127.0.0.1',
        'DEVICE_BRIDGE_ALLOW_LAN=0 strictly forces loopback binding'
      );
    } finally {
      if (prevAllow === undefined) delete process.env.DEVICE_BRIDGE_ALLOW_LAN;
      else process.env.DEVICE_BRIDGE_ALLOW_LAN = prevAllow;
      if (prevHost === undefined) delete process.env.DEVICE_BRIDGE_HOST;
      else process.env.DEVICE_BRIDGE_HOST = prevHost;
    }

    bridge.hasConfiguredTcpClients = false;
    assert.strictEqual(bridge.getNextClientPollDelayMs(), 60000, 'Idle polling must back off to 60s');
    bridge.hasConfiguredTcpClients = true;
    assert.strictEqual(bridge.getNextClientPollDelayMs(), 4000, 'Active TCP_CLIENT polling stays 4s');

    // Enforce frame cap DoS protection
    bridge.maxSessionFrames = 3;
    let destroyed = false;
    let lastByte = 0;
    const mockSock = {
      write: (b: Buffer) => { lastByte = b[0]; },
      destroy: () => { destroyed = true; },
    };
    const sess = bridge.createSession('10.0.0.9:1234', null, null, true);
    sess.buffer = Buffer.concat([
      buildAstmWireFrame('1H|\\^&|||Flood\r', ETX),
      buildAstmWireFrame('2R|1|^^^A|1\r', ETX),
      buildAstmWireFrame('3R|2|^^^B|2\r', ETX),
      buildAstmWireFrame('4R|3|^^^C|3\r', ETX),
    ]);
    await bridge.processSessionBuffer(mockSock, sess);
    assert.strictEqual(lastByte, NAK, 'Exceeding frame cap must respond with NAK');
    assert.strictEqual(destroyed, true, 'Exceeding frame cap on inbound socket must close connection');
  });

  it('spools failed packets to bounded local NDJSON file, sends x-labryo-bridge-secret, and replays when LIS recovers', async () => {
    const spoolDataDir = path.join(tmpRoot, 'bridge-spool');
    const bridge = new DeviceBridgeService();
    bridge.dataDir = spoolDataDir;
    bridge.maxSpoolEntries = 5;

    // 1. Verify bounded spool cap (enqueue 8 -> only newest 5 retained on disk)
    for (let i = 1; i <= 8; i++) {
      bridge.enqueueSpool({
        rawPayload: `H|\\^&|||Test\nO|1|${8000 + i}\nR|1|^^^GLU|${90 + i}\nL|1|N`,
        protocol: 'ASTM_1394',
        apiKey: 'k-test',
        deviceId: 'dev-test',
        mode: 'apply',
        inboxLogId: `log-${i}`,
      });
    }
    bridge.stopSpoolReplayLoop();

    const spooled = bridge.readSpoolEntries();
    assert.strictEqual(spooled.length, 5, 'Spool file must be capped at maxSpoolEntries');
    assert.strictEqual(spooled[0].inboxLogId, 'log-4', 'Oldest entries must be evicted first');
    assert.strictEqual(spooled[4].inboxLogId, 'log-8');

    // 2. Spin up local mock HTTP server to verify x-labryo-bridge-secret header + replay drain
    const receivedHeaders: Array<string | undefined> = [];
    const receivedBodies: any[] = [];
    const mockServer = http.createServer((req, res) => {
      receivedHeaders.push(req.headers['x-labryo-bridge-secret'] as string | undefined);
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        receivedBodies.push(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, appliedItems: 1, sampleNumber: 8008 }));
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address() as any;
    bridge.webPort = addr.port;
    process.env.LABRYO_DEVICE_SECRET = 'test-bridge-secret-xyz-999';

    try {
      const outcome = await bridge.flushSpoolQueue();
      assert.strictEqual(outcome.replayed, 5, 'All 5 spooled packets must replay on LIS recovery');
      assert.strictEqual(outcome.remaining, 0, 'Spool queue must be empty after full replay');
      assert.strictEqual(fs.existsSync(bridge.getSpoolFilePath()), false, 'Empty spool file must be cleaned up');
      assert.ok(
        receivedHeaders.every((h) => h === 'test-bridge-secret-xyz-999'),
        'Every local bridge HTTP call must send x-labryo-bridge-secret'
      );
      assert.strictEqual(receivedBodies[0].mode, 'apply');
      assert.strictEqual(receivedBodies[0].inboxLogId, 'log-4');
    } finally {
      bridge.stop();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it('keeps cleanly idle registered persistent analyzer sockets alive past idle timeout while still closing unregistered or stalled partial-frame sockets', async () => {
    const bridge = new DeviceBridgeService();
    bridge.dataDir = path.join(tmpRoot, 'bridge-idle-keepalive');
    bridge.cachedWebDevices = [
      { id: 'dev-genex', name: 'GENEX CBC', ipAddress: '192.168.1.102', connectionType: 'TCP_IP', active: true },
      { id: 'dev-off', name: 'Disabled Analyzer', ipAddress: '192.168.1.105', connectionType: 'TCP_IP', active: false },
    ];
    assert.strictEqual(bridge.isRegisteredAnalyzerIp('192.168.1.102'), true);
    assert.strictEqual(bridge.isRegisteredAnalyzerIp('::ffff:192.168.1.102'), true);
    assert.strictEqual(bridge.isRegisteredAnalyzerIp('192.168.1.105'), false);
    assert.strictEqual(bridge.isRegisteredAnalyzerIp('127.0.0.1'), false);

    // Override isRegisteredAnalyzerIp for the real loopback socket test to toggle registered vs unregistered cleanly
    let treatPeerAsRegistered = true;
    bridge.isRegisteredAnalyzerIp = () => treatPeerAsRegistered;

    await bridge.start({
      host: '127.0.0.1',
      port: 0,
      dataDir: bridge.dataDir,
      socketIdleTimeoutMs: 120,
    });
    // Stop client sync timers so they don't interfere with the unit test
    if (bridge.initialSyncTimer) clearTimeout(bridge.initialSyncTimer);
    if (bridge.syncTimer) clearTimeout(bridge.syncTimer);

    try {
      // 1. Registered persistent analyzer sits cleanly idle well past 120ms -> MUST stay connected
      const persistentClient = net.createConnection({ host: '127.0.0.1', port: bridge.tcpPort });
      let persistentClosed = false;
      persistentClient.on('close', () => {
        persistentClosed = true;
      });
      await new Promise<void>((resolve, reject) => {
        persistentClient.once('connect', () => resolve());
        persistentClient.once('error', reject);
      });
      await new Promise((r) => setTimeout(r, 320));
      assert.strictEqual(
        persistentClosed,
        false,
        'Cleanly idle registered persistent analyzer socket must NOT be destroyed on idle timeout'
      );

      // 2. Same registered analyzer starts a partial HL7 frame without MLLP terminator and stalls -> MUST close on timeout
      persistentClient.write(Buffer.from('\x0bMSH|^~\\&|GENEX|LAB|partial-unfinished-frame', 'utf8'));
      await new Promise((r) => setTimeout(r, 320));
      assert.strictEqual(
        persistentClosed,
        true,
        'Stalled partial-frame socket must still be terminated on timeout'
      );
      persistentClient.destroy();

      // 3. Unregistered idle socket -> MUST close on timeout
      treatPeerAsRegistered = false;
      const unregClient = net.createConnection({ host: '127.0.0.1', port: bridge.tcpPort });
      let unregClosed = false;
      unregClient.on('close', () => {
        unregClosed = true;
      });
      await new Promise<void>((resolve, reject) => {
        unregClient.once('connect', () => resolve());
        unregClient.once('error', reject);
      });
      await new Promise((r) => setTimeout(r, 320));
      assert.strictEqual(
        unregClosed,
        true,
        'Unregistered idle socket must still close after socketIdleTimeoutMs'
      );
      unregClient.destroy();
    } finally {
      bridge.stop();
    }
  });
});

describe('3. Ingest Auth Hardening & Verified-Result Overwrite Protection (SQLite)', () => {
  it('refuses to overwrite VERIFIED/DELIVERED results, rejects unauthenticated payloads, and ingests multi-patient batches cleanly', async () => {
    provisionIsolatedDb();

    const { ensureDbReady } = await import('../../apps/web/src/lib/repos/dbMode');
    const { processDeviceIngestSql } = await import('../../apps/web/src/lib/repos/deviceRepo');
    const { POST: ingestPost } = await import('../../apps/web/src/app/api/devices/ingest/route');

    const client = await ensureDbReady();
    const realApiKey = crypto.randomBytes(24).toString('hex');

    // Seed catalog, device, patient, and samples
    await client.testCatalog.createMany({
      data: [
        { id: 'cat-glu', code: 'GLU', name: 'Glucose', category: 'Chemistry', price: 5000, unit: 'mg/dL' },
        { id: 'cat-crea', code: 'CREA', name: 'Creatinine', category: 'Chemistry', price: 6000, unit: 'mg/dL' },
      ],
    });

    await client.labDevice.create({
      data: {
        id: 'dev-mindray-bc30',
        name: 'Mindray Chem/CBC Analyzer',
        brand: 'Mindray',
        model: 'BC-30s',
        category: 'CHEMISTRY',
        connectionType: 'TCP_IP',
        protocol: 'ASTM_1394',
        apiKey: realApiKey,
        isActive: true,
        autoMatchSample: true,
        status: 'ONLINE',
      },
    });

    await client.deviceTestMapping.createMany({
      data: [
        {
          id: 'map-glu',
          deviceId: 'dev-mindray-bc30',
          deviceTestCode: 'GLU',
          deviceTestName: 'Glucose',
          testCatalogId: 'cat-glu',
          unit: 'mg/dL',
          multiplier: 1,
        },
        {
          id: 'map-crea',
          deviceId: 'dev-mindray-bc30',
          deviceTestCode: 'CREA',
          deviceTestName: 'Creatinine',
          testCatalogId: 'cat-crea',
          unit: 'mg/dL',
          multiplier: 1,
        },
      ],
    });

    await client.patient.createMany({
      data: [
        { id: 'pat-1', name: 'Patient Alpha', gender: 'MALE', age: 35 },
        { id: 'pat-2', name: 'Patient Beta', gender: 'FEMALE', age: 29 },
      ],
    });

    await client.sample.createMany({
      data: [
        { id: 'smp-7001', sampleNumber: 7001, patientId: 'pat-1', status: 'IN_PROGRESS' },
        { id: 'smp-7002', sampleNumber: 7002, patientId: 'pat-2', status: 'IN_PROGRESS' },
        { id: 'smp-7003', sampleNumber: 7003, patientId: 'pat-1', status: 'VERIFIED' },
        { id: 'smp-7004', sampleNumber: 7004, patientId: 'pat-2', status: 'DELIVERED' },
        { id: 'smp-7005', sampleNumber: 7005, patientId: 'pat-1', status: 'IN_PROGRESS' },
      ],
    });

    await client.sampleTest.createMany({
      data: [
        { id: 'st-7001-glu', sampleId: 'smp-7001', testId: 'cat-glu', status: 'PENDING', priceAtTime: 5000 },
        { id: 'st-7002-glu', sampleId: 'smp-7002', testId: 'cat-glu', status: 'PENDING', priceAtTime: 5000 },
        { id: 'st-7002-crea', sampleId: 'smp-7002', testId: 'cat-crea', status: 'PENDING', priceAtTime: 6000 },
        { id: 'st-7003-glu', sampleId: 'smp-7003', testId: 'cat-glu', status: 'COMPLETED', resultValue: '88', priceAtTime: 5000 },
        { id: 'st-7004-glu', sampleId: 'smp-7004', testId: 'cat-glu', status: 'COMPLETED', resultValue: '91', priceAtTime: 5000 },
        { id: 'st-7005-glu', sampleId: 'smp-7005', testId: 'cat-glu', status: 'VERIFIED', resultValue: '95', priceAtTime: 5000 },
      ],
    });

    // A. Verified / Delivered overwrite protection in deviceRepo.ts
    for (const [sampleNum, stId, expectedVal, expectedSampleStatus] of [
      [7003, 'st-7003-glu', '88', 'VERIFIED'],
      [7004, 'st-7004-glu', '91', 'DELIVERED'],
      [7005, 'st-7005-glu', '95', 'IN_PROGRESS'],
    ] as const) {
      const astm = [
        'H|\\^&|||Roche^Cobas',
        `P|1||P-${sampleNum}||Locked Patient`,
        `O|1|${sampleNum}||^^^GLU`,
        'R|1|^^^GLU|399|mg/dL||HH||F',
        'L|1|N',
      ].join('\n');

      const res = await processDeviceIngestSql({
        deviceId: 'dev-mindray-bc30',
        protocol: 'ASTM_1394',
        rawPayload: astm,
      });

      assert.strictEqual(res.appliedItems, 0, `Sample #${sampleNum} must NOT apply overwrite`);
      assert.strictEqual(res.skippedVerifiedItems, 1, `Sample #${sampleNum} must count 1 verified conflict`);

      const stRow = await client.sampleTest.findUniqueOrThrow({ where: { id: stId } });
      assert.strictEqual(stRow.resultValue, expectedVal, `Sample #${sampleNum} resultValue must remain untouched`);

      const smpRow = await client.sample.findUniqueOrThrow({ where: { sampleNumber: sampleNum } });
      assert.strictEqual(smpRow.status, expectedSampleStatus, `Sample #${sampleNum} status must NOT be downgraded`);

      const pendingRow = await client.incomingResult.findFirst({
        where: { sampleNumber: sampleNum, testCode: 'GLU' },
        orderBy: { receivedAt: 'desc' },
      });
      assert.ok(pendingRow, `Sample #${sampleNum} incoming reading must be preserved for review`);
      assert.strictEqual(pendingRow.status, 'PENDING');
      assert.strictEqual(pendingRow.resultValue, '399');
      assert.ok(String(pendingRow.flags || '').includes('CONFLICT_VERIFIED'), 'Conflict note must be recorded');
    }

    // B. Ingest Auth Hardening (ingest/route.ts)
    process.env.LABRYO_DEVICE_SECRET = 'super-secret-desktop-bridge-token-123';
    const spoofPayload = [
      'H|\\^&|||MINDRAY^BC-30s^DYMIND',
      'P|1||7001||Spoofed',
      'O|1|7001||^^^GLU',
      'R|1|^^^GLU|666|mg/dL||HH||F',
      'L|1|N',
    ].join('\n');

    // B1: Non-loopback without apiKey/deviceId (even with MINDRAY/DYMIND in rawPayload) -> 401
    const r1 = await ingestPost(
      new Request('http://192.168.1.50:8080/api/devices/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '192.168.1.50:8080' },
        body: JSON.stringify({ rawPayload: spoofPayload, protocol: 'ASTM_1394' }),
      })
    );
    assert.strictEqual(r1.status, 401, 'Non-loopback unauthenticated MINDRAY/DYMIND payload must return 401');

    // B2: Non-loopback guessing device.id instead of real device.apiKey -> 401
    const r2 = await ingestPost(
      new Request('http://192.168.1.50:8080/api/devices/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '192.168.1.50:8080' },
        body: JSON.stringify({ apiKey: 'dev-mindray-bc30', deviceId: 'dev-mindray-bc30', rawPayload: spoofPayload }),
      })
    );
    assert.strictEqual(r2.status, 401, 'Non-loopback predictable deviceId must NOT bypass real apiKey check');

    // B3: Non-loopback spoofing X-Real-IP: 127.0.0.1 -> 401
    const r3 = await ingestPost(
      new Request('http://127.0.0.1:8080/api/devices/ingest', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:8080',
          'x-real-ip': '127.0.0.1',
          'x-labryo-bridge-secret': 'super-secret-desktop-bridge-token-123',
        },
        body: JSON.stringify({ deviceId: 'dev-mindray-bc30', rawPayload: spoofPayload }),
      })
    );
    assert.strictEqual(r3.status, 401, 'Spoofed x-real-ip proxy header must be rejected with 401');

    // B4: Loopback omitting apiKey/deviceId and bridge secret (even with MINDRAY in payload) -> 401
    const r4 = await ingestPost(
      new Request('http://127.0.0.1:8080/api/devices/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:8080' },
        body: JSON.stringify({ rawPayload: spoofPayload }),
      })
    );
    assert.strictEqual(r4.status, 401, 'Loopback request omitting auth + bridge secret must return 401');

    // B5: Loopback with WRONG x-labryo-bridge-secret -> 401
    const r5 = await ingestPost(
      new Request('http://127.0.0.1:8080/api/devices/ingest', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:8080',
          'x-labryo-bridge-secret': 'wrong-secret',
        },
        body: JSON.stringify({ deviceId: 'dev-mindray-bc30', rawPayload: spoofPayload }),
      })
    );
    assert.strictEqual(r5.status, 401, 'Wrong x-labryo-bridge-secret must return 401');

    // Verify sample 7001 was NEVER touched by any of the 5 unauthorized requests!
    const untouched7001 = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-7001-glu' } });
    assert.strictEqual(untouched7001.resultValue, null, 'Unauthorized requests must never write to SampleTest');

    // B6: Trusted local desktop bridge call on genuine loopback with matching x-labryo-bridge-secret -> 201 (inbox)
    const rBridgeInbox = await ingestPost(
      new Request('http://127.0.0.1:8080/api/devices/ingest', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:8080',
          'x-labryo-bridge-secret': 'super-secret-desktop-bridge-token-123',
        },
        body: JSON.stringify({
          deviceId: 'dev-mindray-bc30',
          mode: 'inbox',
          rawPayload: [
            'H|\\^&|||Mindray^BC-30s',
            'P|1||pat-1||Patient^Alpha',
            'O|1|7001||^^^GLU',
            'R|1|^^^GLU|99|mg/dL||N||F',
            'L|1|N',
          ].join('\n'),
          protocol: 'ASTM_1394',
        }),
      })
    );
    assert.strictEqual(rBridgeInbox.status, 201, 'Trusted local bridge call with matching secret must succeed');
    const bridgeInboxJson = await rBridgeInbox.json();
    assert.strictEqual(bridgeInboxJson.success, true);
    assert.strictEqual(bridgeInboxJson.status, 'PENDING');
    assert.ok(bridgeInboxJson.inboxLogId, 'Inbox mode must return inboxLogId');

    // C. Authenticated Multi-Patient Batch Ingestion via real device.apiKey (non-loopback LAN analyzer)
    const batchPayload = [
      'H|\\^&|||Roche^Cobas',
      'P|1||pat-1||Patient^Alpha',
      'O|1|7001||^^^GLU',
      'R|1|^^^GLU|104|mg/dL||N||F',
      'P|2||pat-2||Patient^Beta',
      'O|1|7002||^^^GLU^CREA',
      'R|1|^^^GLU|265|mg/dL||H||F',
      'R|2|^^^CREA|2.1|mg/dL||H||F',
      'L|1|N',
    ].join('\n');

    const rAuth = await ingestPost(
      new Request('http://192.168.1.50:8080/api/devices/ingest', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '192.168.1.50:8080',
          'x-api-key': realApiKey,
        },
        body: JSON.stringify({ rawPayload: batchPayload, protocol: 'ASTM_1394' }),
      })
    );
    assert.strictEqual(rAuth.status, 200, 'Authenticated request with real device.apiKey must succeed');
    const authJson = await rAuth.json();
    assert.strictEqual(authJson.success, true);
    assert.strictEqual(authJson.batchCount, 2);
    assert.strictEqual(authJson.appliedItems, 3);

    const st7001Glu = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-7001-glu' } });
    const st7002Glu = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-7002-glu' } });
    const st7002Crea = await client.sampleTest.findUniqueOrThrow({ where: { id: 'st-7002-crea' } });
    assert.strictEqual(st7001Glu.resultValue, '104', 'Patient Alpha (#7001) must receive ONLY GLU=104');
    assert.strictEqual(st7002Glu.resultValue, '265', 'Patient Beta (#7002) must receive GLU=265');
    assert.strictEqual(st7002Crea.resultValue, '2.1', 'Patient Beta (#7002) must receive CREA=2.1');
  });
});

describe('4. SQLite-Only Unified Backend & Retention Stability on main', () => {
  it('retires legacy serverStore.ts/storeJournal.ts and enforces SQLite-only repos + bounded retention on main', async () => {
    const repoRoot = process.cwd();
    assert.strictEqual(
      fs.existsSync(path.resolve(repoRoot, 'apps/web/src/lib/serverStore.ts')),
      false,
      'Legacy apps/web/src/lib/serverStore.ts must be retired on main'
    );
    assert.strictEqual(
      fs.existsSync(path.resolve(repoRoot, 'apps/web/src/lib/storeJournal.ts')),
      false,
      'Legacy apps/web/src/lib/storeJournal.ts must be retired on main'
    );

    const { isSqlitePrimaryEnabled } = await import('../../apps/web/src/lib/repos/dbMode');
    assert.strictEqual(isSqlitePrimaryEnabled(), true, 'SQLite primary mode must be active on main');

    // Verify zero serverStore dynamic fallback imports remain in any repo or backupEngine
    const unifiedFiles = [
      'apps/web/src/lib/backupEngine.ts',
      'apps/web/src/lib/puppeteerImageGenerator.ts',
      'apps/web/src/lib/repos/patientRepo.ts',
      'apps/web/src/lib/repos/sampleRepo.ts',
      'apps/web/src/lib/repos/financialRepo.ts',
      'apps/web/src/lib/repos/catalogRepo.ts',
      'apps/web/src/lib/repos/deviceRepo.ts',
      'apps/web/src/lib/repos/auditRepo.ts',
      'apps/web/src/lib/repos/inventoryStaffRepo.ts',
      'apps/web/src/lib/repos/settingsLicenseRepo.ts',
    ];
    for (const rel of unifiedFiles) {
      const src = fs.readFileSync(path.resolve(repoRoot, rel), 'utf8');
      assert.ok(!src.includes('serverStore'), `${rel} must not reference retired serverStore`);
    }

    // Verify SQLite retention bounds transient logs (DeviceRawLog, Session, OutboxJob)
    const retentionSrc = fs.readFileSync(path.resolve(repoRoot, 'apps/web/src/lib/retention.ts'), 'utf8');
    assert.ok(retentionSrc.includes('DeviceRawLog'), 'retention.ts must prune aged DeviceRawLog rows');
    assert.ok(retentionSrc.includes('OutboxJob'), 'retention.ts must prune aged OutboxJob rows');
    assert.ok(retentionSrc.includes('Session'), 'retention.ts must prune aged Session rows');
  });
});

describe('5. WhatsApp Conflict Backoff & Slow Recovery Resilience (whatsappWebEngine.ts)', () => {
  it('caps 440 conflict retries with exponential backoff and schedules 5-minute unref slow recovery after 8 failures', () => {
    assert.strictEqual(WHATSAPP_MAX_CONFLICT_RETRIES, 3);
    assert.strictEqual(WHATSAPP_MAX_FAST_RECONNECT_ATTEMPTS, 8);
    assert.strictEqual(WHATSAPP_SLOW_RECOVERY_MS, 5 * 60 * 1000);
    assert.strictEqual(computeConflictBackoffMs(1), 8000);
    assert.strictEqual(computeConflictBackoffMs(2), 16000);
    assert.strictEqual(computeConflictBackoffMs(3), 32000);
    assert.ok(WHATSAPP_DIRECT_SHARE_HINT.includes('المشاركة المباشرة'));

    const waSrc = fs.readFileSync(path.resolve(process.cwd(), 'apps/web/src/lib/whatsappWebEngine.ts'), 'utf8');
    assert.ok(waSrc.includes('computeConflictBackoffMs(this.conflictAttempts)'), 'Conflict 440 must use exponential backoff');
    assert.ok(waSrc.includes('this.conflictAttempts <= WHATSAPP_MAX_CONFLICT_RETRIES'), 'Conflict 440 must cap retries');
    assert.ok(waSrc.includes('scheduleSlowRecoveryProbe()'), 'Must schedule gentle 5-minute slow recovery probe after 8 failures');
    assert.ok(waSrc.includes('this.slowRecoveryTimer?.unref'), 'Slow recovery timer must call .unref()');
    assert.ok(waSrc.includes('المشاركة المباشرة'), 'Status message must advise Direct Share fallback in Arabic');
  });
});
