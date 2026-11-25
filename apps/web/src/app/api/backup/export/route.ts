import fs from 'fs';
import { NextResponse } from 'next/server';
import {
  exportFullStoreJsonFromSqlite,
  exportLabbakToTempFile,
} from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';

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
    const explicitlyEnabledEncrypt =
      Boolean(password) ||
      encryptParam === '1' ||
      encryptParam === 'true' ||
      bodyParams?.encrypt === true;

    // Default encryption to ON (AES-256-GCM using local HKDF key or user passphrase) for all
    // `.labbak` exports and POST export requests; bare GET `/api/backup/export` without format/encrypt
    // preserves legacy JSON compatibility for existing tooling/tests.
    const useLabbak =
      requestedFormat === 'labbak' ||
      explicitlyEnabledEncrypt ||
      (Boolean(bodyParams?.isPost) && requestedFormat !== 'json');
    const encrypt = !explicitlyDisabledEncrypt;

    if (useLabbak) {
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
    }

    // Legacy JSON export — backed by full SQLite read on 64-bit runtime
    const { store, labName } = await exportFullStoreJsonFromSqlite();
    const labNameClean = (labName || 'Labryo')
      .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]/g, '_')
      .substring(0, 30);
    const dateStr = new Date().toISOString().split('T')[0];
    const fileName = `Labryo_Backup_${labNameClean}_${dateStr}.json`;

    const jsonString = JSON.stringify(store);
    return new NextResponse(jsonString, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(fileName)}"`,
        'X-Backup-Format': 'json',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: 'فشل تصدير النسخة الاحتياطية: ' + (err?.message || '') },
      { status: 500 }
    );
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
