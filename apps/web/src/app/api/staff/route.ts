import { NextResponse } from 'next/server';
import {
  addStaffMemberSql,
  isSqlitePrimaryEnabled,
  listStaffSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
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
    const body = await request.json();
    if (!body?.name || String(body.name).trim().length === 0) {
      return NextResponse.json(
        { message: 'اسم الموظف مطلوب' },
        { status: 400 }
      );
    }
    const created = await withAuditActor(request, () =>
      addStaffMemberSql({
        name: String(body.name),
        username: body.username ? String(body.username) : undefined,
        email: body.email ? String(body.email) : undefined,
        passwordHash: body.passwordHash ? String(body.passwordHash) : undefined,
        role: body.role ? String(body.role) : 'TECH',
        phone: body.phone ? String(body.phone) : undefined,
      })
    );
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
