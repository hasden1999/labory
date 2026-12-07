import { NextResponse } from 'next/server';
import {
  DEFAULT_ARCHIVE_RETENTION_YEARS,
  getArchiveStatusSql,
} from '../../../../lib/archiveEngine';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, {
    routePath: '/api/archive/status',
    method: 'GET',
  });
  if (!rbacGuard.ok) return rbacGuard.response;

  try {
    const { searchParams } = new URL(request.url, 'http://localhost');
    const retentionParam = searchParams.get('retentionYears');
    const retentionYears = retentionParam
      ? Number(retentionParam)
      : DEFAULT_ARCHIVE_RETENTION_YEARS;
    const status = await getArchiveStatusSql(retentionYears);
    return NextResponse.json(status);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل قراءة حالة الأرشفة السنوية', {
      logTag: 'ArchiveStatusGET',
    });
  }
}
