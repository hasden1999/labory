import { NextResponse } from 'next/server';
import {
  createDeviceSql,
  isSqlitePrimaryEnabled,
  listDevicesSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getLocalIpAddress } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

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
    return NextResponse.json({ message: 'فشل جلب قائمة الأجهزة', error: err?.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const resolvedBrand =
      body.brand ||
      body.manufacturer ||
      (body.name ? String(body.name).trim().split(' ')[0] : 'Generic');
    if (!body.name || !resolvedBrand) {
      return NextResponse.json({ message: 'اسم الجهاز والشركة المصنعة حقول إلزامية' }, { status: 400 });
    }

    const device = await withAuditActor(request, () =>
      createDeviceSql({
        ...body,
        brand: resolvedBrand,
        manufacturer: resolvedBrand,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', device.id);
    }
    return NextResponse.json({ device, message: 'تمت إضافة الجهاز بنجاح' }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ message: 'فشل إضافة الجهاز', error: err?.message }, { status: 500 });
  }
}
