import { NextRequest, NextResponse } from 'next/server';
import { ensureDbReady } from '../../../../lib/repos/dbMode';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import {
  listSampleReviewsSql,
  type SupervisorReviewStatus,
} from '../../../../lib/supervisorReviewStore';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const guard = await enforceApiRbac(req, {
      routePath: '/api/samples/reviews',
      method: 'GET',
      allowViewerDevice: true,
    });
    if (!guard.ok) return guard.response;

    const statusParam = (req.nextUrl.searchParams.get('status') || 'ALL').toUpperCase();
    const validStatus: SupervisorReviewStatus | 'ALL' =
      statusParam === 'REQUESTED' || statusParam === 'SHARED_WHATSAPP' || statusParam === 'REVIEWED'
        ? statusParam
        : 'ALL';
    const limitParam = Number(req.nextUrl.searchParams.get('limit') || 60);

    const records = await listSampleReviewsSql({
      status: validStatus,
      limit: Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 60,
    });

    if (records.length === 0) {
      return NextResponse.json({
        items: [],
        pendingCount: 0,
      });
    }

    const client = await ensureDbReady();
    const ids = records.map((r) => r.sampleId);
    const samples = await client.sample.findMany({
      where: { id: { in: ids }, isDeleted: false },
      select: {
        id: true,
        sampleNumber: true,
        status: true,
        isUrgent: true,
        createdAt: true,
        patient: {
          select: {
            id: true,
            name: true,
            age: true,
            ageMonths: true,
            ageDays: true,
            gender: true,
            phone: true,
          },
        },
        tests: {
          select: {
            id: true,
            resultValue: true,
            isAbnormal: true,
            isCritical: true,
            test: { select: { code: true, name: true } },
          },
        },
      },
    });

    const sampleById = new Map<string, any>();
    for (const s of samples) {
      sampleById.set(s.id, s);
    }

    const items = records
      .map((rec) => {
        const s = sampleById.get(rec.sampleId);
        if (!s) return null;
        const abnormalTests = (s.tests || [])
          .filter((t: any) => Boolean(t.isAbnormal || t.isCritical))
          .map((t: any) => String(t.test?.code || t.test?.name || '').trim())
          .filter(Boolean);
        return {
          ...rec,
          sampleNumber: s.sampleNumber,
          sampleStatus: s.status,
          isUrgent: Boolean(s.isUrgent),
          sampleCreatedAt: s.createdAt,
          patient: s.patient || null,
          testsCount: Array.isArray(s.tests) ? s.tests.length : 0,
          abnormalTests,
          hasCritical: (s.tests || []).some((t: any) => Boolean(t.isCritical)),
        };
      })
      .filter(Boolean);

    const pendingCount = items.filter(
      (i: any) => i.status === 'REQUESTED' || i.status === 'SHARED_WHATSAPP'
    ).length;

    return NextResponse.json({
      items,
      pendingCount,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل قائمة مراجعات المشرف', {
      logTag: 'SampleReviewsGET',
    });
  }
}
