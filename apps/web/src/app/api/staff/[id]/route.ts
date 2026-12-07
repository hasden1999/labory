import { NextResponse } from 'next/server';
import {
  deleteStaffMemberSql,
  isSqlitePrimaryEnabled,
  recordAuditLogSql,
  updateStaffMemberSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import {
  getClientIpForAuth,
  isValidPinFormat,
  normalizeStaffRole,
  requireRole,
} from '../../../../lib/authSession';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await requireRole(request, ['OWNER'], { sensitiveAdmin: true });
    if (!guard.ok) {
      return guard.response;
    }

    const body = (await request.json()) || {};

    if (body.role !== undefined) {
      const targetRole = normalizeStaffRole(body.role);
      if (targetRole === 'OWNER' && guard.user.role !== 'OWNER') {
        return NextResponse.json(
          { message: 'غير مصرح بترقية الصلاحية إلى مدير المختبر (OWNER)' },
          { status: 403 }
        );
      }
    }

    if (
      body.pin !== undefined &&
      body.pin !== null &&
      String(body.pin).trim().length > 0 &&
      !isValidPinFormat(String(body.pin).trim())
    ) {
      return NextResponse.json(
        { message: 'رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام' },
        { status: 400 }
      );
    }

    const patch: Record<string, any> = {};
    if (body.name !== undefined) patch.name = String(body.name);
    if (body.username !== undefined) patch.username = String(body.username);
    if (body.email !== undefined) patch.email = body.email === null ? null : String(body.email);
    if (body.role !== undefined) patch.role = normalizeStaffRole(body.role);
    if (body.phone !== undefined) patch.phone = body.phone === null ? null : String(body.phone);
    if (body.active !== undefined) patch.active = Boolean(body.active);
    if (typeof body.password === 'string' && body.password.length > 0) patch.password = body.password;
    if (body.pin !== undefined) patch.pin = body.pin === null ? null : String(body.pin).trim();
    if (typeof body.passwordHash === 'string') patch.passwordHash = body.passwordHash;

    const updated = await withAuditActor(request, () => updateStaffMemberSql(params.id, patch));
    if (!updated) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }

    const changes: string[] = [];
    if (patch.role !== undefined) changes.push(`الصلاحية=${updated.role}`);
    if (patch.active !== undefined) changes.push(updated.active ? 'تفعيل الحساب' : 'تعطيل الحساب');
    if (patch.password !== undefined || patch.passwordHash !== undefined) changes.push('تغيير كلمة المرور');
    if (patch.pin !== undefined) changes.push('تحديث رمز PIN');

    await recordAuditLogSql({
      action: 'UPDATE',
      entity: 'STAFF',
      entityId: params.id,
      details: `تحديث بيانات الموظف ${updated.name}${changes.length > 0 ? ` (${changes.join('، ')})` : ''}`,
      userId: guard.user.id,
      userName: guard.user.name,
      ipAddress: getClientIpForAuth(request),
    });

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في تحديث بيانات الموظف' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await requireRole(request, ['OWNER'], { sensitiveAdmin: true });
    if (!guard.ok) {
      return guard.response;
    }

    if (guard.via === 'SESSION' && guard.user.id === params.id) {
      return NextResponse.json(
        { message: 'لا يمكنك حذف حسابك النشط حالياً' },
        { status: 400 }
      );
    }

    const ok = await withAuditActor(request, () => deleteStaffMemberSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }

    await recordAuditLogSql({
      action: 'DELETE',
      entity: 'STAFF',
      entityId: params.id,
      details: `حذف حساب الموظف (${params.id}) وإبطال جميع جلساته`,
      userId: guard.user.id,
      userName: guard.user.name,
      ipAddress: getClientIpForAuth(request),
    });

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حذف الموظف', { logTag: 'staff_id' });
  }
}
