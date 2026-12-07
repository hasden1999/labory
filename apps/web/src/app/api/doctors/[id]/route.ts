import { NextResponse } from 'next/server';
import {
  deleteDoctorSql,
  getDoctorWithSamplesSql,
  isSqlitePrimaryEnabled,
  updateDoctorSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const rbacGuard = await enforceApiRbac(request, { routePath: '/api/doctors/[id]', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const { searchParams } = new URL(request.url);
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : undefined;
    const dateFilter = searchParams.get('dateFilter') || undefined;
    const doctor = await getDoctorWithSamplesSql(params.id, { limit, dateFilter });

    if (!doctor) {
      return NextResponse.json({ message: 'الطبيب غير موجود' }, { status: 404 });
    }

    return NextResponse.json(doctor);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل بيانات الطبيب', { logTag: 'doctors_id_get' });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/doctors/[id]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updateDoctorSql(params.id, body));

    if (!updated) {
      return NextResponse.json({ message: 'الطبيب غير موجود للتعديل' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', updated.id);
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تعديل بيانات الطبيب', { logTag: 'doctors_id' });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/doctors/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const deleted = await withAuditActor(request, () => deleteDoctorSql(params.id));
    if (!deleted) {
      return NextResponse.json({ message: 'الطبيب غير موجود للحذف' }, { status: 404 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true, message: 'تم حذف الطبيب بنجاح' });
  } catch (err: any) {
    return NextResponse.json(
      {
        message:
          err?.message ||
          'لا يمكن حذف طبيب مرتبط بعينات سابقة. يمكنك إيقاف تفعيله بدلاً من ذلك لحفظ دقة وسجل البيانات.',
      },
      { status: 400 }
    );
  }
}
