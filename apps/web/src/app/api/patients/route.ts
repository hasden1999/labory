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
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import {
  PayloadValidationError,
  validatePayload,
  validationErrorResponse,
} from '../../../lib/inputValidation';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/patients', method: 'GET' });
    if (!guard.ok) return guard.response;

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
    return safeApiErrorResponse(err, 'فشل جلب قائمة المرضى', { logTag: 'PatientsGET' });
  }
}

export async function POST(request: Request) {
  try {
    const guard = await enforceApiRbac(request, { routePath: '/api/patients', method: 'POST' });
    if (!guard.ok) return guard.response;

    const rawBody = await request.json();
    const body = validatePayload(rawBody, {
      name: { type: 'string', required: true, maxLength: 200 },
      phone: { type: 'string', maxLength: 40 },
      age: { type: 'number', min: 0, max: 150 },
      ageMonths: { type: 'number', min: 0, max: 1200 },
      ageDays: { type: 'number', min: 0, max: 36500 },
      gender: { type: 'string', maxLength: 32 },
      birthDate: { type: 'string', maxLength: 64 },
      birthDateEstimated: { type: 'boolean' },
      referringDoctorId: { type: 'string', maxLength: 100 },
      referringDoctorName: { type: 'string', maxLength: 200 },
      companyName: { type: 'string', maxLength: 200 },
      address: { type: 'string', maxLength: 300 },
      notes: { type: 'string', maxLength: 2000 },
      forceDuplicate: { type: 'boolean' },
    });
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
      // AUD-92: Never include PHI (patient name/phone) in SSE event broadcasts
      broadcastEvent('PATIENT', 'CREATE', newPatient.id, { id: newPatient.id });
    }

    return NextResponse.json(newPatient, { status: 201 });
  } catch (err: any) {
    if (err instanceof PayloadValidationError) {
      return validationErrorResponse(err);
    }
    return safeApiErrorResponse(err, 'فشل حفظ بيانات المريض', { logTag: 'PatientsPOST' });
  }
}
