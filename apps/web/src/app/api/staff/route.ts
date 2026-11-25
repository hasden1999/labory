import { NextResponse } from 'next/server';
import {
  addStaffMemberSql,
  isSqlitePrimaryEnabled,
  listStaffSql,
  recordAuditLogSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';
import {
  getAuthModeSql,
  getClientIpForAuth,
  isValidPinFormat,
  normalizeStaffRole,
  requireRole,
} from '../../../lib/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const authMode = await getAuthModeSql();
    const guard =
      authMode === 'MULTI_USER'
        ? await requireRole(request, ['OWNER'])
        : await requireRole(request);
    if (!guard.ok) {
      return guard.response;
    }

    const staff = await listStaffSql();
    return NextResponse.json(staff);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في جلب قائمة الموظفين' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const guard = await requireRole(request, ['OWNER'], { sensitiveAdmin: true });
    if (!guard.ok) {
      return guard.response;
    }

    const body = await request.json();
    if (!body?.name || String(body.name).trim().length === 0) {
      return NextResponse.json(
        { message: 'اسم الموظف مطلوب' },
        { status: 400 }
      );
    }

    const requestedRole = normalizeStaffRole(body.role || 'TECHNICIAN');
    if (requestedRole === 'OWNER' && guard.user.role !== 'OWNER') {
      return NextResponse.json(
        { message: 'غير مصرح بإنشاء حساب بصلاحية مدير المختبر (OWNER)' },
        { status: 403 }
      );
    }

    if (body.pin !== undefined && String(body.pin).trim().length > 0 && !isValidPinFormat(String(body.pin).trim())) {
      return NextResponse.json(
        { message: 'رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام' },
        { status: 400 }
      );
    }

    const created = await withAuditActor(request, () =>
      addStaffMemberSql({
        name: String(body.name),
        username: body.username ? String(body.username) : undefined,
        email: body.email ? String(body.email) : undefined,
        password: typeof body.password === 'string' && body.password.length > 0 ? body.password : undefined,
        pin: body.pin !== undefined && String(body.pin).trim().length > 0 ? String(body.pin).trim() : undefined,
        passwordHash:
          typeof body.passwordHash === 'string' && body.passwordHash.trim().length > 0
            ? body.passwordHash
            : undefined,
        role: requestedRole,
        phone: body.phone ? String(body.phone) : undefined,
      })
    );

    await recordAuditLogSql({
      action: 'CREATE',
      entity: 'STAFF',
      entityId: created.id,
      details: `إضافة موظف جديد: ${created.name} (${created.username}) بصلاحية ${created.role}`,
      userId: guard.user.id,
      userName: guard.user.name,
      ipAddress: getClientIpForAuth(request),
    });

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', created.id);
    }
    return NextResponse.json(created, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في إضافة الموظف' },
      { status: 500 }
    );
  }
}
