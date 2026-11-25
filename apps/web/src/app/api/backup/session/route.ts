import { NextResponse } from 'next/server';
import { getOrCreateBackupSecret, createBackupSessionToken } from '../../../../lib/backupAuth';
import { isStrictLoopbackAccessRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { startRetentionScheduler } from '../../../../lib/retention';
import { requireRole } from '../../../../lib/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (!isStrictLoopbackAccessRequest(request)) {
      return forbiddenLoopbackResponse();
    }

    const guard = await requireRole(request, ['OWNER'], { sensitiveAdmin: true });
    if (!guard.ok) {
      return guard.response;
    }

    try {
      startRetentionScheduler();
    } catch {}

    const secret = getOrCreateBackupSecret();
    const token = await createBackupSessionToken(secret);

    const response = NextResponse.json({
      success: true,
      token,
    });

    response.cookies.set('labryo_backup_token', token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      maxAge: 12 * 60 * 60,
    });

    return response;
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: 'فشل إنشاء جلسة النسخ الاحتياطي: ' + (err?.message || ''),
      },
      { status: 500 }
    );
  }
}
