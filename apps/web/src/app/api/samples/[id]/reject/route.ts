import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  rejectSampleSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/reject', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const existing = await lookupSampleByIdOrNumber(params.id);

    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const sample = await withAuditActor(request, () =>
      rejectSampleSql(existing.id, {
        reason: body.reason || 'OTHER',
        notes: body.notes || undefined,
        rejectedBy: body.rejectedBy || 'مختبر التحليلات',
      })
    );

    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', sample.id, {
        sampleNumber: sample.sampleNumber,
        status: sample.status,
      });
    }

    return NextResponse.json({ success: true, sample });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تسجيل رفض العينة', { logTag: 'samples_id_reject' });
  }
}
