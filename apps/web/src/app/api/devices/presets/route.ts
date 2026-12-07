import { NextResponse } from 'next/server';
import { DEVICE_PRESETS } from '../../../../lib/devicePresets';
import { enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export async function GET(request: Request) {
  const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/devices/presets', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    return NextResponse.json({ presets: DEVICE_PRESETS });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب إعدادات الأجهزة الجاهزة', { logTag: 'devices_presets' });
  }
}
