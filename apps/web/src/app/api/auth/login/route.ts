import { NextResponse } from 'next/server';
import { ensureDbReady, parseJsonSafe } from '../../../../lib/repos/dbMode';
import { recordAuditLogSql } from '../../../../lib/repos/auditRepo';
import { setKvValueSql } from '../../../../lib/repos/settingsLicenseRepo';
import { withSqliteRetry } from '../../../../lib/sqliteLock';
import {
  attachSessionCookie,
  checkLoginRateLimitSql,
  clearFailedLoginAttemptsSql,
  createSessionSql,
  getClientIpForAuth,
  getPermissionsForRole,
  hashPasswordAsync,
  isValidPinFormat,
  normalizeStaffRole,
  recordFailedLoginAttemptSql,
  STAFF_PIN_KV_PREFIX,
  verifyPassword,
} from '../../../../lib/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface StaffAuthRow {
  id: string;
  name: string;
  username: string;
  passwordHash: string;
  role: string;
  active: boolean;
}

async function loadStaffPinHashMap(client: Awaited<ReturnType<typeof ensureDbReady>>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const rows: Array<{ key: string; valueJson: string }> = await withSqliteRetry(
      () =>
        client.$queryRawUnsafe(
          'SELECT "key", "valueJson" FROM "SystemKV" WHERE "key" LIKE ?;',
          `${STAFF_PIN_KV_PREFIX}%`
        ),
      'auth-load-staff-pins'
    );
    for (const row of rows || []) {
      const staffId = String(row.key || '').slice(STAFF_PIN_KV_PREFIX.length);
      const parsed = parseJsonSafe<string | null>(row.valueJson, null);
      if (staffId && typeof parsed === 'string' && parsed.trim().length > 0) {
        map.set(staffId, parsed.trim());
      }
    }
  } catch {
    // SystemKV unavailable on unmigrated DBs — fall back to Staff.passwordHash
  }
  return map;
}

export async function POST(request: Request) {
  const clientIp = getClientIpForAuth(request);
  const userAgent = request.headers.get('user-agent') || null;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: 'صيغة بيانات الطلب غير صالحة' },
      { status: 400 }
    );
  }

  const rawUsername = typeof body?.username === 'string' ? body.username.trim() : '';
  const rawPassword = typeof body?.password === 'string' ? body.password : '';
  const rawPin = typeof body?.pin === 'string' ? body.pin.trim() : '';
  const requireAdmin = body?.requireAdmin === true;

  const isPinMode = rawPin.length > 0 && rawPassword.length === 0;
  const rateLimitIdentifier = isPinMode
    ? rawUsername
      ? `pin:${rawUsername}`
      : '__pin__'
    : rawUsername || '__unknown__';

  // Enforce persistent SQLite brute-force rate limiting BEFORE credential verification (AUD-45 / AUD-89)
  const rateCheck = await checkLoginRateLimitSql(clientIp, rateLimitIdentifier, { isPin: isPinMode });
  if (!rateCheck.allowed) {
    await recordAuditLogSql({
      action: 'LOGIN_FAILED',
      entity: 'AUTH',
      entityId: rawUsername || 'pin_login',
      details: `حظر مؤقت بسبب تجاوز الحد الأقصى لمحاولات تسجيل الدخول (${rateCheck.retryAfterSeconds}s)`,
      userId: null,
      userName: rawUsername || 'مجهول',
      ipAddress: clientIp,
    });
    const res = NextResponse.json(
      {
        success: false,
        error: 'RATE_LIMITED',
        retryAfterSeconds: rateCheck.retryAfterSeconds,
        message: 'تم تجاوز الحد المسموح لمحاولات تسجيل الدخول. يرجى المحاولة لاحقاً.',
      },
      { status: 429 }
    );
    res.headers.set('Retry-After', String(rateCheck.retryAfterSeconds));
    return res;
  }

  try {
    const client = await ensureDbReady();
    let matchedStaff: StaffAuthRow | null = null;
    let loginMethod: 'PASSWORD' | 'PIN' = isPinMode ? 'PIN' : 'PASSWORD';

    if (isPinMode) {
      if (!isValidPinFormat(rawPin)) {
        await recordFailedLoginAttemptSql(clientIp, rateLimitIdentifier, { isPin: true });
        await recordAuditLogSql({
          action: 'LOGIN_FAILED',
          entity: 'AUTH',
          entityId: rawUsername || 'pin_login',
          details: 'محاولة دخول برمز PIN غير صالح الصيغة',
          userId: null,
          userName: rawUsername || 'مجهول',
          ipAddress: clientIp,
        });
        return NextResponse.json(
          { success: false, message: 'رمز الدخول السريع (PIN) يجب أن يتكون من 4 إلى 6 أرقام' },
          { status: 400 }
        );
      }

      const activeStaff = await withSqliteRetry(
        () =>
          client.staff.findMany({
            where: {
              active: true,
              ...(rawUsername ? { username: rawUsername } : {}),
            },
            select: {
              id: true,
              name: true,
              username: true,
              passwordHash: true,
              role: true,
              active: true,
            },
          }),
        'auth-pin-lookup-staff'
      );

      const pinHashMap = await loadStaffPinHashMap(client);
      const matches: Array<{ staff: StaffAuthRow; source: 'KV' | 'PASSWORD_HASH'; needsRehash: boolean }> = [];

      for (const staff of activeStaff) {
        const kvPinHash = pinHashMap.get(staff.id);
        if (kvPinHash) {
          const check = await verifyPassword(rawPin, kvPinHash);
          if (check.valid) {
            matches.push({ staff, source: 'KV', needsRehash: check.needsRehash });
            continue;
          }
        } else if (staff.passwordHash) {
          const check = await verifyPassword(rawPin, staff.passwordHash);
          if (check.valid) {
            matches.push({ staff, source: 'PASSWORD_HASH', needsRehash: check.needsRehash });
          }
        }
      }

      if (matches.length === 1) {
        const winner = matches[0];
        matchedStaff = winner.staff;
        if (winner.needsRehash) {
          const upgraded = await hashPasswordAsync(rawPin);
          if (winner.source === 'KV') {
            await setKvValueSql(`${STAFF_PIN_KV_PREFIX}${winner.staff.id}`, upgraded, client).catch(() => {});
          } else {
            await client.staff
              .update({ where: { id: winner.staff.id }, data: { passwordHash: upgraded } })
              .catch(() => {});
          }
        }
      } else {
        await recordFailedLoginAttemptSql(clientIp, rateLimitIdentifier, { isPin: true });
        await recordAuditLogSql({
          action: 'LOGIN_FAILED',
          entity: 'AUTH',
          entityId: rawUsername || 'pin_login',
          details:
            matches.length > 1
              ? 'تطابق رمز PIN مع أكثر من حساب نشط؛ يرجى الدخول باسم المستخدم'
              : 'فشل تسجيل الدخول برمز PIN غير صحيح',
          userId: null,
          userName: rawUsername || 'مجهول',
          ipAddress: clientIp,
        });
        return NextResponse.json(
          {
            success: false,
            message:
              matches.length > 1
                ? 'رمز PIN مكرر لأكثر من موظف؛ يرجى تسجيل الدخول باسم المستخدم وكلمة المرور'
                : 'رمز الدخول السريع (PIN) غير صحيح',
          },
          { status: 401 }
        );
      }
    } else {
      if (!rawUsername || !rawPassword) {
        return NextResponse.json(
          { success: false, message: 'يرجى إدخال اسم المستخدم وكلمة المرور' },
          { status: 400 }
        );
      }

      const staff = await withSqliteRetry(
        () =>
          client.staff.findUnique({
            where: { username: rawUsername },
            select: {
              id: true,
              name: true,
              username: true,
              passwordHash: true,
              role: true,
              active: true,
            },
          }),
        'auth-password-lookup-staff'
      );

      if (!staff || staff.active !== true) {
        await recordFailedLoginAttemptSql(clientIp, rateLimitIdentifier, { isPin: false });
        await recordAuditLogSql({
          action: 'LOGIN_FAILED',
          entity: 'AUTH',
          entityId: staff?.id || rawUsername,
          details: staff ? `محاولة دخول لحساب معطل (${rawUsername})` : `محاولة دخول لاسم مستخدم غير موجود (${rawUsername})`,
          userId: staff?.id ?? null,
          userName: staff?.name ?? rawUsername,
          ipAddress: clientIp,
        });
        return NextResponse.json(
          { success: false, message: 'اسم المستخدم أو كلمة المرور غير صحيحة' },
          { status: 401 }
        );
      }

      const check = await verifyPassword(rawPassword, staff.passwordHash);
      if (!check.valid) {
        await recordFailedLoginAttemptSql(clientIp, rateLimitIdentifier, { isPin: false });
        await recordAuditLogSql({
          action: 'LOGIN_FAILED',
          entity: 'AUTH',
          entityId: staff.id,
          details: `كلمة مرور غير صحيحة للحساب (${staff.username})`,
          userId: staff.id,
          userName: staff.name,
          ipAddress: clientIp,
        });
        return NextResponse.json(
          { success: false, message: 'اسم المستخدم أو كلمة المرور غير صحيحة' },
          { status: 401 }
        );
      }

      if (check.needsRehash) {
        // Transparent migration from legacy bcrypt hash to Node async scrypt$
        const upgraded = await hashPasswordAsync(rawPassword);
        await withSqliteRetry(
          () => client.staff.update({ where: { id: staff.id }, data: { passwordHash: upgraded } }),
          'auth-rehash-password'
        ).catch(() => {});
      }

      matchedStaff = staff;
    }

    const normalizedRole = normalizeStaffRole(matchedStaff.role);

    if (requireAdmin && normalizedRole !== 'OWNER') {
      await recordAuditLogSql({
        action: 'LOGIN_FAILED',
        entity: 'AUTH',
        entityId: matchedStaff.id,
        details: `محاولة دخول غير مصرح بها لمنصة الإدارة من حساب (${matchedStaff.username} - ${normalizedRole})`,
        userId: matchedStaff.id,
        userName: matchedStaff.name,
        ipAddress: clientIp,
      });
      return NextResponse.json(
        {
          success: false,
          message: 'غير مصرح بالدخول: هذا الحساب لا يمتلك صلاحيات مدير المختبر (OWNER).',
        },
        { status: 403 }
      );
    }

    await clearFailedLoginAttemptsSql(clientIp, rateLimitIdentifier);

    const session = await createSessionSql({
      userId: matchedStaff.id,
      userName: matchedStaff.name,
      role: normalizedRole,
      ipAddress: clientIp,
      userAgent,
    });

    await recordAuditLogSql({
      action: 'LOGIN',
      entity: 'AUTH',
      entityId: matchedStaff.id,
      details:
        loginMethod === 'PIN'
          ? `تسجيل دخول سريع عبر PIN للمستخدم ${matchedStaff.username}`
          : `تسجيل دخول ناجح للمستخدم ${matchedStaff.username}`,
      userId: matchedStaff.id,
      userName: matchedStaff.name,
      ipAddress: clientIp,
    });

    const safeUser = {
      id: matchedStaff.id,
      name: matchedStaff.name,
      username: matchedStaff.username,
      role: normalizedRole,
      isAdmin: normalizedRole === 'OWNER',
    };

    const response = NextResponse.json({
      success: true,
      authenticated: true,
      expiresAt: session.expiresAt.toISOString(),
      user: safeUser,
      permissions: getPermissionsForRole(normalizedRole),
    });

    attachSessionCookie(response, session.signedToken, request);
    return response;
  } catch (err: any) {
    console.error('[AuthLogin] Error:', err?.message || err);
    return NextResponse.json(
      { success: false, message: 'تعذر إتمام تسجيل الدخول. يرجى المحاولة مرة أخرى.' },
      { status: 500 }
    );
  }
}
