import { NextResponse } from 'next/server';
import { requireRole } from '../../../../lib/authSession';
import { withAuditActor } from '../../../../lib/auditContext';
import { runEnglishSectionsAndLocksMigration } from '../../../../lib/dbMigration';
import { captureConfigLockSnapshot } from '../../../../lib/configLockSnapshot';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import {
  ensureDbReady,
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

    let body: { dryRun?: boolean; includeUserEdited?: boolean } = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      return NextResponse.json({ message: 'صيغة الطلب غير صالحة (JSON)' }, { status: 400 });
    }

    const dryRun = Boolean(body?.dryRun);
    const includeUserEdited = Boolean(body?.includeUserEdited);
    const client = await ensureDbReady();

    const result = await withAuditActor(request, async () => {
      const mig = await runEnglishSectionsAndLocksMigration(client, {
        dryRun,
        includeUserEdited,
      });

      if (!dryRun) {
        await recordAuditLogSql({
          action: 'CATALOG_NORMALIZE_SECTIONS',
          entity: 'TestCatalog',
          entityId: 'catalog',
          details: {
            normalizedCategories: mig.normalizedCategories,
            skippedLockedCount: mig.skippedLockedCount,
            backfilledCategoryLocks: mig.backfilledCategoryLocks,
            backfilledRangeLocks: mig.backfilledRangeLocks,
            includeUserEdited,
          },
        });
        invalidateCatalogRepoCache();
        (globalThis as any).__labryoTestsPayloadCache = null;
        await captureConfigLockSnapshot(client);
      }

      return mig;
    });

    if (!dryRun && isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'UPDATE', 'tests_catalog');
    }

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: any) {
    console.error('[API] Error normalizing catalog sections:', err);
    return safeApiErrorResponse(err, 'فشل توحيد أسماء أقسام الفحوصات', { logTag: 'tests_normalize_sections' });
  }
}
