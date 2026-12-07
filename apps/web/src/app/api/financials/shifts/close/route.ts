import { NextResponse } from 'next/server';
import { closeShiftSql, isSqlitePrimaryEnabled } from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { triggerAsyncBackupJob } from '../../../../../lib/backupEngine';
import { startRetentionScheduler } from '../../../../../lib/retention';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';

export async function POST(req: Request) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/financials/shifts/close', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await req.json();
    const closed = await withAuditActor(req, () =>
      closeShiftSql({
        shiftId: body?.shiftId ? String(body.shiftId) : undefined,
        actualCash: Number(body?.actualCash),
        closedById: body?.closedById ? String(body.closedById) : undefined,
        notes: body?.notes !== undefined ? String(body.notes) : undefined,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('FINANCIAL', 'UPDATE', closed.id);
    }

    let backupJobId: string | undefined;
    let backupJobStatus: string | undefined;
    if (process.env.LAB_LAN_CLIENT_MODE !== '1') {
      try {
        startRetentionScheduler();
      } catch {}
      try {
        const triggered = triggerAsyncBackupJob({
          label: `shift_close_${closed?.shiftNumber ?? closed?.id ?? 'auto'}`,
          trigger: 'shift_close',
        });
        backupJobId = triggered.job.id;
        backupJobStatus = triggered.job.status;
      } catch {}
    }

    return NextResponse.json(closed, {
      headers: backupJobId
        ? {
            'x-backup-job-id': backupJobId,
            'x-backup-status': backupJobStatus || 'RUNNING',
          }
        : undefined,
    });
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل إغلاق الوردية' }, { status: 400 });
  }
}
