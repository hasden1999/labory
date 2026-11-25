import { NextResponse } from 'next/server';
import {
  addSampleTestsSql,
  ensureDbReady,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  paySampleRemainingSql,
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

    const sample = await lookupSampleByIdOrNumber(params.id);
    if (!sample) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const existingTestIds = new Set((sample.tests || []).map((t: any) => t.testId || t.test?.id));
    const newTestIds = testIds.filter((tid: string) => !existingTestIds.has(tid));

    if (newTestIds.length === 0) {
      const duplicateTestNames = (sample.tests || [])
        .filter((st: any) => testIds.includes(st.testId) || (st.test?.id && testIds.includes(st.test.id)))
        .map((st: any) => st.test?.name || 'فحص')
        .join('، ');
      return NextResponse.json(
        {
          code: 'DUPLICATE_TEST',
          message: `⚠️ تنبيه: الفحص (${duplicateTestNames}) تم اختياره مسبقاً لهذا المريض في نفس الزيارة!`,
        },
        { status: 409 }
      );
    }

    const prevNetTotal = Math.max(0, Number(sample.priceTotal || 0) - Number(sample.discount || 0));

    let updated = await withAuditActor(request, () =>
      addSampleTestsSql(sample.id, {
        testIds: newTestIds,
        discountPercent: discountPercent !== undefined ? Number(discountPercent) : undefined,
        extraDiscount: extraDiscount !== undefined ? Number(extraDiscount) : undefined,
        priceOverrides:
          priceOverrides && typeof priceOverrides === 'object' ? priceOverrides : undefined,
      })
    );

    if (!updated) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    // Adding new tests to a finalized sample always reopens its workflow status
    if (['READY', 'DELIVERED', 'COMPLETED'].includes(sample.status) && updated.status !== 'IN_PROGRESS') {
      updated.status = 'IN_PROGRESS';
    }

    if (paymentMode === 'CASH') {
      const nextNetTotal = Math.max(0, Number(updated.priceTotal || 0) - Number(updated.discount || 0));
      const addedNet = Math.max(0, nextNetTotal - prevNetTotal);
      if (addedNet > 0 && Number(updated.remainingAmount || 0) > 0) {
        const payAmt = Math.min(addedNet, Number(updated.remainingAmount || 0));
        const payRes = await withAuditActor(request, () =>
          paySampleRemainingSql(sample.id, {
            amount: payAmt,
            paymentMethod: 'CASH',
            notes: `قبض فوري لإضافة فحوصات للعينة #${sample.sampleNumber}`,
          })
        );
        if (payRes?.sample) {
          updated = payRes.sample;
        } else {
          updated = (await lookupSampleByIdOrNumber(sample.id)) || updated;
        }
      }
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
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
