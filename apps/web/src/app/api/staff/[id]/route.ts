import { NextResponse } from 'next/server';
import {
  deleteStaffMemberSql,
  isSqlitePrimaryEnabled,
  updateStaffMemberSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import {
  isValidPinFormat,
  normalizeStaffRole,
} from '../../../../lib/authSession';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/staff/${params.id}`,
      method: 'PATCH',
    });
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
      if (guard.via === 'SESSION' && guard.user.id === params.id && targetRole !== 'OWNER') {
        return NextResponse.json(
          { message: 'لا يمكنك تخفيض صلاحية حسابك النشط حالياً' },
          { status: 400 }
        );
      }
    }

    if (body.active === false && guard.via === 'SESSION' && guard.user.id === params.id) {
      return NextResponse.json(
        { message: 'لا يمكنك تعطيل حسابك النشط حالياً' },
        { status: 400 }
      );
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

    // updateStaffMemberSql atomically updates Staff + SystemKV PIN + revokes sessions + writes AuditLog
    const updated = await withAuditActor(request, () => updateStaffMemberSql(params.id, patch));
    if (!updated) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', params.id);
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في تحديث بيانات الموظف', {
      status: 400,
      logTag: 'staff_id_patch',
      allowSafeMessage: true,
    });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/staff/${params.id}`,
      method: 'DELETE',
    });
    if (!guard.ok) {
      return guard.response;
    }

    if (guard.via === 'SESSION' && guard.user.id === params.id) {
      return NextResponse.json(
        { message: 'لا يمكنك حذف حسابك النشط حالياً' },
        { status: 400 }
      );
    }

    // deleteStaffMemberSql atomically soft-disables Staff + revokes sessions + clears PIN + writes AuditLog
    const ok = await withAuditActor(request, () => deleteStaffMemberSql(params.id));
    if (!ok) {
      return NextResponse.json({ message: 'الموظف غير موجود' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'DELETE', params.id);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حذف الموظف', {
      status: 400,
      logTag: 'staff_id',
      allowSafeMessage: true,
    });
  }
}
