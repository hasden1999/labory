import { NextResponse } from 'next/server';
import { requireRole, StaffRole } from '../../../../lib/authSession';
import { listOutboxJobsSql } from '../../../../lib/outboxWorker';

export const dynamic = 'force-dynamic';

const OUTBOX_ALLOWED_ROLES: StaffRole[] = [
  'OWNER',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
];

export async function GET(request: Request) {
  try {
    const authGuard = await requireRole(request, OUTBOX_ALLOWED_ROLES);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const rawLimit = searchParams.get('limit');
    const rawOffset = searchParams.get('offset');
    const limit = rawLimit !== null ? Number(rawLimit) : 50;
    const offset = rawOffset !== null ? Number(rawOffset) : 0;

    const result = await listOutboxJobsSql({
      status,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    return NextResponse.json(
      {
        success: true,
        jobs: result.jobs,
        counts: result.counts,
        total: result.total,
        allTotal: result.allTotal,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: any) {
    console.error('[WhatsAppOutboxAPI] GET error:', err);
    return NextResponse.json(
      {
        success: false,
        message: err?.message || 'تعذر جلب قائمة صندوق صادر واتساب.',
      },
      { status: 500 }
    );
  }
}
