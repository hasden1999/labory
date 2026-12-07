import { NextResponse } from 'next/server';
import { listBackupSnapshotsUnified } from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { startRetentionScheduler } from '../../../../lib/retention';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }
  const guard = await enforceApiRbac(request, {
    routePath: '/api/backup/list',
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  try {
    try {
      startRetentionScheduler();
    } catch {}
    const snapshots = listBackupSnapshotsUnified();
    return NextResponse.json(snapshots);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قائمة النسخ الاحتياطية', { logTag: 'BackupList' });
  }
}
