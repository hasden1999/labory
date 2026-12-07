import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  markSampleDeliveredSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

/**
 * Batch 7B (AUD-31 / AUD-123): Marks a sample report as DELIVERED (e.g. after WhatsApp dispatch
 * or desk handover), freezes patient demographic snapshots if not yet frozen, and records AuditLog.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/mark-delivered`,
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    let body: any = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      body = {};
    }

    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    const updated = await withAuditActor(request, () =>
      markSampleDeliveredSql(existing.id, {
        channel: typeof body?.channel === 'string' ? body.channel.slice(0, 64) : 'DIRECT',
        recipient: typeof body?.recipient === 'string' ? body.recipient.slice(0, 64) : undefined,
      })
    );

    if (!updated) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
        deliveredAt: updated.deliveredAt,
      });
    }

    return NextResponse.json({
      success: true,
      sampleId: updated.id,
      sampleNumber: updated.sampleNumber,
      status: updated.status,
      deliveredAt: updated.deliveredAt,
      reportVersion: updated.reportVersion,
      patientAgeSnapshot: updated.patientAgeSnapshot,
      patientGenderSnapshot: updated.patientGenderSnapshot,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توثيق تسليم التقرير', {
      logTag: 'SampleMarkDeliveredAPI',
    });
  }
}
