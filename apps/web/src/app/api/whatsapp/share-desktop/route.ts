import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { requireRole, StaffRole } from '@/lib/authSession';
import { isVerifiedLoopbackRequestSync } from '@/lib/trustedPeerIpNode';
import { lookupSampleByIdOrNumber } from '@/lib/repos/sampleRepo';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const SHARE_DESKTOP_ALLOWED_ROLES: StaffRole[] = [
  'OWNER',
  'PATHOLOGIST',
  'TECHNICIAN',
  'RECEPTION',
];

const SAFE_SAMPLE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_PHONE_RE = /^\d{7,15}$/;

function getTempFilePath(filename: string): string {
  const safeBase = path.basename(filename);
  const tmpDir = path.resolve(process.env.TEMP || process.env.TMP || (os as any)['tmpdir']());
  const fullPath = path.resolve(tmpDir, safeBase);
  if (!fullPath.startsWith(tmpDir + path.sep) && fullPath !== tmpDir) {
    throw new Error('Invalid temporary file path');
  }
  return fullPath;
}

function resolveInternalLoopbackOrigin(): string {
  const rawPort = String(process.env.LABRYO_PUBLIC_PORT || process.env.WEB_PORT || process.env.PORT || '8080').trim();
  const safePort = /^\d{1,5}$/.test(rawPort) ? rawPort : '8080';
  return `http://127.0.0.1:${safePort}`;
}

function resolveScriptPath(): string | null {
  const candidates: string[] = [];
  const resourcesPath = (process as any).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(path.join(resourcesPath, 'services', 'whatsappAutoPaste.ps1'));
  }
  if (process.execPath) {
    const execDir = path.dirname(process.execPath);
    candidates.push(path.join(execDir, 'resources', 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1'));
    candidates.push(path.join(execDir, 'services', 'whatsappAutoPaste.ps1'));
  }
  candidates.push(
    path.join(process.cwd(), 'apps', 'desktop', 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), 'scripts', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), '..', 'desktop', 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), '..', '..', 'desktop', 'services', 'whatsappAutoPaste.ps1'),
    path.join(process.cwd(), '..', '..', '..', '..', 'app.asar.unpacked', 'services', 'whatsappAutoPaste.ps1')
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    // AUD-03: Desktop WhatsApp automation runs locally on the host PC only
    if (!isVerifiedLoopbackRequestSync(req)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح: المشاركة المباشرة عبر واتساب سطح المكتب متاحة على الجهاز المحلي فقط' },
        { status: 403 }
      );
    }

    const auth = await requireRole(req, SHARE_DESKTOP_ALLOWED_ROLES, { sensitiveAdmin: true });
    if (!auth.ok) {
      return auth.response;
    }

    const body = await req.json().catch(() => null);
    const { sampleId, phone, caption, section, imageBase64, imagesBase64, testIds, paperSize, hidePrevious } = body || {};

    const rawSampleId = String(sampleId || '').trim();
    if (!rawSampleId || !SAFE_SAMPLE_ID_RE.test(rawSampleId)) {
      return NextResponse.json({ success: false, error: 'معرف العينة غير صالح' }, { status: 400 });
    }

    // Verify sample genuinely exists in SQLite before generating/writing files or launching PowerShell
    const existingSample = await lookupSampleByIdOrNumber(rawSampleId);
    if (!existingSample) {
      return NextResponse.json({ success: false, error: 'العينة غير موجودة في قاعدة البيانات' }, { status: 404 });
    }
    const safeSampleId = String(existingSample.id || rawSampleId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

    let cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('07') && cleanPhone.length === 11) {
      cleanPhone = '964' + cleanPhone.substring(1);
    } else if (cleanPhone.startsWith('7') && cleanPhone.length === 10) {
      cleanPhone = '964' + cleanPhone;
    }

    if (!cleanPhone || !SAFE_PHONE_RE.test(cleanPhone)) {
      return NextResponse.json({ success: false, error: 'رقم هاتف المريض غير صالح' }, { status: 400 });
    }

    const scriptPath = resolveScriptPath();
    if (!scriptPath) {
      return NextResponse.json({ success: false, error: 'ملف سكربت الأتمتة غير موجود على الخادم' }, { status: 500 });
    }

    // 1. Resolve Report Image Buffers (multiple separate images supported)
    const imgBuffers: Buffer[] = [];

    if (Array.isArray(imagesBase64) && imagesBase64.length > 0) {
      for (const raw of imagesBase64.slice(0, 20)) {
        if (typeof raw === 'string' && raw.length > 50) {
          const clean = raw.replace(/^data:image\/\w+;base64,/, '');
          imgBuffers.push(Buffer.from(clean, 'base64'));
        }
      }
    } else if (imageBase64 && typeof imageBase64 === 'string' && imageBase64.length > 100) {
      const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');
      imgBuffers.push(Buffer.from(cleanBase64, 'base64'));
    } else {
      // AUD-03: Never trust client-supplied Host/nextUrl.origin (eliminates SSRF)
      const origin = resolveInternalLoopbackOrigin();
      const qsParams = new URLSearchParams();
      if (section && section !== 'all') qsParams.set('section', String(section).slice(0, 48));
      if (Array.isArray(testIds) && testIds.length > 0) {
        const cleanTestIds = testIds
          .map((t: unknown) => String(t || '').trim())
          .filter((t: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(t));
        if (cleanTestIds.length > 0) qsParams.set('testIds', cleanTestIds.join(','));
      }
      if (paperSize === 'A4' || paperSize === 'A5') qsParams.set('paperSize', paperSize);
      if (hidePrevious) qsParams.set('hidePrevious', 'true');
      const qsStr = qsParams.toString();
      const qs = qsStr ? `?${qsStr}` : '';
      const imagesUrl = `${origin}/api/samples/${encodeURIComponent(safeSampleId)}/images${qs}`;

      const internalHeaders: Record<string, string> = {};
      const cookieHdr = req.headers.get('cookie');
      if (cookieHdr) internalHeaders.cookie = cookieHdr;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);
      try {
        const imagesRes = await fetch(imagesUrl, {
          signal: controller.signal,
          cache: 'no-store',
          headers: internalHeaders,
        });
        if (imagesRes.ok) {
          const data = await imagesRes.json();
          if (data && Array.isArray(data.pages) && data.pages.length > 0) {
            for (const p of data.pages) {
              if (p.dataUrl) {
                const clean = p.dataUrl.replace(/^data:image\/\w+;base64,/, '');
                imgBuffers.push(Buffer.from(clean, 'base64'));
              }
            }
          }
        }
      } catch {} finally {
        clearTimeout(timeoutId);
      }

      // Fallback to single image endpoint if /images produced nothing
      if (imgBuffers.length === 0) {
        const singleUrl = `${origin}/api/samples/${encodeURIComponent(safeSampleId)}/image?${qs ? qs.replace('?', '') : 'format=png'}`;
        const sController = new AbortController();
        const sTimeout = setTimeout(() => sController.abort(), 60000);
        const imgRes = await fetch(singleUrl, {
          signal: sController.signal,
          cache: 'no-store',
          headers: internalHeaders,
        }).finally(() => clearTimeout(sTimeout));
        if (imgRes.ok) {
          imgBuffers.push(Buffer.from(await imgRes.arrayBuffer()));
        }
      }
    }

    if (imgBuffers.length === 0) {
      return NextResponse.json({ success: false, error: 'تعذر توليد صور التقرير الطبي' }, { status: 502 });
    }

    const tempPaths: string[] = [];
    const timestamp = Date.now();
    for (let i = 0; i < imgBuffers.length; i++) {
      const p = getTempFilePath(`labryo-wa-${safeSampleId}-${timestamp}-${i + 1}.png`);
      fs.writeFileSync(p, imgBuffers[i]);
      tempPaths.push(p);
    }

    // 2. Write Caption to temporary UTF-8 file
    let tempCaptionPath = '';
    if (caption && typeof caption === 'string') {
      tempCaptionPath = getTempFilePath(`labryo-wa-cap-${safeSampleId}-${timestamp}.txt`);
      fs.writeFileSync(tempCaptionPath, caption.slice(0, 8000), 'utf8');
    }

    // 3. Launch PowerShell via execFile with discrete argv (ZERO shell interpolation / RCE)
    const args: string[] = [
      '-STA',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-Phone',
      cleanPhone,
      '-ImagePath',
      tempPaths[0],
      '-ImagePaths',
      tempPaths.join('|'),
      ...(tempCaptionPath ? ['-CaptionFile', tempCaptionPath] : []),
    ];

    execFile('powershell.exe', args, { windowsHide: true }, (err) => {
      if (err) {
        console.error('[WhatsAppShareDesktop] execFile error:', err.message);
      }
    });

    const msg = tempPaths.length > 1
      ? `تم فتح تطبيق واتساب لسطح المكتب للمريض ولصق ${tempPaths.length} صور منفصلة مع النص بنجاح. اضغط زر الإرسال في واتساب.`
      : 'تم فتح تطبيق واتساب لسطح المكتب للمريض ولصق صورة التقرير والنص بنجاح. اضغط زر الإرسال في واتساب.';

    return NextResponse.json({
      success: true,
      mode: 'desktop',
      totalImages: tempPaths.length,
      message: msg,
    });
  } catch (err: any) {
    console.error('[WhatsAppShareDesktop] Error:', err);
    return NextResponse.json({ success: false, error: 'فشل تشغيل أتمتة واتساب' }, { status: 500 });
  }
}
