import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupTubeByBarcodeSql,
  updateTubeStatusSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tubes/lookup', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const barcode = String(searchParams.get('barcode') || searchParams.get('q') || '').trim();
    if (!barcode) {
      return NextResponse.json({ message: 'يرجى تمرير رمز الباركود' }, { status: 400 });
    }

    const found = await lookupTubeByBarcodeSql(barcode);
    if (!found) {
      return NextResponse.json(
        { message: `لم يتم العثور على عينة أو أنبوب مطابق للباركود (${barcode})` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      matchedBy: found.matchedBy,
      tube: found.tube,
      allTubes: found.allTubes,
      sample: {
        id: found.sample.id,
        sampleNumber: found.sample.sampleNumber,
        status: found.sample.status,
        isUrgent: Boolean(found.sample.isUrgent),
        createdAt: found.sample.createdAt,
        patient: found.sample.patient
          ? {
              id: found.sample.patient.id,
              name: found.sample.patient.name,
              age: found.sample.patient.age,
              ageMonths: found.sample.patient.ageMonths,
              ageDays: found.sample.patient.ageDays,
              gender: found.sample.patient.gender,
              phone: found.sample.patient.phone,
            }
          : null,
        testsCount: Array.isArray(found.sample.tests) ? found.sample.tests.length : 0,
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر البحث عن الباركود', { logTag: 'tubes_lookup' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tubes/lookup', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json().catch(() => ({}));
    const barcode = String(body?.barcode || '').trim();
    const action = String(body?.action || 'RECEIVE').trim().toUpperCase();
    if (!barcode) {
      return NextResponse.json({ message: 'يرجى مسح الباركود' }, { status: 400 });
    }

    const found = await lookupTubeByBarcodeSql(barcode);
    if (!found || !found.tube) {
      return NextResponse.json(
        { message: `باركود غير معروف: ${barcode}` },
        { status: 404 }
      );
    }

    if (action === 'RECEIVE' || action === 'COLLECT' || action === 'IN_ANALYSIS') {
      const updated = await withAuditActor(request, () =>
        updateTubeStatusSql(found.tube!.id, {
          action: action as any,
          actorName: body?.actorName,
        })
      );
      if (updated && isSqlitePrimaryEnabled()) {
        broadcastEvent('SAMPLE', 'UPDATE', found.sample.id, {
          tubeId: updated.tube.id,
          tubeAction: action,
          tubeStatus: updated.tube.status,
        });
      }
      return NextResponse.json({
        success: true,
        matchedBy: found.matchedBy,
        tube: updated?.tube || found.tube,
        sample: {
          id: found.sample.id,
          sampleNumber: found.sample.sampleNumber,
          patientName: found.sample.patient?.name || '',
        },
      });
    }

    return NextResponse.json({
      success: true,
      matchedBy: found.matchedBy,
      tube: found.tube,
      sample: {
        id: found.sample.id,
        sampleNumber: found.sample.sampleNumber,
        patientName: found.sample.patient?.name || '',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل معالجة مسح الباركود', { logTag: 'tubes_lookup' });
  }
}
