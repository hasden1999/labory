import { NextResponse } from 'next/server';
import {
  createBackupSnapshotUnified,
  triggerAsyncBackupJob,
} from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    if (!isLocalLoopbackRequest(request)) {
      return forbiddenLoopbackResponse();
    }

    let body: any = {};
    try {
      body = await request.json();
    } catch {}

    const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim() : 'user_manual';
    const encrypt = Boolean(body?.encrypt || body?.password);
    const password = typeof body?.password === 'string' && body.password.trim()
      ? body.password.trim()
      : undefined;
    const maxKeep = typeof body?.maxKeep === 'number' ? body.maxKeep : undefined;

    if (body?.async === true) {
      const triggered = triggerAsyncBackupJob({
        label,
        trigger: 'api',
        encrypt,
        password,
        maxKeep,
      });
      return NextResponse.json(
        {
          success: true,
          async: true,
          deduplicated: triggered.deduplicated,
          jobId: triggered.job.id,
          status: triggered.job.status,
          job: triggered.job,
          statusUrl: `/api/backup/status?jobId=${encodeURIComponent(triggered.job.id)}`,
          message: 'تم بدء إنشاء نقطة الاسترجاع الاحتياطية في الخلفية.',
        },
        { status: 202 }
      );
    }

    const result = await createBackupSnapshotUnified({
      label,
      trigger: 'manual',
      encrypt,
      password,
      maxKeep,
    });

    return NextResponse.json({
      success: true,
      message: 'تم إنشاء نقطة استرجاع احتياطية بنجاح!',
      fileName: result.fileName,
      sizeBytes: result.sizeBytes,
      createdAt: result.createdAt,
      format: result.format,
      encrypted: result.encrypted,
      quickCheck: result.quickCheck,
      counts: result.counts,
      prunedCount: result.prunedCount,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: 'فشل إنشاء نقطة الاسترجاع: ' + (err?.message || '') },
      { status: 500 }
    );
  }
}
