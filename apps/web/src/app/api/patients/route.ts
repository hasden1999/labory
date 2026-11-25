import { NextResponse } from 'next/server';
import {
  createPatientSql,
  ensureDbReady,
  isSqlitePrimaryEnabled,
  listPatientsPagedSql,
  normalizeArabic,
  normalizePhone,
  searchPatientsSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';
import { withSqliteRetry } from '../../../lib/sqliteLock';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const pageParam = url.searchParams.get('page');
    const limitParam = url.searchParams.get('limit');
    const search = (url.searchParams.get('q') || url.searchParams.get('query') || '').trim();
    const onlyWithDebt = url.searchParams.get('onlyWithDebt') === 'true';
    const referringDoctorId = url.searchParams.get('referringDoctorId') || undefined;

    const hasPagination = pageParam !== null || limitParam !== null;
    const result = await listPatientsPagedSql({
      search,
      page: hasPagination ? Number(pageParam || 1) : 1,
      limit: hasPagination ? Number(limitParam || 50) : 200,
      onlyWithDebt,
      referringDoctorId,
    });

    const headers = {
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    };

    if (hasPagination) {
      return NextResponse.json(
        {
          patients: result.patients,
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
        },
        { headers }
      );
    }

    return NextResponse.json(result.patients, { headers });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل جلب قائمة المرضى' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body?.name?.trim()) {
      return NextResponse.json({ message: 'يرجى إدخال اسم المريض' }, { status: 400 });
    }

    const candidateName = body.name.trim();
    const normName = normalizeArabic(candidateName);
    const cleanPhone = normalizePhone(body.phone) || '';

    // Duplicate Check: if identical patient was created in the last 3 minutes
    if (!body.forceDuplicate) {
      const threeMinAgo = new Date(Date.now() - 180000);
      if (isSqlitePrimaryEnabled()) {
        const client = await ensureDbReady();
        const candidates = await withSqliteRetry(
          () =>
            client.patient.findMany({
              where: {
                isDeleted: false,
                normalizedName: normName,
                createdAt: { gte: threeMinAgo },
              },
              take: 5,
            }),
          'patient-duplicate-check'
        );
        const duplicate = candidates.find((p) => {
          const pPhone = normalizePhone(p.normalizedPhone || p.phone) || '';
          if (cleanPhone && pPhone) return cleanPhone === pPhone;
          return true;
        });
        if (duplicate) {
          return NextResponse.json(
            {
              duplicate: true,
              duplicatePatientId: duplicate.id,
              message: `تم تسجيل المريض (${duplicate.name}) للتو قبل أقل من 3 دقائق. تم منع التكرار لحماية السجلات.`,
            },
            { status: 409 }
          );
        }
      } else {
        const candidates = await searchPatientsSql(normName, { limit: 10 });
        const duplicate = candidates.find((p: any) => {
          const createdTime = new Date(p.createdAt || '').getTime();
          if (isNaN(createdTime) || Date.now() - createdTime > 180000) return false;
          const sameName = normalizeArabic(p.name || '') === normName;
          const pPhone = normalizePhone(p.phone || '');
          if (cleanPhone && pPhone) return sameName && cleanPhone === pPhone;
          return sameName;
        });
        if (duplicate) {
          return NextResponse.json(
            {
              duplicate: true,
              duplicatePatientId: duplicate.id,
              message: `تم تسجيل المريض (${duplicate.name}) للتو قبل أقل من 3 دقائق. تم منع التكرار لحماية السجلات.`,
            },
            { status: 409 }
          );
        }
      }
    }

    const newPatient = await withAuditActor(request, () =>
      createPatientSql({
        name: body.name,
        phone: body.phone,
        age: body.age,
        ageMonths: body.ageMonths,
        ageDays: body.ageDays,
        gender: body.gender,
        birthDate: body.birthDate,
        birthDateEstimated: body.birthDateEstimated,
        referringDoctorId: body.referringDoctorId,
        referringDoctorName: body.referringDoctorName,
        companyName: body.companyName,
        address: body.address,
        notes: body.notes,
      })
    );

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('PATIENT', 'CREATE', newPatient.id, { name: newPatient.name });
    }

    return NextResponse.json(newPatient, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل حفظ بيانات المريض' },
      { status: 500 }
    );
  }
}
