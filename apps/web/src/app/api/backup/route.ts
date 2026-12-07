import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import {
  createBackupSnapshotUnified,
  getBackupStatusSnapshot,
  listBackupSnapshotsUnified,
  readLabbakHeader,
  resolveSafeBackupSnapshotPath,
  restoreBackupUnified,
  triggerAsyncBackupJob,
} from '../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../lib/backupSecurity';
import { startRetentionScheduler } from '../../../lib/retention';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function createFileWebStream(filePath: string): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk: string | Buffer) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      nodeStream.on('end', () => {
        try {
          controller.close();
        } catch {}
      });
      nodeStream.on('error', (err) => {
        try {
          controller.error(err);
        } catch {}
      });
    },
    cancel() {
      try {
        nodeStream.destroy();
      } catch {}
    },
  });
}

export async function POST(request: Request) {
  try {
    if (!isLocalLoopbackRequest(request)) {
      return forbiddenLoopbackResponse();
    }
    const guard = await enforceApiRbac(request, {
      routePath: '/api/backup',
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    try {
      startRetentionScheduler();
    } catch {}

    let body: any = {};
    try {
      body = await request.json();
    } catch {}

    // Support restoring a specific snapshot or inline backup payload cleanly (.labbak or .json)
    if (body?.action === 'restore') {
      const password =
        request.headers.get('x-backup-passphrase')?.trim() ||
        (typeof body?.password === 'string' && body.password.trim()
          ? body.password.trim()
          : undefined);

      if (body?.fileName) {
        const fullPath = resolveSafeBackupSnapshotPath(String(body.fileName));
        if (!fullPath) {
          return NextResponse.json(
            { success: false, message: 'ملف النسخة الاحتياطية المطلوب غير موجود' },
            { status: 404 }
          );
        }

        const result = await restoreBackupUnified({
          kind: 'fileName',
          fileName: path.basename(fullPath),
          password,
        });
        if (!result.success) {
          return NextResponse.json(result, { status: 400 });
        }
        return NextResponse.json(result);
      }

      const inlineJsonText =
        typeof body?.data === 'string'
          ? body.data
          : body?.data && typeof body.data === 'object'
            ? JSON.stringify(body.data)
            : Array.isArray(body?.patients) && Array.isArray(body?.samples)
              ? JSON.stringify(body)
              : null;

      if (!inlineJsonText) {
        return NextResponse.json(
          { success: false, message: 'مطلوب تحديد اسم ملف النسخة أو بيانات الاستعادة' },
          { status: 400 }
        );
      }

      const result = await restoreBackupUnified({
        kind: 'jsonText',
        jsonText: inlineJsonText,
        password,
      });
      if (!result.success) {
        return NextResponse.json(result, { status: 400 });
      }
      return NextResponse.json(result);
    }

    const label = typeof body?.label === 'string' && body.label.trim() ? body.label.trim() : 'user_manual';
    const password =
      request.headers.get('x-backup-passphrase')?.trim() ||
      (typeof body?.password === 'string' && body.password.trim()
        ? body.password.trim()
        : undefined);
    // Batch 4 (AUD-13): Default AES-256-GCM encryption ON unless explicitly disabled
    const encrypt = body?.encrypt !== false || Boolean(password);
    const maxKeep = typeof body?.maxKeep === 'number' ? body.maxKeep : undefined;
    const secondaryBackupDir =
      typeof body?.secondaryBackupDir === 'string' && body.secondaryBackupDir.trim()
        ? body.secondaryBackupDir.trim()
        : undefined;

    if (body?.async === true) {
      const triggered = triggerAsyncBackupJob({
        label,
        trigger: 'api',
        encrypt,
        password,
        maxKeep,
      });
      return NextResponse.json(
        {
          success: true,
          async: true,
          deduplicated: triggered.deduplicated,
          jobId: triggered.job.id,
          status: triggered.job.status,
          job: triggered.job,
          statusUrl: `/api/backup/status?jobId=${encodeURIComponent(triggered.job.id)}`,
          message: 'تم بدء إنشاء النسخة الاحتياطية في الخلفية.',
        },
        { status: 202 }
      );
    }

    const result = await createBackupSnapshotUnified({
      label,
      trigger: 'manual',
      encrypt,
      password,
      maxKeep,
      secondaryBackupDir,
    });

    const snapshots = listBackupSnapshotsUnified();
    const snap = snapshots.find((s) => s.fileName === result.fileName) || {
      fileName: result.fileName,
      sizeBytes: result.sizeBytes,
      createdAt: result.createdAt,
      format: result.format,
      encrypted: result.encrypted,
      quickCheck: result.quickCheck,
      counts: result.counts,
    };

    return NextResponse.json({
      success: true,
      backup: snap,
      fileName: snap.fileName,
      sizeBytes: snap.sizeBytes,
      createdAt: snap.createdAt,
      format: snap.format,
      encrypted: snap.encrypted,
      quickCheck: result.quickCheck,
      counts: result.counts,
      prunedCount: result.prunedCount,
      message: 'تم إنشاء النسخة الاحتياطية بنجاح',
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل إنشاء النسخة الاحتياطية', { logTag: 'BackupPOST' });
  }
}

export async function GET(request: Request) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }
  const guard = await enforceApiRbac(request, {
    routePath: '/api/backup',
    method: 'GET',
  });
  if (!guard.ok) return guard.response;

  try {
    try {
      startRetentionScheduler();
    } catch {}

    const url = new URL(request.url);
    if (url.searchParams.get('status') === '1') {
      const jobId = url.searchParams.get('jobId') || undefined;
      return NextResponse.json({
        success: true,
        ...getBackupStatusSnapshot(jobId),
      });
    }

    const fileNameParam = url.searchParams.get('fileName');
    const downloadParam = url.searchParams.get('download');

    if (fileNameParam) {
      const fullPath = resolveSafeBackupSnapshotPath(fileNameParam);
      if (!fullPath) {
        return NextResponse.json(
          { success: false, message: 'ملف النسخة الاحتياطية غير موجود' },
          { status: 404 }
        );
      }

      const cleanName = path.basename(fullPath);
      const stat = fs.statSync(fullPath);

      if (cleanName.toLowerCase().endsWith('.labbak')) {
        const acceptBinary = (request.headers.get('accept') || '').includes('application/octet-stream');
        if (downloadParam === '1' || acceptBinary) {
          const stream = createFileWebStream(fullPath);
          return new NextResponse(stream, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(stat.size),
              ...(downloadParam === '1'
                ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(cleanName)}"` }
                : {}),
              'Cache-Control': 'no-store, no-cache, must-revalidate',
            },
          });
        }

        // Preserve compatibility with UI callers that fetch `.text()` and immediately POST JSON to `/api/backup/restore`
        const parsed = readLabbakHeader(fullPath);
        return NextResponse.json(
          {
            format: 'labbak-ref',
            fileName: cleanName,
            sizeBytes: stat.size,
            encrypted: Boolean(parsed?.encrypted),
            quickCheck: parsed?.header?.quickCheck || null,
            counts: parsed?.header?.counts || null,
          },
          {
            headers: {
              'Cache-Control': 'no-store, no-cache, must-revalidate',
            },
          }
        );
      }

      const stream = createFileWebStream(fullPath);
      return new NextResponse(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(stat.size),
          ...(downloadParam === '1'
            ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(cleanName)}"` }
            : {}),
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    }

    const snapshots = listBackupSnapshotsUnified();
    return NextResponse.json(snapshots);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قائمة النسخ الاحتياطية', { logTag: 'BackupGET' });
  }
}
