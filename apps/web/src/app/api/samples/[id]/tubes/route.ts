import { NextResponse } from 'next/server';
import {
  collectAllSampleTubesSql,
  createAliquotTubeSql,
  ensureSampleTubesSql,
  isSqlitePrimaryEnabled,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent, readActorWorkstationId } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/tubes', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const result = await ensureSampleTubesSql(params.id, { syncNewTests: true });
    if (!result) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }
    return NextResponse.json({
      sampleId: result.sample.id,
      sampleNumber: result.sample.sampleNumber,
      isUrgent: Boolean(result.sample.isUrgent),
      patient: result.sample.patient
        ? {
            id: result.sample.patient.id,
            name: result.sample.patient.name,
            age: result.sample.patient.age,
            ageMonths: result.sample.patient.ageMonths,
            ageDays: result.sample.patient.ageDays,
            gender: result.sample.patient.gender,
            phone: result.sample.patient.phone,
          }
        : null,
      tubes: result.tubes,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر جلب أنابيب العينة', { logTag: 'samples_id_tubes' });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/tubes', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || 'ADD_ALIQUOT').toUpperCase();

    if (action === 'COLLECT_ALL') {
      const tubes = await withAuditActor(request, () =>
        collectAllSampleTubesSql(params.id, body?.actorName)
      );
      if (!tubes) {
        return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
      }
      if (isSqlitePrimaryEnabled()) {
        const actorWorkstationId = readActorWorkstationId(request);
        broadcastEvent('SAMPLE', 'UPDATE', params.id, {
          tubeAction: 'COLLECT_ALL',
          eventSubtype: 'TUBES_COLLECTED',
          ...(tubes[0]?.sampleNumber !== undefined ? { sampleNumber: tubes[0].sampleNumber } : {}),
          ...(actorWorkstationId ? { actorWorkstationId } : {}),
        });
      }
      return NextResponse.json({ success: true, tubes });
    }

    const tube = await withAuditActor(request, () =>
      createAliquotTubeSql(params.id, {
        tubeCode: body?.tubeCode,
        departmentName: body?.departmentName,
        notes: body?.notes,
        parentTubeId: body?.parentTubeId,
        tests: Array.isArray(body?.tests) ? body.tests : undefined,
      })
    );

    if (!tube) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', tube.sampleId, {
        tubeAction: 'ADD_ALIQUOT',
        tubeId: tube.id,
        barcode: tube.barcode,
      });
    }

    return NextResponse.json({ success: true, tube }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'تعذر إنشاء الأنبوب الإضافي' },
      { status: 400 }
    );
  }
}
