import { NextResponse } from 'next/server';
import { requireRole } from '../../../../lib/authSession';
import { withAuditActor } from '../../../../lib/auditContext';
import { captureConfigLockSnapshot } from '../../../../lib/configLockSnapshot';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { withSqliteRetry } from '../../../../lib/sqliteLock';
import {
  INITIAL_TESTS_CATALOG,
  LEGACY_TEST_ID_ALIASES,
  computeCatalogRangeUpdates,
  toReferenceRangeDbRecord,
} from '../../../../lib/catalogData';
import {
  ensureDbReady,
  getUserRangeEditedIds,
  invalidateCatalogRepoCache,
  isSqlitePrimaryEnabled,
  recordAuditLogSql,
} from '../../../../lib/repos';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const auth = await requireRole(request, ['OWNER']);
    if (!auth.ok) return auth.response;

    let body: { dryRun?: boolean; testIds?: string[] } = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      return NextResponse.json({ message: 'صيغة الطلب غير صالحة (JSON)' }, { status: 400 });
    }

    const dryRun = Boolean(body?.dryRun);
    const requestedTestIds = Array.isArray(body?.testIds)
      ? new Set(body.testIds.map((id) => String(id || '').trim()).filter(Boolean))
      : null;

    const client = await ensureDbReady();

    const result = await withAuditActor(request, async () => {
      const [existingRows, existingRanges, userRangeEditedIds] = await Promise.all([
        client.testCatalog.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            category: true,
            active: true,
            refRangeLow: true,
            refRangeHigh: true,
            normalMaleLow: true,
            normalMaleHigh: true,
            normalFemaleLow: true,
            normalFemaleHigh: true,
            refRangeText: true,
          },
        }),
        client.referenceRange.findMany({
          select: {
            id: true,
            testId: true,
            label: true,
            sex: true,
            ageMin: true,
            ageMax: true,
            ageUnit: true,
            low: true,
            high: true,
            text: true,
            unit: true,
            sortOrder: true,
            isUserEdited: true,
          },
          orderBy: { sortOrder: 'asc' },
        }),
        getUserRangeEditedIds(client),
      ]);

      const existingById = new Map<string, any>();
      for (const r of existingRows || []) {
        existingById.set(String(r.id), r);
      }

      const userEditedTestIds = new Set<string>(userRangeEditedIds);
      const existingRangesByTestId = new Map<string, any[]>();
      for (const rr of existingRanges || []) {
        if (rr.isUserEdited) {
          userEditedTestIds.add(String(rr.testId));
        }
        const arr = existingRangesByTestId.get(String(rr.testId)) || [];
        arr.push(rr);
        existingRangesByTestId.set(String(rr.testId), arr);
      }

      try {
        const cols: Array<{ name: string }> = await client.$queryRawUnsafe(
          'PRAGMA table_info("TestCatalog")'
        );
        if (Array.isArray(cols) && cols.some((c) => c.name === 'isUserEdited')) {
          const editedRows: Array<{ id: string }> = await client.$queryRawUnsafe(
            'SELECT "id" FROM "TestCatalog" WHERE "isUserEdited" = 1'
          );
          for (const row of editedRows || []) {
            if (row?.id) userEditedTestIds.add(String(row.id));
          }
        }
      } catch {
        // Ignore if schema does not carry legacy isUserEdited column on TestCatalog
      }

      const allUpdates = computeCatalogRangeUpdates(
        existingRows,
        existingRangesByTestId,
        userEditedTestIds,
        INITIAL_TESTS_CATALOG,
        LEGACY_TEST_ID_ALIASES,
        userRangeEditedIds
      );

      const updates = requestedTestIds
        ? allUpdates.filter((u) => requestedTestIds.has(u.testId))
        : allUpdates;

      const preview = updates.slice(0, 50).map((u) => {
        const cur = existingById.get(u.testId);
        const curRanges = existingRangesByTestId.get(u.testId) || [];
        return {
          testId: u.testId,
          code: cur?.code ?? null,
          name: cur?.name ?? u.testId,
          scalarChanged: u.scalarChanged,
          rangesChanged: u.rangesChanged,
          currentRefText: cur?.refRangeText ?? null,
          targetRefText: u.scalarData.refRangeText ?? null,
          currentRangesCount: curRanges.length,
          targetRangesCount: u.targetRanges.length,
        };
      });

      const skippedLockedCount = userEditedTestIds.size;

      if (dryRun) {
        return {
          dryRun: true,
          ran: false,
          updatedTestsCount: updates.length,
          skippedLockedCount,
          preview,
        };
      }

      if (updates.length > 0) {
        await withSqliteRetry(
          () =>
            client.$transaction(
              async (tx) => {
                for (const item of updates) {
                  if (item.scalarChanged) {
                    await tx.testCatalog.update({
                      where: { id: item.testId },
                      data: item.scalarData,
                    });
                  }
                  if (item.rangesChanged) {
                    await tx.referenceRange.deleteMany({
                      where: { testId: item.testId, isUserEdited: false },
                    });
                    for (let idx = 0; idx < item.targetRanges.length; idx += 1) {
                      const rr = item.targetRanges[idx];
                      const rrId = rr.id || `rr-${item.testId}-${rr.sortOrder ?? idx}`;
                      const rrFields = toReferenceRangeDbRecord({
                        ...rr,
                        sortOrder: rr.sortOrder ?? idx,
                      });
                      await tx.referenceRange.upsert({
                        where: { id: rrId },
                        update: { testId: item.testId, ...rrFields, isUserEdited: false },
                        create: { id: rrId, testId: item.testId, ...rrFields, isUserEdited: false },
                      });
                    }
                  }
                }
              },
              { maxWait: 15000, timeout: 60000 }
            ),
          'optin-refresh-ranges'
        );
      }

      await recordAuditLogSql({
        action: 'CATALOG_REFRESH_RANGES',
        entity: 'TestCatalog',
        entityId: 'catalog',
        details: {
          updatedTestsCount: updates.length,
          skippedLockedCount,
          selectiveIdsCount: requestedTestIds ? requestedTestIds.size : null,
        },
      });
      invalidateCatalogRepoCache();
      (globalThis as any).__labryoTestsPayloadCache = null;
      await captureConfigLockSnapshot(client);

      return {
        dryRun: false,
        ran: true,
        updatedTestsCount: updates.length,
        skippedLockedCount,
        preview,
      };
    });

    if (!dryRun && isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', 'tests_catalog');
    }

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    console.error('[API] Error refreshing default reference ranges:', err);
    return safeApiErrorResponse(err, 'فشل تحديث المعدلات الطبيعية الافتراضية', { logTag: 'tests_refresh_ranges' });
  }
}
