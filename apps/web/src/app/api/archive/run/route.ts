import { NextResponse } from 'next/server';
import {
  archiveYearData,
  type ArchiveYearReport,
  DEFAULT_ARCHIVE_RETENTION_YEARS,
  getArchiveStatusSql,
  validateArchiveYear,
} from '../../../../lib/archiveEngine';
import { withAuditActor } from '../../../../lib/auditContext';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { assertPlainObject, PayloadValidationError, validationErrorResponse } from '../../../../lib/inputValidation';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, {
    routePath: '/api/archive/run',
    method: 'POST',
  });
  if (!rbacGuard.ok) return rbacGuard.response;

  try {
    const rawBody = await request.json().catch(() => ({}));
    const body = assertPlainObject(rawBody, 'صيغة طلب الأرشفة غير صالحة');

    const retentionYears =
      body.retentionYears !== undefined
        ? Number(body.retentionYears)
        : DEFAULT_ARCHIVE_RETENTION_YEARS;

    if (body.year !== undefined && body.year !== null && String(body.year).trim() !== '') {
      const targetYear = validateArchiveYear(body.year);
      const report = await withAuditActor(request, () =>
        archiveYearData({
          year: targetYear,
          minRetentionYears: retentionYears,
        })
      );
      return NextResponse.json({ success: true, reports: [report] });
    }

    const status = await getArchiveStatusSql(retentionYears);
    const reports: ArchiveYearReport[] = [];
    for (const item of status.eligibleYears) {
      const rep = await withAuditActor(request, () =>
        archiveYearData({
          year: item.year,
          minRetentionYears: retentionYears,
        })
      );
      reports.push(rep);
    }

    return NextResponse.json({
      success: true,
      archivedYearsCount: reports.length,
      reports,
    });
  } catch (err: any) {
    if (err instanceof PayloadValidationError) {
      return validationErrorResponse(err);
    }
    return safeApiErrorResponse(err, 'فشل تنفيذ الأرشفة السنوية', {
      logTag: 'ArchiveRunPOST',
      allowSafeMessage: true,
    });
  }
}
