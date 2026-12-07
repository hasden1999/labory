import { NextResponse } from 'next/server';
import { getSettingsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

/**
 * Public minimal lab branding endpoint (AUD-46).
 * Returns ONLY non-sensitive public branding required by the login screen,
 * `/connect`, and `/verify/[id]` QR verification page — never leaks internal
 * server paths, settings revision, LAN IPs, WhatsApp settings, or clinical config.
 */
export async function GET() {
  try {
    const settings = (await getSettingsSql()) || ({} as any);
    const rawAuthMode = String(settings?.authMode || '').trim().toUpperCase();
    const authMode = rawAuthMode === 'MULTI_USER' ? 'MULTI_USER' : 'SINGLE_USER';

    return NextResponse.json(
      {
        labName: typeof settings?.labName === 'string' ? settings.labName : '',
        labSubtitle: typeof settings?.labSubtitle === 'string' ? settings.labSubtitle : '',
        logoUrl:
          typeof settings?.logoUrl === 'string'
            ? settings.logoUrl
            : typeof settings?.logoPath === 'string'
              ? settings.logoPath
              : '',
        authMode,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch {
    return NextResponse.json(
      {
        labName: '',
        labSubtitle: '',
        logoUrl: '',
        authMode: 'SINGLE_USER',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
