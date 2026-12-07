import { NextResponse } from 'next/server';
import { whatsappWebEngine } from '../../../../lib/whatsappWebEngine';
import { requireRole } from '../../../../lib/authSession';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const auth = await requireRole(request, ['OWNER']);
    if (!auth.ok) {
      return auth.response;
    }

    const result = await whatsappWebEngine.logout();
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: err?.message || 'تعذر تسجيل الخروج من جلسة واتساب ويب',
      },
      { status: 500 }
    );
  }
}
