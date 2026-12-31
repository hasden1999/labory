import { NextResponse } from 'next/server';
import { resultPrecondition } from '../../../../../lib/resultSafety';
import {
  lookupSampleByIdOrNumber,
  saveSampleResultsSql,
  SaveSampleResultEntry,
} from '../../../../../lib/repos';
import { broadcastEvent, readActorWorkstationId } from '../../../../../lib/networkDeviceManager';
import { withAuditActor } from '../../../../../lib/auditContext';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

async function handleSaveResults(request: Request, params: { id: string }) {
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/results`,
      method: request.method || 'POST',
    });
    if (!guard.ok) return guard.response;

    let body: any;
    try {
      const text = await request.text();
      if (!text || !text.trim()) {
        body = {};
      } else {
        body = JSON.parse(text);
      }
    } catch {
      return NextResponse.json({ message: 'Malformed serialized string or invalid JSON payload' }, { status: 400 });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      if (Array.isArray(body)) {
        body = { results: body };
      } else {
        return NextResponse.json({ message: 'Invalid payload: body must be an object' }, { status: 400 });
      }
    }

    // AUD-02: Escalate verification status transitions to OWNER / PATHOLOGIST only
    const requestedSampleStatus = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
    const rawItemsPreview: any[] = Array.isArray(body.results)
      ? body.results
      : Array.isArray(body.tests)
        ? body.tests
        : [];
    const requestsVerification =
      requestedSampleStatus === 'VERIFIED' ||
      rawItemsPreview.some((item) => String(item?.status || '').trim().toUpperCase() === 'VERIFIED');
    if (requestsVerification) {
      const verifyGuard = await enforceApiRbac(request, {
        routePath: `/api/samples/${params.id}/results`,
        method: request.method || 'POST',
        allowedRoles: ROLE_GROUPS.OWNER_OR_PATHOLOGIST,
      });
      if (!verifyGuard.ok) return verifyGuard.response;
    }

    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const rawItems: any[] = rawItemsPreview;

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

    const markReady = body.status === 'READY' || body.status === 'COMPLETED' || body.markReady === true;
    const targetStatus =
      typeof body.status === 'string' && body.status.trim() ? body.status.trim() : undefined;

    // AUD-33 / AUD-98: Derive enteredById strictly from verified audit actor AND apply targetStatus atomically in ONE transaction
    const updated = await withAuditActor(request, () =>
      saveSampleResultsSql(existing.id, {
        ...resultPrecondition(request, existing),
        results: normalizedEntries,
        markReady,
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
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const savedReagentAlerts = Array.isArray((updated as any).reagentAlerts)
      ? (updated as any).reagentAlerts
      : [];

    const actorWorkstationId = readActorWorkstationId(request);
    const hasCritical =
      normalizedEntries.some((entry) => Boolean(entry.isCritical)) ||
      (Array.isArray((updated as any).tests) &&
        (updated as any).tests.some((t: any) => Boolean(t?.isCritical)));
    const isCompletedNow =
      markReady ||
      String(updated.status || '').toUpperCase() === 'READY' ||
      String(updated.status || '').toUpperCase() === 'COMPLETED';
    const eventSubtype = hasCritical
      ? 'PANIC_VALUE'
      : isCompletedNow
        ? 'RESULT_READY'
        : 'RESULT_UPDATED';

    broadcastEvent('RESULT', 'UPDATE', updated.id, {
      sampleNumber: updated.sampleNumber,
      status: updated.status,
      isUrgent: Boolean((updated as any).isUrgent),
      hasCritical,
      eventSubtype,
      ...(actorWorkstationId ? { actorWorkstationId } : {}),
    });
    if (normalizedEntries.length > 0) {
      broadcastEvent('INVENTORY', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        reagentAlertsCount: savedReagentAlerts.length,
      });
    }

    return NextResponse.json(updated);
  } catch (err: any) {
    if (err?.code === 'STALE_RESULTS' || err?.code === 'RESULT_CLEAR_CONFIRMATION') {
      return safeApiErrorResponse(err, 'تعذّر حفظ التغييرات بأمان', {
        status: err.status, code: err.code, allowSafeMessage: true,
      });
    }
    return safeApiErrorResponse(err, 'فشل حفظ نتائج التحاليل', { logTag: 'SampleResultsAPI' });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  return handleSaveResults(request, params);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  return handleSaveResults(request, params);
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  return handleSaveResults(request, params);
}
