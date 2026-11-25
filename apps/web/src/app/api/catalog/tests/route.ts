import { NextResponse } from 'next/server';
import { listCatalogTestsSql } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET() {
  const tests = await listCatalogTestsSql();
  return NextResponse.json(tests);
}