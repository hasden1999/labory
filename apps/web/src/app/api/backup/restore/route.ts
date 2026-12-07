import fs from 'fs';
import { NextResponse } from 'next/server';
import {
  isLabbakBuffer,
  MAX_BACKUP_PAYLOAD_BYTES,
  restoreBackupUnified,
  streamReadableToTempFile,
} from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let cleanupDir: string | null = null;
  try {
    if (!isLocalLoopbackRequest(request)) {
      return forbiddenLoopbackResponse();
    }
    const guard = await enforceApiRbac(request, {
      routePath: '/api/backup/restore',
      method: 'POST',
    });
    if (!guard.ok) return guard.response;

    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    const headerPassword = request.headers.get('x-backup-passphrase')?.trim() || undefined;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const uploaded = form.get('file') || form.get('backup');
      const formPassword = form.get('passphrase') || form.get('password');
      const password =
        (typeof formPassword === 'string' && formPassword.trim() ? formPassword.trim() : undefined) ||
        headerPassword;

      if (!uploaded || typeof uploaded === 'string') {
        return NextResponse.json({ success: false, message: 'ملف النسخة الاحتياطية مفقود' }, { status: 400 });
      }

      if (uploaded.size <= 0) {
        return NextResponse.json({ success: false, message: 'ملف النسخة الاحتياطية فارغ' }, { status: 400 });
      }
      if (uploaded.size > MAX_BACKUP_PAYLOAD_BYTES) {
        return NextResponse.json(
          { success: false, message: 'ملف النسخة كبير جداً (الحد 2GB)' },
          { status: 413 }
        );
      }

      // Stream uploaded File chunks directly to os.tmpdir() instead of buffering entire >250MB payload in RAM
      const streamed = await streamReadableToTempFile(uploaded.stream(), MAX_BACKUP_PAYLOAD_BYTES);
      cleanupDir = streamed.cleanupDir;

      const result = isLabbakBuffer(streamed.headerMagic)
        ? await restoreBackupUnified({ kind: 'labbakFile', filePath: streamed.tempFilePath, password })
        : await restoreBackupUnified({
            kind: 'jsonText',
            jsonText: fs.readFileSync(streamed.tempFilePath, 'utf8'),
            password,
          });

      if (!result.success) {
        return NextResponse.json(result, { status: 400 });
      }
      return NextResponse.json(result);
    }

    if (!request.body) {
      return NextResponse.json({ success: false, message: 'ملف النسخة الاحتياطية فارغ' }, { status: 400 });
    }

    // Stream raw request body directly to os.tmpdir() (supports >250MB up to 2GB safely)
    const streamed = await streamReadableToTempFile(request.body, MAX_BACKUP_PAYLOAD_BYTES);
    cleanupDir = streamed.cleanupDir;

    if (streamed.sizeBytes === 0) {
      return NextResponse.json({ success: false, message: 'ملف النسخة الاحتياطية فارغ' }, { status: 400 });
    }

    const result = isLabbakBuffer(streamed.headerMagic)
      ? await restoreBackupUnified({
          kind: 'labbakFile',
          filePath: streamed.tempFilePath,
          password: headerPassword,
        })
      : await restoreBackupUnified({
          kind: 'jsonText',
          jsonText: fs.readFileSync(streamed.tempFilePath, 'utf8'),
          password: headerPassword,
        });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    if (err?.code === 'PAYLOAD_TOO_LARGE') {
      return NextResponse.json(
        { success: false, message: 'ملف النسخة كبير جداً (الحد 2GB)' },
        { status: 413 }
      );
    }
    return safeApiErrorResponse(err, 'خطأ أثناء استرجاع النسخة الاحتياطية', { logTag: 'BackupRestore' });
  } finally {
    if (cleanupDir) {
      try {
        fs.rmSync(cleanupDir, { recursive: true, force: true });
      } catch {}
    }
  }
}
