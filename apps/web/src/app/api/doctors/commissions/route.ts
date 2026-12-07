import { NextResponse } from 'next/server';
import { getDoctorsCommissionSummarySql } from '../../../../lib/repos';
import { requireRole } from '../../../../lib/authSession';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const authGuard = await requireRole(request, [
      'OWNER',
      'ACCOUNTANT',
      'PATHOLOGIST',
      'RECEPTION',
    ]);
    if (!authGuard.ok) {
      return authGuard.response;
    }

    const { searchParams } = new URL(request.url);
    const periodType = searchParams.get('period') || searchParams.get('periodType') || 'month';
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const weekOffset = searchParams.get('weekOffset');
    const year = searchParams.get('year');
    const month = searchParams.get('month');
    const search = searchParams.get('search') || searchParams.get('query');
    const activeOnlyRaw = searchParams.get('activeOnly');
    const activeOnly = activeOnlyRaw === '1' || activeOnlyRaw === 'true';

    const result = await getDoctorsCommissionSummarySql({
      periodType,
      startDate,
      endDate,
      weekOffset,
      year,
      month,
      search,
      activeOnly,
    });

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err: any) {
    console.error('[DoctorsCommissionsAPI] GET error:', err);
    return safeApiErrorResponse(err, 'فشل تحميل ملخص نسب الأطباء', { logTag: 'doctors_commissions' });
  }
}
