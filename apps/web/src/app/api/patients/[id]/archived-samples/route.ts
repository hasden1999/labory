import { NextResponse } from 'next/server';
import {
  getPatientArchivedSamplesSql,
  lookupArchivedSampleSql,
} from '../../../../../lib/archiveEngine';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, {
    routePath: `/api/patients/${params.id}/archived-samples`,
    method: 'GET',
  });
  if (!rbacGuard.ok) return rbacGuard.response;

  try {
    const patientId = String(params.id || '').trim();
    if (!patientId) {
      return NextResponse.json({ message: 'معرّف المريض مطلوب' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url, 'http://localhost');
    const sampleId = searchParams.get('sampleId')?.trim() || '';
    const archiveYear = searchParams.get('archiveYear')?.trim() || '';

    if (sampleId) {
      const hydrated = await lookupArchivedSampleSql(sampleId, archiveYear || undefined);
      if (!hydrated || String(hydrated.sample.patientId) !== patientId) {
        return NextResponse.json(
          { message: 'لم يتم العثور على الزيارة المؤرشفة لهذا المريض' },
          { status: 404 }
        );
      }
      return NextResponse.json(hydrated);
    }

    const list = await getPatientArchivedSamplesSql(patientId);
    return NextResponse.json(list);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب أرشيف زيارات المريض', {
      logTag: 'PatientArchivedSamplesGET',
      allowSafeMessage: true,
    });
  }
}
