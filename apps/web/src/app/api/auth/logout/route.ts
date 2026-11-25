import { NextResponse } from 'next/server';
import { recordAuditLogSql } from '../../../../lib/repos/auditRepo';
import {
  clearSessionCookie,
  extractSessionIdFromRequest,
  getClientIpForAuth,
  getCurrentSessionUser,
  revokeSessionByIdSql,
} from '../../../../lib/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const clientIp = getClientIpForAuth(request);

  try {
    const user = await getCurrentSessionUser(request);
    const sid = user?.sessionId || extractSessionIdFromRequest(request);

    if (sid) {
      await revokeSessionByIdSql(sid);
      await recordAuditLogSql({
        action: 'LOGOUT',
        entity: 'AUTH',
        entityId: user?.id || sid,
        details: user
          ? `تسجيل خروج المستخدم ${user.username} وإبطال الجلسة`
          : 'تسجيل خروج وإبطال الجلسة',
        userId: user?.id ?? null,
        userName: user?.name ?? null,
        ipAddress: clientIp,
      });
    }

    const response = NextResponse.json({
      success: true,
      message: 'تم تسجيل الخروج بنجاح',
    });
    clearSessionCookie(response);
    return response;
  } catch (err: any) {
    console.error('[AuthLogout] Error:', err?.message || err);
    const response = NextResponse.json(
      { success: true, message: 'تم تسجيل الخروج' },
      { status: 200 }
    );
    clearSessionCookie(response);
    return response;
  }
}
