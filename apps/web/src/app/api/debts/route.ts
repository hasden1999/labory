import { NextResponse } from 'next/server';
import {
  createDebtorSql,
  getDebtorsSummarySql,
  isSqlitePrimaryEnabled,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || undefined;
    const status = searchParams.get('status') || undefined;
    const query = searchParams.get('query') || undefined;

    const repoStatus = status === 'ACTIVE' ? 'UNPAID' : status === 'SETTLED' ? undefined : status;
    const data = await getDebtorsSummarySql(type, repoStatus, query);
    const allDebtors = data.debtors || [];
    const debtors =
      status === 'SETTLED'
        ? allDebtors.filter((d: any) => Number(d.remainingBalance || 0) <= 0)
        : allDebtors;

    const patientDebtsTotal = allDebtors
      .filter((d: any) => d.type === 'PATIENT')
      .reduce((acc: number, d: any) => acc + Number(d.remainingBalance || 0), 0);
    const supplierDebtsTotal = allDebtors
      .filter((d: any) => d.type === 'SUPPLIER')
      .reduce((acc: number, d: any) => acc + Number(d.remainingBalance || 0), 0);

    return NextResponse.json({
      debtors,
      summary: data.summary,
      totals: {
        totalReceivables: data.summary?.totalReceivables || 0,
        totalPayables: data.summary?.totalPayables || 0,
        patientDebtsTotal,
        supplierDebtsTotal,
        totalAccounts: allDebtors.length,
        activeAccounts: data.summary?.activeDebtorsCount || 0,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || 'فشل تحميل سجل الديون والذمم' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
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
    return NextResponse.json(
      { message: err.message || 'فشل فتح حساب الذمة' },
      { status: 500 }
    );
  }
}
