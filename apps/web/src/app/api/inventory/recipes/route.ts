import { NextResponse } from 'next/server';
import {
  deleteTestReagentRecipeSql,
  isSqlitePrimaryEnabled,
  listTestReagentRecipesSql,
  upsertTestReagentRecipeSql,
} from '../../../../lib/repos';
import { withAuditActor } from '../../../../lib/auditContext';
import { broadcastEvent } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/recipes', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const testId = searchParams.get('testId') || undefined;
    const inventoryItemId = searchParams.get('inventoryItemId') || undefined;
    const recipes = await listTestReagentRecipesSql({ testId, inventoryItemId });
    return NextResponse.json(recipes);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في جلب وصفات الصرف', { logTag: 'inventory_recipes' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/recipes', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const syncCostEstimate = body?.syncCostEstimate !== false;
    const recipe = await withAuditActor(request, () =>
      upsertTestReagentRecipeSql({
        testId: String(body?.testId || ''),
        inventoryItemId: String(body?.inventoryItemId || ''),
        quantityPerTest: body?.quantityPerTest !== undefined ? Number(body.quantityPerTest) : 1,
        isOptional: Boolean(body?.isOptional),
        notes: body?.notes ?? null,
        syncCostEstimate,
      })
    );

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'UPDATE', recipe.inventoryItemId);
      if (syncCostEstimate) {
        broadcastEvent('SETTING', 'UPDATE', recipe.testId);
      }
    }

    return NextResponse.json(recipe, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في حفظ وصفة الصرف' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/inventory/recipes', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id') || '';
    let syncCostEstimate = searchParams.get('syncCostEstimate') !== 'false';
    if (!id) {
      try {
        const body = await request.json();
        id = String(body?.id || '');
        if (body?.syncCostEstimate !== undefined) {
          syncCostEstimate = Boolean(body.syncCostEstimate);
        }
      } catch {}
    }

    if (!id) {
      return NextResponse.json({ message: 'معرّف الوصفة مطلوب' }, { status: 400 });
    }

    const ok = await withAuditActor(request, () =>
      deleteTestReagentRecipeSql(id, syncCostEstimate)
    );
    if (!ok) {
      return NextResponse.json({ message: 'وصفة الصرف غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('INVENTORY', 'DELETE', id);
      if (syncCostEstimate) {
        broadcastEvent('SETTING', 'UPDATE', id);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل في حذف وصفة الصرف' },
      { status: 400 }
    );
  }
}
