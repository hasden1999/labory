import { NextResponse } from 'next/server';
import { listBackupSnapshotsUnified } from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { startRetentionScheduler } from '../../../../lib/retention';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }

  try {
    try {
      startRetentionScheduler();
    } catch {}
    const snapshots = listBackupSnapshotsUnified();
    return NextResponse.json(snapshots);
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: 'فشل جلب قائمة النسخ الاحتياطية: ' + (err?.message || '') },
      { status: 500 }
    );
  }
}
