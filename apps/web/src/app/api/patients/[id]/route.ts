import { NextResponse } from 'next/server';
import {
  deletePatientSql,
  getPatientDetailSql,
  isSqlitePrimaryEnabled,
  updatePatientSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/patients/[id]', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const patient = await getPatientDetailSql(params.id);

    if (!patient) {
      return NextResponse.json({ message: 'المريض غير موجود' }, { status: 404 });
    }

    const samples = Array.isArray(patient.samples) ? patient.samples : [];
    const totalBilled =
      patient.totalBilled ??
      samples.reduce((sum: number, s: any) => sum + ((s.priceTotal || 0) - (s.discount || 0)), 0);
    const totalPaid =
      patient.totalPaid ??
      samples.reduce((sum: number, s: any) => sum + (s.paidAmount || 0), 0);
    const outstandingDebt =
      patient.outstandingDebt ??
      samples.reduce((sum: number, s: any) => sum + (s.remainingAmount || 0), 0);

    let abnormalFlags: string[] = Array.isArray(patient.abnormalFlags) ? patient.abnormalFlags : [];
    if (abnormalFlags.length === 0) {
      const collected: string[] = [];
      for (const s of samples) {
        for (const t of s.tests || []) {
          if (t.isAbnormal) {
            const testName = t.test?.name || t.testName || t.test?.code || t.code || 'Test';
            collected.push(`${testName} (${t.resultValue || 'Abnormal'})`);
          }
        }
      }
      abnormalFlags = Array.from(new Set(collected));
    }

    return NextResponse.json({
      ...patient,
      samples,
      visitsCount: patient.visitCount ?? samples.length,
      visitCount: patient.visitCount ?? samples.length,
      totalBilled,
      totalPaid,
      outstandingDebt: Math.max(0, outstandingDebt),
      abnormalFlags,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب بيانات المريض', { logTag: 'patients_id' });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/patients/[id]', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const updated = await withAuditActor(request, () => updatePatientSql(params.id, body));

    if (!updated) {
      return NextResponse.json({ message: 'المريض غير موجود للتعديل' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('PATIENT', 'UPDATE', updated.id, { name: updated.name });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل تحديث بيانات المريض' },
      { status: 400 }
    );
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/patients/[id]', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return PATCH(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/patients/[id]', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const success = await withAuditActor(request, () => deletePatientSql(params.id));
    if (!success) {
      return NextResponse.json({ message: 'المريض غير موجود للحذف' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('PATIENT', 'DELETE', params.id);
    }

    return NextResponse.json({ success: true, message: 'تم حذف المريض بنجاح' });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حذف المريض', { logTag: 'patients_id' });
  }
}
