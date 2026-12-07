import { NextResponse } from 'next/server';
import {
  addSampleTestsSql,
  ensureDbReady,
  ensureSampleTubesSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  recordAuditLogInTx,
  removeSampleTestSql,
  updateSampleTestIncludePreviousSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../../../../../lib/sqliteLock';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/tests`,
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    const body = await request.json();
    const {
      testIds,
      paymentMode = 'DEBT',
      discountPercent,
      extraDiscount,
      priceOverrides,
      allowAddOnAfterPrint,
    } = body || {};

    if (!testIds || !Array.isArray(testIds) || testIds.length === 0) {
      return NextResponse.json({ message: 'يرجى اختيار فحص واحد على الأقل لإضافته' }, { status: 400 });
    }

    const wantsAddOnAfterPrint = allowAddOnAfterPrint === true;
    if (wantsAddOnAfterPrint) {
      const canAddOnAfterPrint =
        guard.authMode === 'SINGLE_USER' ||
        guard.user.role === 'OWNER' ||
        guard.user.role === 'PATHOLOGIST';
      if (!canAddOnAfterPrint) {
        return NextResponse.json(
          {
            success: false,
            code: 'FORBIDDEN_ADD_ON_AFTER_PRINT',
            message: 'إضافة فحوصات إلحاقية (Add-On) بعد طباعة التقرير تتطلب صلاحية المالك أو اختصاصي المختبر.',
          },
          { status: 403 }
        );
      }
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
        allowAddOnAfterPrint: wantsAddOnAfterPrint,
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
      // Tubes are already synchronized atomically inside addSampleTestsSql (AUD-98); fallback only if absent
      if (!Array.isArray((updated as any).tubes)) {
        await ensureSampleTubesSql(String(updated.id), { syncNewTests: true });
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
    return safeApiErrorResponse(err, 'فشل إضافة الفحوصات', { logTag: 'SampleTestsPOST' });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/tests`,
      method: 'DELETE',
    });
    if (!guard.ok) return guard.response;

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

    // AUD-02: Removing a verified/completed test or any test on a verified/delivered sample requires OWNER/PATHOLOGIST
    if (
      sample.status === 'VERIFIED' ||
      sample.status === 'DELIVERED' ||
      target.status === 'VERIFIED' ||
      (target.resultValue != null && String(target.resultValue).trim() !== '')
    ) {
      const strictGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}/tests`,
        method: 'DELETE',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!strictGuard.ok) return strictGuard.response;
    }

    const updated = await withAuditActor(request, () => removeSampleTestSql(sample.id, target.id));
    if (!updated) {
      return NextResponse.json({ message: 'الفحص غير موجود ضمن هذه العينة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      // Tubes are already synchronized atomically inside addSampleTestsSql (AUD-98); fallback only if absent
      if (!Array.isArray((updated as any).tubes)) {
        await ensureSampleTubesSql(String(updated.id), { syncNewTests: true });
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
    return safeApiErrorResponse(err, 'فشل حذف الفحص', { logTag: 'SampleTestsDELETE' });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/tests`,
      method: 'PATCH',
    });
    if (!guard.ok) return guard.response;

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
        await withAuditActor(request, () =>
          withSqliteRetry(
            () =>
              client.$transaction(async (tx) => {
                await tx.sampleTest.updateMany({
                  where: { sampleId: sample.id, status: { not: 'CANCELLED' } },
                  data: { includePrevious: nextVal },
                });
                await recordAuditLogInTx(tx, {
                  action: 'UPDATE',
                  entity: 'SAMPLE',
                  entityId: sample.id,
                  details: {
                    summary: `تعديل إظهار النتائج السابقة لجميع فحوصات العينة #${sample.sampleNumber}`,
                    sampleNumber: sample.sampleNumber,
                    scope: 'ALL',
                    newData: { includePrevious: nextVal },
                  },
                });
              }, SQLITE_TX_OPTIONS),
            'sample-tests-include-prev-all'
          )
        );
      } else {
        for (const t of sample.tests || []) {
          await withAuditActor(request, () => updateSampleTestIncludePreviousSql(sample.id, t.id, nextVal));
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

      await withAuditActor(request, () => updateSampleTestIncludePreviousSql(sample.id, targetTest.id, nextVal));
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
    return safeApiErrorResponse(err, 'فشل تحديث إعدادات النتائج السابقة', { logTag: 'SampleTestsPATCH' });
  }
}
