import { NextRequest, NextResponse } from 'next/server';
import { isStrictLoopbackAccessRequest } from '@/lib/backupSecurity';
import { enforceApiRbac } from '@/lib/rbacPolicy';

const ALLOWED_TEXT_FIELDS = ['event', 'stage', 'status', 'errorCode'] as const;

export async function POST(req: NextRequest) {
  if (!isStrictLoopbackAccessRequest(req)) {
    return NextResponse.json(
      { ok: false, error: 'Forbidden: loopback only' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const guard = await enforceApiRbac(req, {
    routePath: '/api/whatsapp/diagnostic-log',
    method: 'POST',
  });
  if (!guard.ok) return guard.response;

  try {
    const data = (await req.json()) as Record<string, unknown> | null;
    const sanitized: Record<string, string | number> = {};
    if (data && typeof data === 'object') {
      for (const field of ALLOWED_TEXT_FIELDS) {
        const val = data[field];
        if (typeof val === 'string' && val.trim().length > 0) {
          sanitized[field] = val.trim().replace(/[^\w.:-]/g, '_').slice(0, 64);
        }
      }
      const durationMs = Number(data.durationMs);
      if (Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 600000) {
        sanitized.durationMs = Math.round(durationMs);
      }
    }
    console.log(`[WhatsApp Diagnostic] ${JSON.stringify(sanitized)}`);
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Invalid diagnostic payload' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
