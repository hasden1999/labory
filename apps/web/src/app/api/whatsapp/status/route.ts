import { NextResponse } from 'next/server';
import { whatsappWebEngine } from '../../../../lib/whatsappWebEngine';
import { requireRole, StaffRole } from '../../../../lib/authSession';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const WHATSAPP_STATUS_ROLES: StaffRole[] = ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION'];

export async function GET(request: Request) {
  try {
    const auth = await requireRole(request, WHATSAPP_STATUS_ROLES);
    if (!auth.ok) {
      return auth.response;
    }

    const status = whatsappWebEngine.getStatus();
    // AUD-49: Never expose local filesystem authDir path in API responses
    const { authDir: _redactedAuthDir, ...publicStatus } = status as any;
    return NextResponse.json(publicStatus, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'خطأ في جلب حالة واتساب ويب', { logTag: 'WhatsAppStatus' });
  }
}
