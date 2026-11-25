import { NextResponse } from 'next/server';
import { applyIncomingResultSql, isSqlitePrimaryEnabled } from '../../../../../../lib/repos';
import { withAuditActor } from '../../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../../lib/networkDeviceManager';

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    if (!body.sampleId || !body.testCatalogId) {
      return NextResponse.json({ message: 'يرجى تحديد العينة والفحص المطلوب إسناد النتيجة إليه' }, { status: 400 });
    }

    const res = await withAuditActor(request, () =>
      applyIncomingResultSql(params.id, body.sampleId, body.testCatalogId)
    );
    if (!res.success) {
      return NextResponse.json({ message: res.message }, { status: 400 });
    }
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', body.sampleId);
      broadcastEvent('SAMPLE', 'UPDATE', body.sampleId);
    }

    return NextResponse.json({ success: true, message: res.message, sample: res.sample });
  } catch (err: any) {
    return NextResponse.json({ message: 'فشل إسناد النتيجة', error: err?.message }, { status: 500 });
  }
}
