import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isSqlitePrimaryEnabled } from '@/lib/repos';

export const dynamic = 'force-dynamic';

async function verifySqliteResponsive(timeoutMs = 6000): Promise<boolean> {
  if (!isSqlitePrimaryEnabled()) return true;
  const g = globalThis as unknown as { walInitialized?: boolean; walInitPromise?: Promise<void> | null };
  if (!g.walInitialized || g.walInitPromise) return true;
  try {
    return await Promise.race([
      prisma.$queryRawUnsafe('SELECT 1;').then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  let checkDb = false;
  try {
    checkDb = new URL(request.url).searchParams.get('db') === '1';
  } catch {}

  const g = globalThis as unknown as { walInitialized?: boolean; walInitPromise?: Promise<void> | null };
  if (checkDb || (g.walInitialized && !g.walInitPromise)) {
    const dbOk = await verifySqliteResponsive(6000);
    if (!dbOk) {
      return NextResponse.json(
        { ready: false, status: 'DB_UNAVAILABLE', timestamp: Date.now() },
        {
          status: 503,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          },
        }
      );
    }
  }

  return NextResponse.json(
    { ready: true, status: 'READY', timestamp: Date.now() },
    {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
