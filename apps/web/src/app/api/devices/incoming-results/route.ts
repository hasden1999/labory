import { NextResponse } from 'next/server';
import { clampLimit, listIncomingResultsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const status = searchParams.get('status') || 'ALL';
    const deviceId = searchParams.get('deviceId') || undefined;

    const results = await listIncomingResultsSql({ limit, status, deviceId });
    return NextResponse.json({ results });
  } catch (err: any) {
    return NextResponse.json({ message: 'فشل جلب سجل النتائج الواردة', error: err?.message }, { status: 500 });
  }
}
