import { NextResponse } from 'next/server';
import { searchPatientsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q') || '';
    const limitParam = searchParams.get('limit');
    const results = await searchPatientsSql(q, {
      limit: limitParam ? Number(limitParam) : undefined,
    });
    return NextResponse.json(results);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل البحث عن المرضى' },
      { status: 500 }
    );
  }
}
