import { NextResponse } from 'next/server';
import {
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
  markSamplePrintedSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import { parseReportDateOverride } from '../../../../../lib/formatters';

export const dynamic = 'force-dynamic';

/**
 * Batch 7B (AUD-31 / AUD-123): Records confirmed report printing, increments printCount,
 * freezes patientAgeSnapshot/patientGenderSnapshot on first print, and enforces post-print lock.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/mark-printed`,
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    let body: any = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      body = {};
    }

    const existing = await lookupSampleByIdOrNumber(params.id);
    if (!existing) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    const parsedCustomDate = parseReportDateOverride(
      typeof body?.customReportDate === 'string' ? body.customReportDate : undefined,
      existing.createdAt
    );

    const updated = await withAuditActor(request, () =>
      markSamplePrintedSql(existing.id, {
        source: typeof body?.source === 'string' ? body.source.slice(0, 64) : 'api',
        section: typeof body?.section === 'string' ? body.section.slice(0, 32) : 'all',
        paperSize: typeof body?.paperSize === 'string' ? body.paperSize.slice(0, 8) : 'A4',
        hidePrevious: body?.hidePrevious !== undefined ? Boolean(body.hidePrevious) : undefined,
        ...(parsedCustomDate ? { customReportDate: parsedCustomDate.localDateTime } : {}),
      })
    );

    if (!updated) {
      return NextResponse.json({ success: false, message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'UPDATE', updated.id, {
        sampleNumber: updated.sampleNumber,
        printCount: updated.printCount,
        printedAt: updated.printedAt,
      });
    }

    return NextResponse.json({
      success: true,
      sampleId: updated.id,
      sampleNumber: updated.sampleNumber,
      printedAt: updated.printedAt,
      printCount: updated.printCount,
      reportVersion: updated.reportVersion,
      patientAgeSnapshot: updated.patientAgeSnapshot,
      patientGenderSnapshot: updated.patientGenderSnapshot,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل توثيق طباعة التقرير', {
      logTag: 'SampleMarkPrintedAPI',
    });
  }
}
