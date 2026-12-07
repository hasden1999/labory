import { NextResponse } from 'next/server';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import {
  assertPlainObject,
  PayloadValidationError,
  validationErrorResponse,
} from '../../../../lib/inputValidation';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import {
  isSqlitePrimaryEnabled,
  restoreDeletedEntitySql,
  type RestorableEntityType,
} from '../../../../lib/repos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_ENTITY_TYPES = new Set<RestorableEntityType>([
  'PATIENT',
  'SAMPLE',
  'INVENTORY',
  'DOCTOR',
  'STAFF',
  'DEVICE',
]);

/**
 * POST /api/archive/restore (OWNER-only — AUD-62)
 * Atomically restores a soft-deleted Patient/Sample or re-enables a soft-disabled
 * InventoryItem/ReferringDoctor/Staff/LabDevice with full financial & audit synchronization.
 */
export async function POST(request: Request) {
  try {
    const guard = await enforceApiRbac(request, {
      routePath: '/api/archive/restore',
      method: 'POST',
      allowedRoles: ROLE_GROUPS.OWNER_ONLY,
      sensitiveAdmin: true,
    });
    if (!guard.ok) return guard.response;

    const rawBody = await request.json();
    const body = assertPlainObject(rawBody, 'صيغة طلب الاستعادة غير صالحة');
    const entityType = String(body.entityType || body.type || '')
      .trim()
      .toUpperCase() as RestorableEntityType;
    const id = String(body.id || '').trim();
    const restoreSamples = body.restoreSamples !== false;

    if (!VALID_ENTITY_TYPES.has(entityType)) {
      return NextResponse.json(
        { message: 'نوع السجل غير صالح للاستعادة (PATIENT/SAMPLE/INVENTORY/DOCTOR/STAFF/DEVICE)' },
        { status: 400 }
      );
    }
    if (!id) {
      return NextResponse.json({ message: 'معرّف السجل المطلوب استعادته مفقود' }, { status: 400 });
    }

    const result = await withAuditActor(request, () =>
      restoreDeletedEntitySql({ entityType, id, restoreSamples })
    );
    if (!result.restored) {
      return NextResponse.json({ message: result.message }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      const eventEntity =
        entityType === 'PATIENT'
          ? 'PATIENT'
          : entityType === 'SAMPLE'
            ? 'SAMPLE'
            : entityType === 'INVENTORY'
              ? 'INVENTORY'
              : 'SETTING';
      broadcastEvent(eventEntity, 'UPDATE', id);
    }

    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof PayloadValidationError) {
      return validationErrorResponse(err);
    }
    return safeApiErrorResponse(err, 'فشل استعادة السجل من سلة المحذوفات', {
      logTag: 'ArchiveRestorePOST',
    });
  }
}
