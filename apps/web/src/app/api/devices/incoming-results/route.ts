import { NextResponse } from 'next/server';
import {
  clampLimit,
  dismissIncomingResultSql,
  ensureDbReady,
  getSampleCbcHistogramsSql,
  isSqlitePrimaryEnabled,
  listIncomingResultsSql,
} from '../../../../lib/repos';
import { parseDeviceMessages, sanitizeHistograms } from '../../../../lib/deviceEngine';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { withSqliteRetry } from '../../../../lib/sqliteLock';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

interface ParsedFramePreview {
  items: Array<{
    testCode: string;
    testName?: string;
    value: string;
    unit?: string;
    flags?: string;
    isAbnormal?: boolean;
    isCritical?: boolean;
  }>;
  hasHistograms: boolean;
}

function getParsedFramePreview(
  cache: Map<string, ParsedFramePreview>,
  protocol: string,
  rawFrame?: string | null
): ParsedFramePreview | null {
  if (!rawFrame || !rawFrame.trim()) return null;
  const cacheKey = `${protocol || 'HL7_V2'}::${rawFrame}`;
  const existing = cache.get(cacheKey);
  if (existing) return existing;

  try {
    const parsedMsgs = parseDeviceMessages(protocol || 'HL7_V2', rawFrame);
    const allItems: ParsedFramePreview['items'] = [];
    let hasHistograms = false;
    for (const msg of parsedMsgs) {
      if (sanitizeHistograms(msg.histograms)) hasHistograms = true;
      for (const item of msg.items || []) {
        allItems.push({
          testCode: item.testCode,
          testName: item.testName,
          value: item.value,
          unit: item.unit,
          flags: item.flags,
          isAbnormal: item.isAbnormal,
          isCritical: item.isCritical,
        });
      }
    }
    const preview: ParsedFramePreview = {
      items: allItems.slice(0, 64),
      hasHistograms,
    };
    cache.set(cacheKey, preview);
    return preview;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/incoming-results', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);

    // Lightweight fast-path for CbcModal to fetch stored CBC histograms for a sample
    const histogramsForSampleId =
      searchParams.get('histogramsForSampleId') || searchParams.get('sampleIdForHistograms');
    if (histogramsForSampleId && histogramsForSampleId.trim()) {
      const histograms = await getSampleCbcHistogramsSql(histogramsForSampleId.trim());
      return NextResponse.json({
        sampleId: histogramsForSampleId.trim(),
        histograms,
      });
    }

    const limit = clampLimit(searchParams.get('limit'), 80, 200);
    const status = searchParams.get('status') || 'ALL';
    const deviceId = searchParams.get('deviceId') || undefined;

    const [rows, pendingCount] = await Promise.all([
      listIncomingResultsSql({ limit, status, deviceId }),
      (async () => {
        const client = await ensureDbReady();
        return withSqliteRetry(
          () =>
            client.incomingResult.count({
              where: {
                status: 'PENDING',
                ...(deviceId ? { deviceId } : {}),
              },
            }),
          'device-incoming-pending-count'
        );
      })(),
    ]);

    const frameCache = new Map<string, ParsedFramePreview>();
    const enrichedResults = rows.map((r) => {
      const preview = getParsedFramePreview(frameCache, r.protocol, r.rawFrame);
      const hasConflict = String(r.flags || '').includes('CONFLICT_VERIFIED');
      return {
        ...r,
        hasConflict,
        hasHistograms: Boolean(preview?.hasHistograms),
        parsedItemsPreview:
          preview && preview.items.length > 0
            ? preview.items
            : [
                {
                  testCode: r.testCode,
                  testName: r.testName,
                  value: r.resultValue,
                  unit: r.unit ?? undefined,
                  flags: r.flags ?? undefined,
                  isAbnormal: r.isAbnormal,
                  isCritical: r.isCritical,
                },
              ],
      };
    });

    // Build clean grouped inbox packets so multi-parameter runs (e.g. 21-param CBC) appear as 1 actionable row
    const groupMap = new Map<string, any>();
    for (const r of enrichedResults) {
      const groupKey = r.rawFrame
        ? `${r.deviceId}::${r.status}::${r.sampleBarcode || r.sampleNumber || ''}::${r.rawFrame}`
        : `single::${r.id}`;
      let grp = groupMap.get(groupKey);
      if (!grp) {
        grp = {
          id: r.id,
          itemIds: [],
          deviceId: r.deviceId,
          deviceName: r.deviceName,
          protocol: r.protocol,
          sampleNumber: r.sampleNumber,
          sampleBarcode: r.sampleBarcode,
          patientName: r.patientName,
          status: r.status,
          receivedAt: r.receivedAt,
          matchedSampleId: r.matchedSampleId,
          matchedSampleNumber: r.matchedSampleNumber,
          hasConflict: r.hasConflict,
          conflictNote: r.hasConflict ? r.flags : null,
          hasHistograms: r.hasHistograms,
          items: [],
        };
        groupMap.set(groupKey, grp);
      }
      grp.itemIds.push(r.id);
      if (r.hasConflict) {
        grp.hasConflict = true;
        if (!grp.conflictNote) grp.conflictNote = r.flags;
      }
      if (r.hasHistograms) grp.hasHistograms = true;
      grp.items.push({
        id: r.id,
        testCode: r.testCode,
        testName: r.testName,
        resultValue: r.resultValue,
        unit: r.unit,
        flags: r.flags,
        isAbnormal: r.isAbnormal,
        isCritical: r.isCritical,
      });
    }

    const groups = Array.from(groupMap.values());
    const pendingGroupsCount = groups.filter((g) => g.status === 'PENDING').length;

    return NextResponse.json({
      results: enrichedResults,
      groups,
      pendingCount,
      pendingGroupsCount,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب سجل النتائج الواردة', { logTag: 'devices_incoming_results' });
  }
}

export async function PATCH(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/incoming-results', method: 'PATCH' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ message: 'معرّف النتيجة مطلوب للتجاهل' }, { status: 400 });
    }

    const dismissSiblingBatch = body?.dismissBatch !== false;
    const res = await withAuditActor(request, () =>
      dismissIncomingResultSql(id, { dismissSiblingBatch })
    );
    if (!res.success) {
      return NextResponse.json({ message: res.message }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', id);
    }

    return NextResponse.json({
      success: true,
      dismissedCount: res.dismissedCount,
      message: res.message,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تجاهل النتيجة الواردة', { logTag: 'devices_incoming_results' });
  }
}

export async function DELETE(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/incoming-results', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const id = String(searchParams.get('id') || body?.id || '').trim();
    if (!id) {
      return NextResponse.json({ message: 'معرّف النتيجة مطلوب' }, { status: 400 });
    }

    const dismissSiblingBatch =
      searchParams.get('dismissBatch') !== 'false' && body?.dismissBatch !== false;
    const res = await withAuditActor(request, () =>
      dismissIncomingResultSql(id, { dismissSiblingBatch })
    );
    if (!res.success) {
      return NextResponse.json({ message: res.message }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', id);
    }

    return NextResponse.json({
      success: true,
      dismissedCount: res.dismissedCount,
      message: res.message,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حذف أو تجاهل النتيجة الواردة', { logTag: 'devices_incoming_results' });
  }
}
