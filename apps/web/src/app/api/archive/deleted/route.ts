import { NextResponse } from 'next/server';
import { enforceApiRbac, ROLE_GROUPS } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import { listDeletedArchiveSql } from '../../../../lib/repos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/archive/deleted (OWNER-only — AUD-62)
 * Lists soft-deleted Patients/Samples and soft-disabled Inventory/Doctors/Staff/Devices
 * eligible for atomic restoration.
 */
export async function GET(request: Request) {
  try {
    const guard = await enforceApiRbac(request, {
      routePath: '/api/archive/deleted',
      method: 'GET',
      allowedRoles: ROLE_GROUPS.OWNER_ONLY,
      sensitiveAdmin: true,
    });
    if (!guard.ok) return guard.response;

    const { searchParams } = new URL(request.url, 'http://localhost');
    const type = searchParams.get('type') || 'ALL';
    const limitParam = searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;

    const data = await listDeletedArchiveSql({ type, limit });
    return NextResponse.json(data);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب سلة المحذوفات', {
      logTag: 'ArchiveDeletedGET',
    });
  }
}
