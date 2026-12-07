import { NextResponse } from 'next/server';
import {
  createDebtorSql,
  getDebtorsSummarySql,
  isSqlitePrimaryEnabled,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/debts', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || undefined;
    const status = searchParams.get('status') || undefined;
    const query = searchParams.get('query') || undefined;
    const pageParam = searchParams.get('page');
    const pageSizeParam = searchParams.get('pageSize') || searchParams.get('limit');
    const pagination =
      pageParam !== null || pageSizeParam !== null
        ? {
            page: pageParam ? Number(pageParam) : 1,
            pageSize: pageSizeParam ? Number(pageSizeParam) : 50,
          }
        : undefined;

    const repoStatus = status === 'ACTIVE' ? 'UNPAID' : status;
    const data = await getDebtorsSummarySql(type, repoStatus, query, pagination);
    const debtors = data.debtors || [];

    return NextResponse.json({
      debtors,
      summary: data.summary,
      pagination: data.pagination,
      totals: {
        totalReceivables: data.summary?.totalReceivables || 0,
        totalPayables: data.summary?.totalPayables || 0,
        patientDebtsTotal: data.summary?.patientDebtsTotal || 0,
        supplierDebtsTotal: data.summary?.supplierDebtsTotal || 0,
        totalAccounts: data.summary?.totalAccounts ?? data.pagination?.total ?? debtors.length,
        activeAccounts: data.summary?.activeDebtorsCount || 0,
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحميل سجل الديون والذمم', { logTag: 'debts' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/debts', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    if (!body?.name?.trim()) {
      return NextResponse.json(
        { message: 'اسم الشخص أو الجهة مطلوب' },
        { status: 400 }
      );
    }

    const rawInitial =
      body.initialAmount !== undefined ? body.initialAmount : body.initialDebt;
    const debtor = await withAuditActor(request, () =>
      createDebtorSql({
        name: body.name,
        phone: body.phone,
        notes: body.notes,
        type: body.type || 'OTHER',
        patientId: body.patientId,
        initialAmount: rawInitial !== undefined ? Number(rawInitial) : undefined,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'CREATE', debtor.id);
    }

    return NextResponse.json(debtor, { status: 201 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل فتح حساب الذمة', { logTag: 'debts' });
  }
}
