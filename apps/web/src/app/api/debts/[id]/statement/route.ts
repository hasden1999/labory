import { NextResponse } from 'next/server';
import { getDebtorStatementSql } from '../../../../../lib/repos';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/debts/[id]/statement', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { id } = params;
    const result = await getDebtorStatementSql(id);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل جلب كشف الحساب' },
      { status: 404 }
    );
  }
}
