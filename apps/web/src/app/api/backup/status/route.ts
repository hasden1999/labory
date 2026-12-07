import { NextResponse } from 'next/server';
import { getBackupStatusSnapshot, resolveBackupDataDir } from '../../../../lib/backupEngine';
import { getAutoBackupHealthSummary } from '../../../../lib/backupScheduler';
import { getDiskSpaceInfo } from '../../../../lib/diskSpaceMonitor';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }
  const guard = await enforceApiRbac(request, {
    routePath: '/api/backup/status',
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  try {
    const url = new URL(request.url);
    const jobId = url.searchParams.get('jobId') || undefined;
    const status = getBackupStatusSnapshot(jobId);
    const autoBackup = await getAutoBackupHealthSummary();
    const disk = getDiskSpaceInfo(resolveBackupDataDir());
    return NextResponse.json({
      success: true,
      ...status,
      autoBackup,
      disk,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر جلب حالة النسخ الاحتياطي', { logTag: 'BackupStatus' });
  }
}
