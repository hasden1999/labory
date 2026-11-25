import { NextResponse } from 'next/server';
import {
  createDoctorSql,
  getDoctorsLiteSql,
  getDoctorsWithStatsSql,
  isSqlitePrimaryEnabled,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = request?.url ? new URL(request.url) : null;
  const lite = url?.searchParams.get('lite');
  if (lite === '1' || lite === 'true') {
    const doctors = await getDoctorsLiteSql();
    return NextResponse.json(doctors);
  }
  const doctorsWithStats = await getDoctorsWithStatsSql();
  return NextResponse.json(doctorsWithStats);
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body.name || !body.name.trim()) {
      return NextResponse.json({ message: 'اسم الطبيب مطلوب' }, { status: 400 });
    }

    const newDoctor = await withAuditActor(request, () =>
      createDoctorSql({
        name: body.name.trim(),
        phone: body.phone || '',
        specialty: body.specialty || 'General',
        commissionPercent: body.commissionPercent !== undefined ? Number(body.commissionPercent) : 10,
        clinicAddress: body.clinicAddress || '',
        notes: body.notes || '',
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', newDoctor.id);
    }

    return NextResponse.json(newDoctor, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل إضافة الطبيب' }, { status: 500 });
  }
}