import { NextResponse } from 'next/server';
import {
  addSampleTestsSql,
  ensureDbReady,
  ensureSampleTubesSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  removeSampleTestSql,
  updateSampleTestIncludePreviousSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { withSqliteRetry } from '../../../../../lib/sqliteLock';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const { testIds, paymentMode = 'DEBT', discountPercent, extraDiscount, priceOverrides } = body || {};

    if (!testIds || !Array.isArray(testIds) || testIds.length === 0) {
      return NextResponse.json({ message: 'يرجى اختيار فحص واحد على الأقل لإضافته' }, { status: 400 });
    }

    const resolvedPaymentMode: 'CASH' | 'DEBT' = paymentMode === 'CASH' ? 'CASH' : 'DEBT';
    const updated = await withAuditActor(request, () =>
      addSampleTestsSql(params.id, {
        testIds,
        discountPercent: discountPercent !== undefined ? Number(discountPercent) : undefined,
        extraDiscount: extraDiscount !== undefined ? Number(extraDiscount) : undefined,
        priceOverrides:
          priceOverrides && typeof priceOverrides === 'object' ? priceOverrides : undefined,
        paymentMode: resolvedPaymentMode,
        rejectAllDuplicates: true,
        includeDeltaCheck: false,
      })
    );

    if (!updated) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    // Defensive guard: adding new tests to a finalized sample always reopens its workflow status
    if (['READY', 'DELIVERED', 'COMPLETED'].includes(updated.status)) {
      updated.status = 'IN_PROGRESS';
    }

    if (isSqlitePrimaryEnabled()) {
      try {
        await ensureSampleTubesSql(String(updated.id), { syncNewTests: true });
      } catch (tubeErr) {
        console.warn('[API /samples/[id]/tests POST] Tube sync note:', tubeErr);
      }
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    if (err?.code === 'DUPLICATE_TEST') {
      return NextResponse.json(
        {
          code: 'DUPLICATE_TEST',
          message: err.message,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ message: err.message || 'فشل إضافة الفحوصات' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    const { searchParams } = new URL(request.url, 'http://localhost');
    let sampleTestId = searchParams.get('sampleTestId') || searchParams.get('testId');

    if (!sampleTestId) {
      try {
        const body = await request.json();
        sampleTestId = body?.sampleTestId || body?.testId;
      } catch {}
    }

    if (!sampleTestId) {
      return NextResponse.json({ message: 'يرجى تحديد الفحص المراد حذفه' }, { status: 400 });
    }

    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if ((sample.tests || []).length <= 1) {
      return NextResponse.json(
        {
          error: 'لا يمكن حذف الفحص الوحيد المتبقي في الزيارة. يمكنك حذف الزيارة بالكامل من سجل المرضى.',
          message: 'لا يمكن حذف الفحص الوحيد المتبقي في الزيارة. يمكنك حذف الزيارة بالكامل من سجل المرضى.',
        },
        { status: 400 }
      );
    }

    const target = (sample.tests || []).find(
      (t: any) => t.id === sampleTestId || t.testId === sampleTestId || t.test?.id === sampleTestId
    );
    if (!target) {
      return NextResponse.json({ message: 'الفحص غير موجود ضمن هذه العينة' }, { status: 404 });
    }

    const updated = await withAuditActor(request, () => removeSampleTestSql(sample.id, target.id));
    if (!updated) {
      return NextResponse.json({ message: 'الفحص غير موجود ضمن هذه العينة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      try {
        await ensureSampleTubesSql(String(updated.id), { syncNewTests: true });
      } catch (tubeErr) {
        console.warn('[API /samples/[id]/tests POST] Tube sync note:', tubeErr);
      }
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'تم حذف التحليل بنجاح',
      sample: updated,
    });
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل حذف الفحص' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const { sampleTestId, testId, includePrevious } = body || {};
    const sample = await lookupSampleByIdOrNumber(params.id);

    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const nextVal = Boolean(includePrevious);
    if (sampleTestId === 'ALL' || testId === 'ALL') {
      if (isSqlitePrimaryEnabled()) {
        const client = await ensureDbReady();
        await withSqliteRetry(
          () =>
            client.sampleTest.updateMany({
              where: { sampleId: sample.id },
              data: { includePrevious: nextVal },
            }),
          'sample-tests-include-prev-all'
        );
      } else {
        for (const t of sample.tests || []) {
          await updateSampleTestIncludePreviousSql(sample.id, t.id, nextVal);
        }
      }
    } else {
      const targetTest = (sample.tests || []).find(
        (t: any) =>
          (sampleTestId && (t.id === sampleTestId || t.testId === sampleTestId || t.test?.id === sampleTestId)) ||
          (testId && (t.id === testId || t.testId === testId || t.test?.id === testId))
      );

      if (!targetTest) {
        return NextResponse.json({ message: 'الفحص غير موجود ضمن هذه العينة' }, { status: 404 });
      }

      await updateSampleTestIncludePreviousSql(sample.id, targetTest.id, nextVal);
    }

    const updated = await lookupSampleByIdOrNumber(sample.id);
    if (isSqlitePrimaryEnabled() && updated) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json(updated || sample);
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل تحديث إعدادات النتائج السابقة' }, { status: 500 });
  }
}
