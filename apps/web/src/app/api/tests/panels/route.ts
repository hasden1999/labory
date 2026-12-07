import { NextResponse } from 'next/server';
import {
  createPanelSql,
  isSqlitePrimaryEnabled,
  listPanelsSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac, enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/tests/panels', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const panels = await listPanelsSql();
    return NextResponse.json(panels || []);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر تحميل الباقات المخبرية', { logTag: 'tests_panels_get' });
  }
}

export async function POST(req: Request) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests/panels', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const data = await req.json();
    if (!data.name || data.price === undefined || !data.testIds || !Array.isArray(data.testIds)) {
      return NextResponse.json({ message: 'اسم الباقة والسعر وقائمة الفحوصات مطلوبة' }, { status: 400 });
    }

    const panel = await withAuditActor(req, () => createPanelSql(data));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', panel.id);
    }
    return NextResponse.json(panel, { status: 201 });
  } catch (err: any) {
    console.error('Error creating panel:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء إضافة الباقة', { logTag: 'tests_panels' });
  }
}
