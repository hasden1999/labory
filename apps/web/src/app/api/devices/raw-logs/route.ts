import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import {
  clampLimit,
  getDeviceRawLogCountsSql,
  listDeviceRawLogsSql,
} from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

function readBridgeSpoolStats(): { spoolCount: number; spoolFileExists: boolean } {
  const candidateDirs = [
    process.env.LABRYO_DATA_DIR ? path.resolve(process.env.LABRYO_DATA_DIR) : null,
    path.resolve(
      process.cwd().includes('apps') ? process.cwd() : path.join(process.cwd(), 'apps', 'web'),
      'data'
    ),
    path.resolve(process.cwd(), 'data'),
  ].filter((d): d is string => Boolean(d));

  const seen = new Set<string>();
  for (const dir of candidateDirs) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const spoolFile = path.join(dir, 'device_bridge_spool.ndjson');
    try {
      if (fs.existsSync(spoolFile) && fs.statSync(spoolFile).isFile()) {
        const raw = fs.readFileSync(spoolFile, 'utf8');
        const lines = raw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        return { spoolCount: lines.length, spoolFileExists: true };
      }
    } catch {
      // Non-fatal: skip unreadable spool candidates
    }
  }

  return { spoolCount: 0, spoolFileExists: false };
}

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/raw-logs', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const status = searchParams.get('status') || 'ALL';
    const deviceId = searchParams.get('deviceId') || undefined;

    const [logs, counts] = await Promise.all([
      listDeviceRawLogsSql({ limit, status, deviceId }),
      getDeviceRawLogCountsSql(deviceId),
    ]);

    const { spoolCount, spoolFileExists } = readBridgeSpoolStats();
    const g = globalThis as typeof globalThis & { __lastExternalBridgePollMs?: number };
    const lastPollMs =
      typeof g.__lastExternalBridgePollMs === 'number' ? g.__lastExternalBridgePollMs : null;
    const bridgeOnline = Boolean(lastPollMs && Date.now() - lastPollMs < 120_000);

    return NextResponse.json({
      logs,
      counts,
      spoolCount,
      spoolFileExists,
      bridgeStatus: {
        online: bridgeOnline,
        lastPollAt: lastPollMs ? new Date(lastPollMs).toISOString() : null,
        listenerPort: 5000,
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب سجل الجسر والرسائل الخام', { logTag: 'devices_raw_logs' });
  }
}
