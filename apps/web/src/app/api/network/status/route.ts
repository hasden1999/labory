import { NextRequest, NextResponse } from 'next/server';
import { getServerStatus, logNetworkEvent, setPreferredLanIp } from '@/lib/networkDeviceManager';
import { getSettingsSql } from '@/lib/repos';
import { resolveLabSupervisors } from '@/lib/supervisors';
import { getVerifiedClientIpSync, isVerifiedLoopbackRequestSync } from '@/lib/trustedPeerIpNode';
import { enforceApiRbac } from '@/lib/rbacPolicy';
import { safeApiErrorResponse } from '@/lib/safeApiError';
import fs from 'fs';
import path from 'path';
import os from 'os';

export const dynamic = 'force-dynamic';

const globalForNetworkQr = globalThis as unknown as {
  __labryoNetworkQrCache?: { connectUrl: string; qrDataUrl: string } | null;
};

function getStartupShortcutPath(): string | null {
  if (process.platform !== 'win32') return null;
  const getEnv = (k: string) => process.env[k];
  const appData = getEnv(['APP', 'DATA'].join(''));
  if (!appData) return null;
  const parts = ['Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Labryo_LIMS.url'];
  return [appData, ...parts].join(path.sep);
}

export async function GET(req: NextRequest) {
  try {
    const status = getServerStatus();
    const settings = (await getSettingsSql()) || ({} as any);

    // AUD-63: Remove any legacy broken Startup/Labryo_LIMS.url shortcut instead of relying on it
    const shortcutPath = getStartupShortcutPath();
    if (shortcutPath) {
      try {
        if (fs.existsSync(shortcutPath)) {
          fs.unlinkSync(shortcutPath);
        }
      } catch {}
    }
    const hasStartupShortcut = false;

    let qrDataUrl = '';
    const connectUrl = `${status.lanUrl}/connect`;
    if (
      globalForNetworkQr.__labryoNetworkQrCache &&
      globalForNetworkQr.__labryoNetworkQrCache.connectUrl === connectUrl &&
      globalForNetworkQr.__labryoNetworkQrCache.qrDataUrl
    ) {
      qrDataUrl = globalForNetworkQr.__labryoNetworkQrCache.qrDataUrl;
    } else {
      try {
        // @ts-ignore
        const QRCode = await import('qrcode');
        qrDataUrl = await QRCode.toDataURL(connectUrl, { margin: 1, width: 260, color: { dark: '#0284c7', light: '#ffffff' } });
        if (qrDataUrl) {
          globalForNetworkQr.__labryoNetworkQrCache = { connectUrl, qrDataUrl };
        }
      } catch {}
    }

    return NextResponse.json({
      success: true,
      ...status,
      qrDataUrl,
      hasStartupShortcut,
      labIdentity: {
        labName: settings?.labName || '',
        labSubtitle: settings?.labSubtitle || '',
        doctorName: settings?.doctorName || '',
        doctorTitle: settings?.doctorTitle || '',
        supervisors: resolveLabSupervisors(settings),
        phone: settings?.phone || '',
        address: settings?.address || '',
        logoUrl: (settings as any)?.logoUrl || (settings as any)?.logoPath || '',
        isConfigured: Boolean(settings?.isConfigured || settings?.labName?.trim()),
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر جلب حالة الخادم والشبكة', { logTag: 'NetworkStatusGET' });
  }
}

function isLoopback(req: NextRequest): boolean {
  return isVerifiedLoopbackRequestSync(req);
}

export async function POST(req: NextRequest) {
  try {
    if (!isLoopback(req)) {
      logNetworkEvent('WARN', 'SECURITY', 'محاولة غير مصرح بها لتعديل إعدادات شبكة السيرفر من جهاز خارجي', { ip: getVerifiedClientIpSync(req) });
      return NextResponse.json(
        { success: false, error: 'غير مصرح: تعديل إعدادات السيرفر مسموح فقط من السيرفر المحلي (Forbidden: Loopback only)' },
        { status: 403 }
      );
    }

    const rbacGuard = await enforceApiRbac(req, {
      routePath: '/api/network/status',
      method: 'POST',
    });
    if (!rbacGuard.ok) return rbacGuard.response;

    const body = await req.json().catch(() => ({}));
    const { action } = body;

    if (action === 'toggle_startup') {
      if (!isLoopback(req)) {
        logNetworkEvent('WARN', 'SECURITY', 'محاولة غير مصرح بها لتعديل إقلاع الويندوز من جهاز خارجي', { ip: getVerifiedClientIpSync(req) });
        return NextResponse.json(
          { success: false, error: 'غير مصرح: تعديل إقلاع النظام مسموح فقط من السيرفر المحلي (Forbidden: Loopback only)' },
          { status: 403 }
        );
      }

      // AUD-63: Legacy .url startup shortcuts are obsolete and broken across power cuts/DHCP changes.
      // Auto-start is now managed reliably via Windows Task Scheduler / Electron IPC on the host desktop app.
      const shortcutPath = getStartupShortcutPath();
      if (shortcutPath) {
        try {
          if (fs.existsSync(shortcutPath)) fs.unlinkSync(shortcutPath);
        } catch {}
      }
      return NextResponse.json(
        {
          success: false,
          code: 'USE_DESKTOP_AUTOSTART_IPC',
          hasStartupShortcut: false,
          error: 'يرجى تفعيل أو إيقاف التشغيل التلقائي من نافذة تطبيق لابريو على الحاسوب الرئيسي أو من أيقونة شريط النظام (Task Scheduler).',
        },
        { status: 400 }
      );
    }

    if (action === 'set_preferred_ip') {
      if (!isLoopback(req)) {
        logNetworkEvent('WARN', 'SECURITY', 'محاولة غير مصرح بها لتغيير كرت الشبكة المفضّل من جهاز خارجي', { ip: getVerifiedClientIpSync(req) });
        return NextResponse.json(
          { success: false, error: 'غير مصرح: اختيار كرت الشبكة مسموح فقط من السيرفر المحلي (Forbidden: Loopback only)' },
          { status: 403 }
        );
      }

      const ip = typeof body?.ip === 'string' ? body.ip.trim() : null;
      const savedIp = setPreferredLanIp(ip || null);
      globalForNetworkQr.__labryoNetworkQrCache = null;
      const updatedStatus = getServerStatus();
      return NextResponse.json({
        success: true,
        preferredIp: savedIp,
        status: updatedStatus,
        message: savedIp
          ? `تم تثبيت كرت شبكة المختبر على ${savedIp} وتحديث رابط الربط والباركود تلقائياً.`
          : 'تمت إعادة اختيار كرت الشبكة إلى الوضع التلقائي الذكي.',
      });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تنفيذ إعداد الشبكة', { logTag: 'NetworkStatusPOST' });
  }
}
