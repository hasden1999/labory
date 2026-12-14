import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { whatsappWebEngine } from '../../../../lib/whatsappWebEngine';
import { requireRole, StaffRole } from '../../../../lib/authSession';
import { isVerifiedLoopbackRequestSync } from '../../../../lib/trustedPeerIpNode';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WHATSAPP_WAKE_ROLES: StaffRole[] = ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION'];

function safeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAuthorizedInternalBridgeRequest(request: Request): boolean {
  if (!isVerifiedLoopbackRequestSync(request)) {
    return false;
  }
  const expectedSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
  if (!expectedSecret) {
    return false;
  }
  const providedSecret = String(request.headers.get('x-labryo-bridge-secret') || '').trim();
  if (!providedSecret) {
    return false;
  }
  return safeSecretEquals(providedSecret, expectedSecret);
}

export async function POST(request: Request) {
  try {
    if (!isAuthorizedInternalBridgeRequest(request)) {
      const auth = await requireRole(request, WHATSAPP_WAKE_ROLES);
      if (!auth.ok) {
        return auth.response;
      }
    }

    let reason = 'api-wake';
    try {
      const rawText = await request.text();
      if (rawText && rawText.trim()) {
        const body = JSON.parse(rawText);
        if (body && typeof body.reason === 'string' && body.reason.trim()) {
          reason = body.reason.trim().slice(0, 64);
        }
      }
    } catch {
      // Optional JSON body — fall back to default reason
    }

    const status = await whatsappWebEngine.wakeIfNeeded(reason);
    // AUD-49: Never expose local filesystem authDir path in API responses
    const { authDir: _redactedAuthDir, ...publicStatus } = status as any;

    return NextResponse.json(
      { ok: true, ...publicStatus },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر إيقاظ اتصال واتساب ويب', { logTag: 'WhatsAppWake' });
  }
}
