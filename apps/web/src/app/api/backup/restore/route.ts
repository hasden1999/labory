import { NextResponse } from 'next/server';
import {
  isLabbakBuffer,
  MAX_BACKUP_PAYLOAD_BYTES,
  restoreBackupUnified,
} from '../../../../lib/backupEngine';
import { isLocalLoopbackRequest, forbiddenLoopbackResponse } from '../../../../lib/backupSecurity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    if (!isLocalLoopbackRequest(request)) {
      return forbiddenLoopbackResponse();
    }

    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    const headerPassword = request.headers.get('x-backup-passphrase')?.trim() || undefined;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const uploaded = form.get('file') || form.get('backup');
      const formPassword = form.get('password');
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
          { success: false, message: 'ملف النسخة كبير جداً (الحد 250MB)' },
          { status: 413 }
        );
      }

      const buf = Buffer.from(await uploaded.arrayBuffer());
      const result = isLabbakBuffer(buf)
        ? await restoreBackupUnified({ kind: 'labbakBuffer', buffer: buf, password })
        : await restoreBackupUnified({ kind: 'jsonText', jsonText: buf.toString('utf8'), password });

      if (!result.success) {
        return NextResponse.json(result, { status: 400 });
      }
      return NextResponse.json(result);
    }

    const rawBuf = Buffer.from(await request.arrayBuffer());
    if (!rawBuf || rawBuf.length === 0) {
      return NextResponse.json({ success: false, message: 'ملف النسخة الاحتياطية فارغ' }, { status: 400 });
    }

    if (rawBuf.length > MAX_BACKUP_PAYLOAD_BYTES) {
      return NextResponse.json(
        { success: false, message: 'ملف النسخة كبير جداً (الحد 250MB)' },
        { status: 413 }
      );
    }

    const result = isLabbakBuffer(rawBuf)
      ? await restoreBackupUnified({
          kind: 'labbakBuffer',
          buffer: rawBuf,
          password: headerPassword,
        })
      : await restoreBackupUnified({
          kind: 'jsonText',
          jsonText: rawBuf.toString('utf8'),
          password: headerPassword,
        });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: 'خطأ أثناء استرجاع النسخة: ' + (err?.message || '') },
      { status: 500 }
    );
  }
}
