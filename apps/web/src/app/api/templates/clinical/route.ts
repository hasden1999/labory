import { NextResponse } from 'next/server';
import { getClinicalTemplates, saveClinicalTemplates } from '@/lib/clinicalTemplates';
import { enforceApiRbac, enforceOptionalRequestApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export async function GET(request: Request) {
  const rbacGuard = await enforceOptionalRequestApiRbac(request, { routePath: '/api/templates/clinical', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const templates = getClinicalTemplates();
    return NextResponse.json({
      success: true,
      templates,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قوالب الفحوصات', { logTag: 'templates_clinical' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/templates/clinical', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const ok = saveClinicalTemplates(body);
    if (!ok) {
      return NextResponse.json(
        { success: false, error: 'فشل حفظ إعدادات القوالب' },
        { status: 500 }
      );
    }
    const updated = getClinicalTemplates();
    return NextResponse.json({
      success: true,
      templates: updated,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل معالجة طلب تحديث القوالب', {
      status: 400,
      logTag: 'templates_clinical_post',
    });
  }
}

export async function PUT(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/templates/clinical', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  return POST(request);
}
