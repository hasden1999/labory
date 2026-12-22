import { NextResponse } from 'next/server';
import { getReadOnlyPrisma, initDbWAL, prisma, type MigrationProgressState } from '@/lib/prisma';
import { isSqlitePrimaryEnabled } from '@/lib/repos';

export const dynamic = 'force-dynamic';

type PrismaGlobalState = {
  walInitialized?: boolean;
  walInitError?: string | null;
  walInitPromise?: Promise<void> | null;
  migrationProgress?: MigrationProgressState | null;
};

type DbReadinessCheck =
  | { ok: true; status: 'READY' }
  | {
      ok: false;
      status: 'DB_CORRUPT_OR_INIT_FAILED' | 'STARTING' | 'MIGRATING' | 'DB_UNAVAILABLE';
      reason?: string;
      migrationStep?: string;
      migrationStartedAt?: number;
      migrationUpdatedAt?: number;
    };

async function verifySqliteResponsive(
  timeoutMs = 6000,
  triggerInitIfNeeded = false
): Promise<DbReadinessCheck> {
  if (!isSqlitePrimaryEnabled()) return { ok: true, status: 'READY' };
  const g = globalThis as unknown as PrismaGlobalState;

  // Fail-closed immediately when boot header check, quick_check, or migration failed (AUD-17)
  if (g.walInitError) {
    return {
      ok: false,
      status: 'DB_CORRUPT_OR_INIT_FAILED',
      reason: String(g.walInitError).slice(0, 200),
    };
  }

  if (!g.walInitialized) {
    if (triggerInitIfNeeded && !g.walInitPromise) {
      // Trigger lazy DB initialization on explicit `?db=1` probe
      void initDbWAL().catch(() => {});
    }
    if (g.walInitPromise) {
      const outcome = await Promise.race([
        g.walInitPromise.then(() => 'DONE' as const).catch(() => 'ERR' as const),
        new Promise<'TIMEOUT'>((resolve) => setTimeout(() => resolve('TIMEOUT'), timeoutMs)),
      ]);
      if (outcome === 'TIMEOUT') {
        if (g.migrationProgress?.active) {
          return {
            ok: false,
            status: 'MIGRATING',
            migrationStep: g.migrationProgress.step,
            migrationStartedAt: g.migrationProgress.startedAt,
            migrationUpdatedAt: g.migrationProgress.updatedAt,
          };
        }
        return { ok: false, status: 'STARTING' };
      }
      if (outcome === 'ERR' || g.walInitError || !g.walInitialized) {
        return {
          ok: false,
          status: 'DB_CORRUPT_OR_INIT_FAILED',
          reason: g.walInitError ? String(g.walInitError).slice(0, 200) : 'Database init failed',
        };
      }
    } else if (triggerInitIfNeeded) {
      return {
        ok: false,
        status: 'DB_CORRUPT_OR_INIT_FAILED',
        reason: g.walInitError ? String(g.walInitError).slice(0, 200) : 'Database not initialized',
      };
    } else {
      // Plain `/ready` without `?db=1` before first DB call reports HTTP server readiness
      return { ok: true, status: 'READY' };
    }
  }

  try {
    const probeClient = await getReadOnlyPrisma().catch(() => prisma);
    const alive = await Promise.race([
      probeClient.$queryRawUnsafe('SELECT 1;').then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
    if (!alive) {
      return { ok: false, status: 'DB_UNAVAILABLE' };
    }
    return { ok: true, status: 'READY' };
  } catch {
    return { ok: false, status: 'DB_UNAVAILABLE' };
  }
}

export async function GET(request: Request) {
  let checkDb = false;
  try {
    checkDb = new URL(request.url).searchParams.get('db') === '1';
  } catch {}

  const g = globalThis as unknown as PrismaGlobalState;
  if (g.walInitError) {
    return NextResponse.json(
      {
        ready: false,
        status: 'DB_CORRUPT_OR_INIT_FAILED',
        corrupt: true,
        timestamp: Date.now(),
      },
      {
        status: 503,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  }

  // Plain `/ready` (without `?db=1`) verifies HTTP server responsiveness immediately without blocking 6s
  // on an in-flight DB init/migration, preventing main.js recovery loop from killing an initializing backend.
  if (checkDb || g.walInitialized) {
    const check = await verifySqliteResponsive(6000, checkDb);
    if (!check.ok) {
      return NextResponse.json(
        {
          ready: false,
          status: check.status,
          ...(check.status === 'DB_CORRUPT_OR_INIT_FAILED' ? { corrupt: true } : {}),
          ...(check.status === 'MIGRATING'
            ? {
                migrationStep: check.migrationStep,
                migrationStartedAt: check.migrationStartedAt,
                migrationUpdatedAt: check.migrationUpdatedAt,
              }
            : {}),
          timestamp: Date.now(),
        },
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
    {
      ready: true,
      status: 'READY',
      ...(g.walInitialized ? {} : { dbInitializing: Boolean(g.walInitPromise) }),
      timestamp: Date.now(),
    },
    {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
