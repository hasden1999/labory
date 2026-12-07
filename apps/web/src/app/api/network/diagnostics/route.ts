import { NextRequest, NextResponse } from 'next/server';
import {
  getDiagnostics,
  broadcastEvent,
  logNetworkEvent,
} from '@/lib/networkDeviceManager';
import { getServerFirewallDiagnostics } from '@/lib/firewallDiagnostics';
import { requireRole } from '@/lib/authSession';
import { getVerifiedClientIpSync } from '@/lib/trustedPeerIpNode';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRole(req, ['OWNER'], { sensitiveAdmin: true });
    if (!auth.ok) return auth.response;

    const [diag, firewall] = await Promise.all([
      Promise.resolve(getDiagnostics()),
      getServerFirewallDiagnostics(req.nextUrl.searchParams.get('refresh') === '1'),
    ]);
    return NextResponse.json({ success: true, ...diag, firewall });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'حدث خطأ غير متوقع في الخادم', { logTag: 'network_diagnostics' });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRole(req, ['OWNER'], { sensitiveAdmin: true });
    if (!auth.ok) return auth.response;

    const clientIp = getVerifiedClientIpSync(req);
    const body = await req.json().catch(() => ({}));
    const { action, message } = body;

    if (action === 'ping') {
      const now = Date.now();
      return NextResponse.json({ success: true, pong: true, serverTime: now });
    }

    if (action === 'test_broadcast') {
      const ev = broadcastEvent('SYSTEM', 'PING', `test_${Date.now()}`, {
        message: message || 'اختبار بث الشبكة اللحظي (Test Broadcast)',
        senderIp: clientIp,
      });

      logNetworkEvent('INFO', 'BROADCAST', `تم إرسال حدث بث تجريبي بنجاح (معرف الحدث: ${ev.eventId})`);
      return NextResponse.json({ success: true, event: ev });
    }

    return NextResponse.json({ success: false, error: 'إجراء غير معروف' }, { status: 400 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'حدث خطأ غير متوقع في الخادم', { logTag: 'network_diagnostics' });
  }
}
