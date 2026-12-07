import { NextResponse } from 'next/server';
import {
  createDeviceSql,
  isSqlitePrimaryEnabled,
  listDevicesSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import {
  PayloadValidationError,
  pickAllowedFields,
  validationErrorResponse,
} from '../../../lib/inputValidation';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const DEVICE_CREATE_ALLOWED_FIELDS = [
  'id',
  'name',
  'brand',
  'manufacturer',
  'model',
  'category',
  'connectionType',
  'protocol',
  'ipAddress',
  'port',
  'comPort',
  'baudRate',
  'dataBits',
  'stopBits',
  'parity',
  'filePath',
  'isActive',
  'autoMatchSample',
  'notes',
  'presetId',
  'mappings',
] as const;

function markBridgeHeartbeat(): void {
  const g = globalThis as typeof globalThis & {
    __lastExternalBridgePollMs?: number;
    __webTcpClients?: Map<string, { socket: any }>;
  };
  g.__lastExternalBridgePollMs = Date.now();
  if (g.__webTcpClients && g.__webTcpClients.size > 0) {
    for (const conn of Array.from(g.__webTcpClients.values())) {
      try {
        conn.socket?.destroy();
      } catch {}
    }
    g.__webTcpClients.clear();
  }
}

export async function GET(request: Request) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/devices', method: 'GET' });
    if (!guard.ok) return guard.response;

    const url = new URL(request.url);
    if (url.searchParams.get('bridge') === '1') {
      markBridgeHeartbeat();
    }
    const devices = await listDevicesSql();
    return NextResponse.json({
      devices,
      serverIp: getLocalIpAddress(),
      listenerPort: 5000,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قائمة الأجهزة', { logTag: 'DevicesGET' });
  }
}

export async function POST(request: Request) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/devices', method: 'POST' });
    if (!guard.ok) return guard.response;

    const rawBody = await request.json();
    const safePayload = pickAllowedFields(rawBody, DEVICE_CREATE_ALLOWED_FIELDS);
    const resolvedBrand =
      safePayload.brand ||
      safePayload.manufacturer ||
      (safePayload.name ? String(safePayload.name).trim().split(' ')[0] : 'Generic');
    if (!safePayload.name || !resolvedBrand) {
      return NextResponse.json({ message: 'اسم الجهاز والشركة المصنعة حقول إلزامية' }, { status: 400 });
    }

    const device = await withAuditActor(request, () =>
      createDeviceSql({
        ...safePayload,
        brand: resolvedBrand,
        manufacturer: resolvedBrand,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', device.id);
    }
    return NextResponse.json({ device, message: 'تمت إضافة الجهاز بنجاح' }, { status: 201 });
  } catch (err: any) {
    if (err instanceof PayloadValidationError) {
      return validationErrorResponse(err);
    }
    return safeApiErrorResponse(err, 'فشل إضافة الجهاز', { logTag: 'DevicesPOST' });
  }
}
