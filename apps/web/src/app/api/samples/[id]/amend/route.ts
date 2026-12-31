import { NextResponse } from 'next/server';
import { resultPrecondition } from '../../../../../lib/resultSafety';
import {
  amendSampleResultsSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  SaveSampleResultEntry,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

/**
 * Batch 7B (AUD-31 / AUD-123): Formal post-print / post-verification clinical report amendment.
 * Restricted strictly to OWNER or PATHOLOGIST. Requires a documented reason (>= 5 chars),
 * snapshots the prior report into SampleAmendment, increments reportVersion, and appends AMEND AuditLog.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/amend`,
      method: 'POST',
      allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
    });
    if (!guard.ok) return guard.response;

    let body: any;
    try {
      const text = await request.text();
      body = text && text.trim() ? JSON.parse(text) : {};
    } catch {
      return NextResponse.json(
        { success: false, code: 'INVALID_JSON', message: 'بيانات JSON غير صالحة' },
        { status: 400 }
      );
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, code: 'INVALID_PAYLOAD', message: 'صيغة الطلب غير صالحة' },
        { status: 400 }
      );
    }

    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_AMENDMENT_REASON',
          message: 'يجب إدخال سبب واضح ومفصل للتعديل الرسمي (5 أحرف على الأقل).',
        },
        { status: 400 }
      );
    }

    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    const rawItems: any[] = Array.isArray(body.results)
      ? body.results
      : Array.isArray(body.tests)
        ? body.tests
        : [];

    const normalizedEntries: SaveSampleResultEntry[] = [];
    for (const r of rawItems) {
      if (!r || typeof r !== 'object') continue;
      const targetId = r.sampleTestId || r.id || r.testId;
      const targetCode = r.testCode;
      if (!targetId && !targetCode && !r.testId) continue;

      const matched = (existing.tests || []).find(
        (t: any) =>
          (targetId && (t.id === targetId || t.testId === targetId)) ||
          (r.testId && t.testId === r.testId) ||
          (targetCode && (t.code === targetCode || t.test?.code === targetCode))
      );
      if (!matched) continue;

      normalizedEntries.push({
        id: matched.id,
        sampleTestId: matched.id,
        testId: matched.testId,
        resultValue: r.resultValue,
        notes: r.notes,
        technicianNotes: r.technicianNotes,
        crystals: r.crystals,
        interpretation: r.interpretation,
        isAbnormal: r.isAbnormal,
        isCritical: r.isCritical,
        includePrevious: r.includePrevious,
        isDirectOverride: r.isDirectOverride,
        status: r.status,
      });
    }

    const targetStatus =
      typeof body.status === 'string' && body.status.trim() ? body.status.trim() : undefined;

    const updated = await withAuditActor(request, () =>
      amendSampleResultsSql(existing.id, {
        ...resultPrecondition(request, existing),
        reason,
        results: normalizedEntries,
        targetStatus,
        notes: body.notes,
        ...(body.clinicalContext !== undefined
          ? { clinicalContext: body.clinicalContext }
          : body.clinicalContextJson !== undefined
            ? { clinicalContext: body.clinicalContextJson }
            : {}),
      })
    );

    if (!updated) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        status: updated.status,
        reportVersion: updated.reportVersion,
        amended: true,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    if (err?.code === 'STALE_RESULTS' || err?.code === 'RESULT_CLEAR_CONFIRMATION') {
      return safeApiErrorResponse(err, 'تعذّر حفظ التغييرات بأمان', {
        status: err.status, code: err.code, allowSafeMessage: true,
      });
    }
    return safeApiErrorResponse(err, 'فشل إصدار التقرير الطبي المنقّح', {
      logTag: 'SampleAmendAPI',
    });
  }
}
