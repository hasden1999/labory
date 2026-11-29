import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  saveSampleResultsSql,
  SaveSampleResultEntry,
  updateSampleSql,
} from '../../../../../lib/repos';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { withAuditActor } from '../../../../../lib/auditContext';

async function handleSaveResults(request: Request, params: { id: string }) {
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

  const existing = await lookupSampleByIdOrNumber(params.id);
  if (!existing) {
    return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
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

  const markReady = body.status === 'READY' || body.status === 'COMPLETED' || body.markReady === true;

  let updated = await withAuditActor(request, () =>
    saveSampleResultsSql(existing.id, {
      results: normalizedEntries,
      markReady,
      enteredById: body.enteredById,
      notes: body.notes,
    })
  );

  if (!updated) {
    return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
  }

  // Respect explicit requested status override (e.g. 'COMPLETED' or 'DELIVERED') cleanly
  const savedReagentAlerts = Array.isArray((updated as any).reagentAlerts)
    ? (updated as any).reagentAlerts
    : [];
  if (
    typeof body.status === 'string' &&
    body.status.trim() &&
    updated.status !== body.status.trim() &&
    isSqlitePrimaryEnabled()
  ) {
    const statusPatched = await withAuditActor(request, () =>
      updateSampleSql(existing.id, { status: body.status.trim() })
    );
    if (statusPatched) {
      updated = { ...statusPatched, reagentAlerts: savedReagentAlerts };
    }
  }

  broadcastEvent('RESULT', 'UPDATE', updated.id, {
    sampleNumber: updated.sampleNumber,
    status: updated.status,
  });
  if (normalizedEntries.length > 0) {
    broadcastEvent('INVENTORY', 'UPDATE', updated.id, {
      sampleNumber: updated.sampleNumber,
      reagentAlertsCount: savedReagentAlerts.length,
    });
  }

  return NextResponse.json(updated);
}

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  return handleSaveResults(request, params);
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  return handleSaveResults(request, params);
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  return handleSaveResults(request, params);
}
