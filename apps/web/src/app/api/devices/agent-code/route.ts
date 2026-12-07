import { NextResponse } from 'next/server';
import { findDeviceSql, listDevicesSql, recordAuditLogSql } from '../../../../lib/repos';
import { requireRole } from '../../../../lib/authSession';
import { getVerifiedClientIpSync } from '../../../../lib/trustedPeerIpNode';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

function sanitizeSingleLineText(raw: unknown, fallback: string, maxLen = 64): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n'"\\`$\0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeSafePort(raw: unknown, fallback = 5100): number {
  const num = Number.parseInt(String(raw ?? ''), 10);
  return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : fallback;
}

function sanitizeComPort(raw: unknown): string {
  const s = String(raw ?? '').trim().toUpperCase();
  if (/^(COM\d{1,3}|\/DEV\/TTY[A-Z0-9_-]{1,24})$/i.test(s)) {
    return s;
  }
  return 'COM1';
}

function sanitizeBaudRate(raw: unknown): number {
  const allowed = new Set([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]);
  const num = Number.parseInt(String(raw ?? ''), 10);
  return allowed.has(num) ? num : 9600;
}

function sanitizeProtocol(raw: unknown): string {
  const allowed = new Set(['ASTM_1394', 'ASTM_E1381', 'HL7_V2', 'HL7_V2 / ASTM_1394', 'SERIAL']);
  const s = String(raw ?? '').trim().toUpperCase();
  return allowed.has(s) ? s : 'HL7_V2 / ASTM_1394';
}

function sanitizeFilenameId(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'custom-analyzer';
}

function generateAgentCode(device: any): string {
  const port = sanitizeSafePort(device?.port, 5100);
  const devName = sanitizeSingleLineText(device?.name, 'Medical Analyzer', 64);
  const protocol = sanitizeProtocol(device?.protocol);
  const comPort = sanitizeComPort(device?.comPort);
  const baudRate = sanitizeBaudRate(device?.baudRate);

  return `/**
 * LIS Device Hub - Local Communication Agent (Node.js)
 * Standalone background bridge for ${devName}
 * Protocol: ${protocol}
 *
 * SECURITY SETUP (Required before running):
 *   Set the device API key from Labryo Devices Settings into your environment:
 *   Windows CMD:        set LABRYO_DEVICE_API_KEY=<paste-your-device-api-key>
 *   Windows PowerShell: $env:LABRYO_DEVICE_API_KEY="<paste-your-device-api-key>"
 */

const http = require('http');
const net = require('net');

const CONFIG = {
  SERVER_URL: process.env.LIS_SERVER_URL || 'http://127.0.0.1:8080',
  DEVICE_API_KEY: (process.env.LABRYO_DEVICE_API_KEY || process.env.DEVICE_API_KEY || '').trim(),
  TCP_PORT: parseInt(process.env.DEVICE_TCP_PORT || '${port}', 10),
  SERIAL_PORT: process.env.DEVICE_COM_PORT || '${comPort}',
  BAUD_RATE: parseInt(process.env.DEVICE_BAUD_RATE || '${baudRate}', 10),
};

if (!CONFIG.DEVICE_API_KEY) {
  console.error('❌ [Agent] LABRYO_DEVICE_API_KEY environment variable is required. Refusing to start without credentials.');
  process.exit(1);
}

console.log('=====================================================');
console.log('🏥 LIS Analyzer Local Agent Started - ${devName}');
console.log('Target LIS Server:', CONFIG.SERVER_URL);
console.log('Listening for Analyzers on TCP Port:', CONFIG.TCP_PORT);
console.log('=====================================================');

// TCP Socket Server for HL7/ASTM over LAN
const tcpServer = net.createServer((socket) => {
  const remote = \`\${socket.remoteAddress}:\${socket.remotePort}\`;
  console.log(\`[TCP] Device connected from \${remote}\`);

  let buffer = '';

  socket.on('data', (chunk) => {
    const raw = chunk.toString();
    buffer += raw;

    // Handle ASTM ENQ / ACK handshake
    if (chunk.includes(0x05)) { // ENQ
      console.log('[ASTM] ENQ received -> Sending ACK (0x06)');
      socket.write(Buffer.from([0x06])); // ACK
    } else if (chunk.includes(0x02)) { // STX
      socket.write(Buffer.from([0x06])); // ACK
    }

    // Handle MLLP HL7 End (0x1C 0x0D) or ASTM EOT (0x04)
    if (chunk.includes(0x04) || chunk.includes(0x1C)) {
      console.log(\`[Data] Full message received (\${buffer.length} bytes). Transmitting to LIS...\`);
      sendToLisServer(buffer);
      buffer = '';
    }
  });

  socket.on('close', () => {
    console.log(\`[TCP] Device disconnected: \${remote}\`);
  });

  socket.on('error', (err) => {
    console.error(\`[TCP Error] \${err.message}\`);
  });
});

tcpServer.listen(CONFIG.TCP_PORT, '127.0.0.1', () => {
  console.log(\`[Ready] TCP Socket Server active on 127.0.0.1:\${CONFIG.TCP_PORT} (Desktop-only loopback)\`);
});

function sendToLisServer(payload) {
  const postData = JSON.stringify({
    apiKey: CONFIG.DEVICE_API_KEY,
    rawPayload: payload,
  });

  const url = new URL(\`\${CONFIG.SERVER_URL}/api/devices/ingest\`);
  const options = {
    hostname: url.hostname,
    port: url.port || 80,
    path: url.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postData),
      'x-api-key': CONFIG.DEVICE_API_KEY,
    },
  };

  const req = http.request(options, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => {
      console.log(\`[LIS Response] Status: \${res.statusCode} -> \${body}\`);
    });
  });

  req.on('error', (e) => {
    console.error(\`[LIS Connection Error] \${e.message}\`);
  });

  req.write(postData);
  req.end();
}
`;
}

export async function GET(request: Request) {
  try {
    // AUD-47: OWNER-only access to prevent unauthorized bridge script downloads
    const auth = await requireRole(request, ['OWNER'], { sensitiveAdmin: true });
    if (!auth.ok) {
      return auth.response;
    }

    const { searchParams } = new URL(request.url);
    const deviceId = searchParams.get('deviceId');

    const device = deviceId
      ? await findDeviceSql(deviceId)
      : (await listDevicesSql())[0];

    if (deviceId && !device) {
      return NextResponse.json({ error: 'Device not found' }, { status: 404 });
    }

    const targetDevice = device || {
      id: 'custom-analyzer',
      name: 'Generic Medical Analyzer',
      port: 5100,
    };

    const code = generateAgentCode(targetDevice);
    const safeFileId = sanitizeFilenameId(targetDevice.id);

    await recordAuditLogSql({
      action: 'DEVICE_AGENT_CODE_DOWNLOADED',
      entity: 'LAB_DEVICE',
      entityId: String(targetDevice.id || 'custom-analyzer'),
      details: JSON.stringify({
        deviceName: sanitizeSingleLineText(targetDevice.name, 'Generic Medical Analyzer', 64),
        fileName: `lis-agent-${safeFileId}.js`,
      }),
      userId: auth.user.id,
      userName: auth.user.name,
      ipAddress: getVerifiedClientIpSync(request),
    });

    return new NextResponse(code, {
      status: 200,
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Disposition': `attachment; filename="lis-agent-${safeFileId}.js"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر توليد كود جسر الجهاز المخبري', { logTag: 'DeviceAgentCodeAPI' });
  }
}
