import { NextResponse } from 'next/server';
import { getBackupStatusSnapshot } from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }

  try {
    const url = new URL(request.url);
    const jobId = url.searchParams.get('jobId') || undefined;
    const status = getBackupStatusSnapshot(jobId);
    return NextResponse.json({
      success: true,
      ...status,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: 'تعذر جلب حالة النسخ الاحتياطي: ' + (err?.message || '') },
      { status: 500 }
    );
  }
}
