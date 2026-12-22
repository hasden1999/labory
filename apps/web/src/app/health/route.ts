import { NextResponse } from 'next/server';
import { getReadOnlyPrisma, initDbWAL, prisma, type MigrationProgressState } from '@/lib/prisma';
import { isSqlitePrimaryEnabled } from '@/lib/repos';
import { getDiskSpaceInfo } from '@/lib/diskSpaceMonitor';
import { resolveBackupDataDir } from '@/lib/backupEngine';

export const dynamic = 'force-dynamic';

type PrismaGlobalState = {
  walInitialized?: boolean;
  walInitError?: string | null;
  walInitPromise?: Promise<void> | null;
  migrationProgress?: MigrationProgressState | null;
};

async function verifySqliteResponsive(
  timeoutMs = 6000,
  triggerInitIfNeeded = false
): Promise<{ ok: boolean; status: string }> {
  if (!isSqlitePrimaryEnabled()) return { ok: true, status: 'OK' };
  const g = globalThis as unknown as PrismaGlobalState;

  if (g.walInitError) {
    return { ok: false, status: 'DB_CORRUPT_OR_INIT_FAILED' };
  }

  if (!g.walInitialized) {
    if (triggerInitIfNeeded && !g.walInitPromise) {
      void initDbWAL().catch(() => {});
    }
    if (g.walInitPromise) {
      const outcome = await Promise.race([
        g.walInitPromise.then(() => 'DONE' as const).catch(() => 'ERR' as const),
        new Promise<'TIMEOUT'>((resolve) => setTimeout(() => resolve('TIMEOUT'), timeoutMs)),
      ]);
      if (outcome === 'TIMEOUT') {
        return { ok: false, status: g.migrationProgress?.active ? 'MIGRATING' : 'STARTING' };
      }
      if (outcome === 'ERR' || g.walInitError || !g.walInitialized) {
        return { ok: false, status: 'DB_CORRUPT_OR_INIT_FAILED' };
      }
    } else if (triggerInitIfNeeded) {
      return { ok: false, status: 'DB_CORRUPT_OR_INIT_FAILED' };
    } else {
      return { ok: true, status: 'OK' };
    }
  }

  try {
    const probeClient = await getReadOnlyPrisma().catch(() => prisma);
    const alive = await Promise.race([
      probeClient.$queryRawUnsafe('SELECT 1;').then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
    return alive ? { ok: true, status: 'OK' } : { ok: false, status: 'UNAVAILABLE' };
  } catch {
    return { ok: false, status: 'UNAVAILABLE' };
  }
}

export async function GET(request: Request) {
  let checkDb = false;
  try {
    checkDb = new URL(request.url).searchParams.get('db') === '1';
  } catch {}

  const disk = getDiskSpaceInfo(resolveBackupDataDir());
  const diskPayload = {
    level: disk.level,
    freeBytes: disk.freeBytes,
    totalBytes: disk.totalBytes,
    usedPercent: disk.usedPercent,
    message: disk.message,
  };

  const g = globalThis as unknown as PrismaGlobalState;
  if (g.walInitError) {
    return NextResponse.json(
      { status: 'ERROR', app: 'web', db: 'DB_CORRUPT_OR_INIT_FAILED', disk: diskPayload },
      {
        status: 503,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  }

  if (checkDb || g.walInitialized) {
    const check = await verifySqliteResponsive(6000, checkDb);
    if (!check.ok) {
      return NextResponse.json(
        { status: 'ERROR', app: 'web', db: check.status, disk: diskPayload },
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
    { status: 'OK', app: 'web', disk: diskPayload },
    {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
