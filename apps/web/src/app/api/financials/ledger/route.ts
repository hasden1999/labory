import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  clampLimit,
  clampPage,
  getFinancialCacheVersion,
  getSampleRepoCacheVersion,
  isSqlitePrimaryEnabled,
  listLedgerSql,
} from '../../../../lib/repos';
import { getServerBootId } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

interface LedgerCacheEntry {
  dbUrl: string;
  versionKey: string;
  dayKey: string;
  expiresAt: number;
  etag: string;
  jsonBody: string;
}

const LEDGER_CACHE_TTL_MS = 60 * 1000;
const LEDGER_CACHE_MAX = 24;
const globalForLedgerCache = globalThis as unknown as {
  __labryoFinancialLedgerCache?: Map<string, LedgerCacheEntry>;
};

function getLedgerCache(): Map<string, LedgerCacheEntry> {
  if (!globalForLedgerCache.__labryoFinancialLedgerCache) {
    globalForLedgerCache.__labryoFinancialLedgerCache = new Map();
  }
  return globalForLedgerCache.__labryoFinancialLedgerCache;
}

function getLocalTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/ledger', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const page = clampPage(searchParams.get('page'), 1);
    const limit = clampLimit(searchParams.get('limit'), 50, 200);
    const rawType = (searchParams.get('type') || 'ALL').toUpperCase();
    const type = (['ALL', 'INCOME', 'EXPENSE', 'DEBT'].includes(rawType) ? rawType : 'ALL') as
      | 'ALL'
      | 'INCOME'
      | 'EXPENSE'
      | 'DEBT';
    const timeframe = searchParams.get('timeframe') || 'all';
    const search = searchParams.get('query') || searchParams.get('search') || undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;
    const paymentMethod = searchParams.get('paymentMethod') || undefined;

    const currentDbUrl = process.env.DATABASE_URL || '';
    const versionKey = `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`;
    const dayKey = getLocalTodayKey();
    const cacheKey = searchParams.toString();
    const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';
    const cache = getLedgerCache();

    if (isSqlitePrimaryEnabled()) {
      const hit = cache.get(cacheKey);
      if (
        hit &&
        hit.dbUrl === currentDbUrl &&
        hit.versionKey === versionKey &&
        hit.dayKey === dayKey &&
        Date.now() < hit.expiresAt
      ) {
        if (ifNoneMatch && ifNoneMatch === hit.etag) {
          return new NextResponse(null, {
            status: 304,
            headers: {
              ETag: hit.etag,
              'Cache-Control': 'private, max-age=0, must-revalidate',
            },
          });
        }
        return new NextResponse(hit.jsonBody, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ETag: hit.etag,
            'Cache-Control': 'private, max-age=0, must-revalidate',
          },
        });
      }
    }

    const result = await listLedgerSql({
      page,
      limit,
      type,
      timeframe,
      search,
      startDate,
      endDate,
      paymentMethod,
    });

    if (isSqlitePrimaryEnabled()) {
      const jsonBody = JSON.stringify(result);
      const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
      const etag = `W/"fin-ledger-${getServerBootId()}-${hash}"`;
      if (cache.size >= LEDGER_CACHE_MAX) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
      }
      cache.set(cacheKey, {
        dbUrl: currentDbUrl,
        versionKey: `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`,
        dayKey,
        expiresAt: Date.now() + LEDGER_CACHE_TTL_MS,
        etag,
        jsonBody,
      });
      if (ifNoneMatch && ifNoneMatch === etag) {
        return new NextResponse(null, {
          status: 304,
          headers: {
            ETag: etag,
            'Cache-Control': 'private, max-age=0, must-revalidate',
          },
        });
      }
      return new NextResponse(jsonBody, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ETag: etag,
          'Cache-Control': 'private, max-age=0, must-revalidate',
        },
      });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تحميل سجل الحركات المالية', { logTag: 'financials_ledger' });
  }
}
