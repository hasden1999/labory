import { describe, it } from 'node:test';
import assert from 'node:assert';
import { DEVICE_PRESETS } from '../../apps/web/src/lib/devicePresets';
import { parseHl7V2 as parseWebHl7 } from '../../apps/web/src/lib/deviceEngine';
import { parseHl7V2 as parseServerHl7 } from '../../apps/server/src/utils/parsers/hl7Parser';

const deviceBridgeService = require('../../apps/desktop/services/deviceBridgeService');

const SAMPLE_DYMIND_HL7 = [
  'MSH|^~\\&|DH33|Dymind|LIS|LAB|20261118210000||ORU^R01|MSG901|P|2.3.1||||||UNICODE',
  'PID|1||4052||أحمد كريم^^||19920101|M',
  'PV1|1|O|Lab',
  'OBR|1|||00001^Automated Count^99MRC||20261118210000||||||||||||||HM',
  'OBX|1|IS|08001^Take Mode^99MRC||O||||||F',
  'OBX|2|IS|08002^Blood Mode^99MRC||W||||||F',
  'OBX|3|IS|08003^Test Mode^99MRC||CBC||||||F',
  'OBX|4|IS|6690-2^WBC^LN||8.6|10*9/L|4.0-10.0|N|||F',
  'OBX|5|IS|736-9^Lymph%^LN||28.5|%|20.0-40.0|N|||F',
  'OBX|6|NM|10029^Mid%^99MRC||7.2|%|3.0-15.0|N|||F',
  'OBX|7|NM|10030^Gran%^99MRC||64.3|%|50.0-70.0|N|||F',
  'OBX|8|NM|789-8^RBC^LN||4.92|10*12/L|3.80-5.80|N|||F',
  'OBX|9|IS|718-7^HGB^LN||14.8|g/dL|11.5-16.5|N|||F',
  'OBX|10|NM|4544-3^HCT^LN||44.1|%|35.0-50.0|N|||F',
  'OBX|11|NM|777-3^PLT^LN||260|10*9/L|100-300|N|||F',
].join('\r');

describe('Dymind DH33 / DH36 Native Integration', () => {
  it('registers dymind_dh33 preset on TCP_IP port 5000 with 21 CBC mappings', () => {
    const preset = DEVICE_PRESETS.find((p) => p.id === 'dymind_dh33');
    assert.ok(preset, 'dymind_dh33 preset must exist');
    assert.strictEqual(preset.brand, 'Dymind');
    assert.strictEqual(preset.connectionType, 'TCP_IP');
    assert.strictEqual(preset.protocol, 'HL7_V2');
    assert.strictEqual(preset.defaultPort, 5000);
    assert.strictEqual(preset.defaultIpAddress, '192.168.1.102');
    assert.strictEqual(preset.defaultMappings.length, 21);
  });

  it('parses Dymind HL7 sample ID from PID-3 and numeric IS OBX segments in web and server parsers', () => {
    for (const parseFn of [parseWebHl7, parseServerHl7]) {
      const parsed = parseFn(SAMPLE_DYMIND_HL7);
      assert.strictEqual(parsed.sampleNumber, 4052);
      assert.strictEqual(parsed.sampleBarcode, '4052');
      assert.strictEqual(parsed.items.length, 8);

      const codes = parsed.items.map((i) => i.testCode);
      assert.ok(codes.includes('WBC'), 'WBC from IS segment must be parsed');
      assert.ok(codes.includes('LYM%'), 'Lymph% from IS segment must be normalized to LYM%');
      assert.ok(codes.includes('HGB'), 'HGB from IS segment must be parsed');
      assert.ok(!codes.includes('TAKE MODE'), 'Take Mode metadata IS segment must still be skipped');
      assert.ok(!codes.includes('TEST MODE'), 'Test Mode metadata IS segment must still be skipped');
    }
  });

  it('resolves inbound Dymind device by IP or MSH header and builds proper ACK^R01', async () => {
    deviceBridgeService.cachedWebDevices = [
      {
        id: 'dev-mindray-bc30',
        name: 'Mindray BC-30 / BC-30s',
        brand: 'Mindray',
        model: 'BC-30s',
        connectionType: 'TCP_CLIENT',
        protocol: 'HL7_V2',
        ipAddress: '192.168.1.101',
        port: 5100,
        apiKey: 'key-bc30',
        isActive: true,
      },
      {
        id: 'dev-dymind-dh33',
        name: 'Dymind DH33 / DH36 (3-Part CBC)',
        brand: 'Dymind',
        model: 'DH33 / DH36 (3-Part CBC)',
        connectionType: 'TCP_IP',
        protocol: 'HL7_V2',
        ipAddress: '192.168.1.102',
        port: 5000,
        apiKey: 'key-dymind-dh33',
        isActive: true,
      },
    ];

    const byIp = await deviceBridgeService.resolveInboundDevice(SAMPLE_DYMIND_HL7, 'HL7_V2', {
      remoteAddress: '::ffff:192.168.1.102',
    });
    assert.strictEqual(byIp?.id, 'dev-dymind-dh33');
    assert.strictEqual(byIp?.apiKey, 'key-dymind-dh33');

    const byMsh = await deviceBridgeService.resolveInboundDevice(SAMPLE_DYMIND_HL7, 'HL7_V2', {
      remoteAddress: '127.0.0.1',
    });
    assert.strictEqual(byMsh?.id, 'dev-dymind-dh33');

    const ack = deviceBridgeService.buildHl7Ack(SAMPLE_DYMIND_HL7, 'AA');
    assert.ok(ack.includes('ACK^R01|MSG901|P|2.3.1'));
    assert.ok(ack.includes('|DH33|Dymind|'));
    assert.ok(ack.includes('MSA|AA|MSG901||||0'));
  });
});
