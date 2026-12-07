import fs from 'fs';
import { NextResponse } from 'next/server';
import { exportLabbakToTempFile } from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function createTempStreamAndCleanup(filePath: string, cleanupDir: string): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      fs.rmSync(cleanupDir, { recursive: true, force: true });
    } catch {}
  };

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
        cleanup();
      });
      nodeStream.on('error', (err) => {
        try {
          controller.error(err);
        } catch {}
        cleanup();
      });
    },
    cancel() {
      try {
        nodeStream.destroy();
      } catch {}
      cleanup();
    },
  });
}

async function handleExport(
  request: Request,
  bodyParams?: { format?: string; encrypt?: boolean; password?: string; isPost?: boolean }
) {
  if (!isLocalLoopbackRequest(request)) {
    return forbiddenLoopbackResponse();
  }
  const guard = await enforceApiRbac(request, {
    routePath: '/api/backup/export',
    method: bodyParams?.isPost ? 'POST' : 'GET',
  });
  if (!guard.ok) return guard.response;

  try {
    const url = new URL(request.url);
    const requestedFormat = (
      bodyParams?.format ||
      url.searchParams.get('format') ||
      ''
    ).toLowerCase();
    const headerPassphrase = request.headers.get('x-backup-passphrase')?.trim() || undefined;
    const password = bodyParams?.password?.trim() || headerPassphrase;
    const encryptParam = url.searchParams.get('encrypt')?.toLowerCase() ?? null;

    const explicitlyDisabledEncrypt =
      !password &&
      (encryptParam === '0' || encryptParam === 'false' || bodyParams?.encrypt === false);
    // Batch 4 (AUD-13, AUD-15): `.labbak` (gzip + AES-256-GCM by default) is the sole complete
    // backup export format to prevent multi-year JSON OOM crashes and missing relational tables.
    if (requestedFormat === 'json') {
      return NextResponse.json(
        {
          success: false,
          error: 'LEGACY_JSON_EXPORT_DISABLED',
          message:
            'تم إيقاف تصدير النسخ الاحتياطي الكامل بصيغة JSON لمنع استنفاد الذاكرة وفقدان الجداول. يرجى استخدام صيغة .labbak الذرّية المشفّرة الكاملة.',
        },
        { status: 400 }
      );
    }

    const encrypt = !explicitlyDisabledEncrypt;
    const exported = await exportLabbakToTempFile({
      encrypt,
      password,
    });

    const stream = createTempStreamAndCleanup(exported.tempFilePath, exported.cleanupDir);
    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(exported.sizeBytes),
        'Content-Disposition': `attachment; filename="${encodeURIComponent(exported.fileName)}"`,
        'X-Backup-Format': 'labbak',
        'X-Backup-Encrypted': exported.encrypted ? '1' : '0',
        'X-Backup-Compression': exported.compression || 'gzip',
        'X-Backup-QuickCheck': exported.quickCheck,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تصدير النسخة الاحتياطية', { logTag: 'BackupExport' });
  }
}

export async function GET(request: Request) {
  return handleExport(request);
}

export async function POST(request: Request) {
  let body: any = {};
  try {
    body = await request.json();
  } catch {}
  return handleExport(request, {
    format: typeof body?.format === 'string' ? body.format : undefined,
    encrypt: typeof body?.encrypt === 'boolean' ? body.encrypt : undefined,
    password: typeof body?.password === 'string' ? body.password : undefined,
    isPost: true,
  });
}
