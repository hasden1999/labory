import { NextResponse } from 'next/server';
import {
  extractCookieFromHeader,
  getAuthModeSql,
  getCurrentSessionUser,
  getPermissionsForRole,
  isRequestFromLoopback,
  mapPairedDeviceRoleToStaffRole,
} from '../../../../lib/authSession';
import { isDeviceTokenActive } from '../../../../lib/networkDeviceManager';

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

    if (authMode === 'SINGLE_USER') {
      const deviceToken =
        request.headers.get('x-device-token') ||
        extractCookieFromHeader(request.headers.get('cookie'), 'labryo_device_token');
      const deviceCheck = isDeviceTokenActive(deviceToken);
      if (deviceCheck.active && deviceCheck.device) {
        const mappedRole = mapPairedDeviceRoleToStaffRole(deviceCheck.device.role);
        return NextResponse.json({
          authenticated: true,
          authMode,
          user: {
            id: `device:${deviceCheck.device.id}`,
            name: deviceCheck.device.name,
            username: deviceCheck.device.name,
            role: mappedRole || 'VIEWER',
            isAdmin: mappedRole === 'OWNER',
            virtual: true,
            deviceRole: deviceCheck.device.role,
          },
          permissions: mappedRole ? getPermissionsForRole(mappedRole) : [],
        });
      }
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
