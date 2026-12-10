import { NextRequest, NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber } from '../../../../../lib/repos';
import { broadcastEvent, readActorWorkstationId } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import {
  getSampleReviewSql,
  upsertSampleReviewSql,
} from '../../../../../lib/supervisorReviewStore';

export const dynamic = 'force-dynamic';

const VALID_ACTIONS = new Set(['REQUEST', 'SHARED_WHATSAPP', 'MARK_REVIEWED', 'CLEAR']);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const guard = await enforceApiRbac(req, {
      routePath: `/api/samples/${params.id}/review`,
      method: 'GET',
      allowViewerDevice: true,
    });
    if (!guard.ok) return guard.response;

    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const review = await getSampleReviewSql(sample.id);
    return NextResponse.json({
      sampleId: sample.id,
      sampleNumber: sample.sampleNumber,
      review,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر جلب حالة مراجعة المشرف', {
      logTag: 'SampleReviewGET',
    });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params;
    const guard = await enforceApiRbac(req, {
      routePath: `/api/samples/${params.id}/review`,
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const body = await req.json().catch(() => null);
    const action = String(body?.action || '').trim().toUpperCase();
    if (!VALID_ACTIONS.has(action)) {
      return NextResponse.json({ message: 'إجراء مراجعة غير صالح' }, { status: 400 });
    }

    const authUser = guard.user;
    const actorName =
      (guard.via === 'SESSION' && authUser?.name) ||
      (typeof body?.actorName === 'string' && body.actorName.trim()) ||
      undefined;

    const review = await upsertSampleReviewSql({
      sampleId: sample.id,
      sampleNumber: sample.sampleNumber,
      action: action as 'REQUEST' | 'SHARED_WHATSAPP' | 'MARK_REVIEWED' | 'CLEAR',
      actorName,
      technicianNote: typeof body?.technicianNote === 'string' ? body.technicianNote : undefined,
      supervisorName: typeof body?.supervisorName === 'string' ? body.supervisorName : undefined,
      supervisorPhone: typeof body?.supervisorPhone === 'string' ? body.supervisorPhone : undefined,
      supervisorNote: typeof body?.supervisorNote === 'string' ? body.supervisorNote : undefined,
    });

    const actorWorkstationId = readActorWorkstationId(req);
    if (action !== 'CLEAR' && review) {
      // Zero-PHI SSE notification: only sampleNumber & review status flags
      broadcastEvent('REVIEW', 'UPDATE', sample.id, {
        sampleNumber: sample.sampleNumber,
        reviewStatus: review.status,
        hasNote: Boolean(review.supervisorNote || review.technicianNote),
        eventSubtype: 'SUPERVISOR_REVIEW',
        ...(actorWorkstationId ? { actorWorkstationId } : {}),
      });
    } else if (action === 'CLEAR') {
      broadcastEvent('REVIEW', 'DELETE', sample.id, {
        sampleNumber: sample.sampleNumber,
        ...(actorWorkstationId ? { actorWorkstationId } : {}),
      });
    }

    return NextResponse.json({
      success: true,
      sampleId: sample.id,
      sampleNumber: sample.sampleNumber,
      review,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحديث حالة مراجعة المشرف', {
      logTag: 'SampleReviewPOST',
    });
  }
}
