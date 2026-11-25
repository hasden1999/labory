import { NextResponse } from 'next/server';
import {
  getAuthModeSql,
  getCurrentSessionUser,
  getPermissionsForRole,
  isRequestFromLoopback,
} from '../../../../lib/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const authMode = await getAuthModeSql();
    const sessionUser = await getCurrentSessionUser(request);

    if (sessionUser) {
      return NextResponse.json({
        authenticated: true,
        authMode,
        user: {
          id: sessionUser.id,
          name: sessionUser.name,
          username: sessionUser.username,
          role: sessionUser.role,
          isAdmin: sessionUser.role === 'OWNER',
        },
        permissions: getPermissionsForRole(sessionUser.role),
      });
    }

    if (authMode === 'SINGLE_USER' && isRequestFromLoopback(request)) {
      return NextResponse.json({
        authenticated: true,
        authMode,
        user: {
          id: 'single_operator',
          name: 'المدير العام',
          username: 'owner',
          role: 'OWNER',
          isAdmin: true,
          virtual: true,
        },
        permissions: getPermissionsForRole('OWNER'),
      });
    }

    return NextResponse.json({
      authenticated: false,
      authMode,
      user: null,
      permissions: [],
    });
  } catch (err: any) {
    console.error('[AuthMe] Error:', err?.message || err);
    return NextResponse.json(
      {
        authenticated: false,
        authMode: 'SINGLE_USER',
        user: null,
        permissions: [],
      },
      { status: 500 }
    );
  }
}
