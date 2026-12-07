import { NextResponse } from 'next/server';
import {
  addCriticalCallLogSql,
  isSqlitePrimaryEnabled,
  lookupSampleByIdOrNumber,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/samples/[id]/critical-call', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const existing = await lookupSampleByIdOrNumber(params.id);

    if (!existing) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    const res = await withAuditActor(request, () =>
      addCriticalCallLogSql(existing.id, {
        testName: body.testName || 'فحص مخبري حرج',
        resultValue: String(body.resultValue || ''),
        physicianName: body.physicianName || 'الطبيب المعالج',
        physicianPhone: body.physicianPhone || '',
        callerName: body.callerName || 'المخبري المناوب',
        readBackConfirmed: !!body.readBackConfirmed,
        actionTaken: body.actionTaken || 'إبلاغ فوري بالحالة الحرجة وبدء الإجراءات الإسعافية',
        notes: body.notes || '',
      })
    );

    if (!res) {
      return NextResponse.json({ message: 'العينة غير موجودة' }, { status: 404 });
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', res.sample.id, {
        sampleNumber: res.sample.sampleNumber,
        status: res.sample.status,
      });
    }

    return NextResponse.json({ success: true, callLog: res.log, sample: res.sample });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل حفظ سجل الاتصال', { logTag: 'samples_id_critical_call' });
  }
}
