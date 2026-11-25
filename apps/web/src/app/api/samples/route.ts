import { NextResponse } from 'next/server';
import {
  createSampleSql,
  isSqlitePrimaryEnabled,
  listSamplesSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const patientId = searchParams.get('patientId') || undefined;
    const dateFilter = searchParams.get('dateFilter') || undefined;
    const customDate = searchParams.get('customDate') || undefined;
    const status = searchParams.get('status') || undefined;
    const activePendingOnly = searchParams.get('activePendingOnly') === 'true';
    const unpaidOnly = searchParams.get('unpaidOnly') === 'true' || searchParams.get('debtOnly') === 'true';
    const urgentOnly = searchParams.get('urgentOnly') === 'true' || searchParams.get('urgent') === 'true';
    const query = searchParams.get('query') || searchParams.get('search') || undefined;
    const doctorId = searchParams.get('doctorId') || undefined;
    const includeDeltaCheck = searchParams.get('includeDeltaCheck') !== 'false';
    const pageParam = searchParams.get('page');
    const limitParam = searchParams.get('limit');

    const hasPagination = pageParam !== null || limitParam !== null;
    const result = await listSamplesSql({
      patientId,
      dateFilter,
      customDate,
      status,
      activePendingOnly,
      debtOnly: unpaidOnly,
      urgent: urgentOnly,
      search: query,
      doctorId,
      includeDeltaCheck,
      page: hasPagination ? Number(pageParam || 1) : 1,
      limit: hasPagination ? Number(limitParam || 50) : 200,
    });

    if (hasPagination) {
      return NextResponse.json({
        samples: result.samples,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        stats: result.stats,
      });
    }

    return NextResponse.json(result.samples);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل جلب العينات' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const newSample = await withAuditActor(request, () => createSampleSql(body));

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'CREATE', newSample.id, {
        sampleNumber: newSample.sampleNumber,
        status: newSample.status,
      });
    }

    return NextResponse.json(newSample, { status: 201 });
  } catch (err: any) {
    if (err?.code === 'DUPLICATE_ENTRY' || err?.code === 'DUPLICATE_SAMPLE') {
      return NextResponse.json(
        {
          duplicate: true,
          duplicateSampleNumber: err.duplicateSampleNumber ?? err.existingSampleNumber,
          message: err.message,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { message: err.message || 'فشل إضافة العينة' },
      { status: 500 }
    );
  }
}
