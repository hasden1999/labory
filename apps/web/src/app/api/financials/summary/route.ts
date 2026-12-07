import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  getFinancialCacheVersion,
  getFinancialSummarySql,
  getSampleRepoCacheVersion,
  isSqlitePrimaryEnabled,
} from '../../../../lib/repos';
import { getServerBootId } from '../../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

interface FinancialSummaryCacheEntry {
  dbUrl: string;
  versionKey: string;
  dayKey: string;
  expiresAt: number;
  etag: string;
  jsonBody: string;
}

const SUMMARY_CACHE_TTL_MS = 60 * 1000;
const globalForSummaryCache = globalThis as unknown as {
  __labryoFinancialSummaryCache?: Map<string, FinancialSummaryCacheEntry>;
};

function getSummaryCache(): Map<string, FinancialSummaryCacheEntry> {
  if (!globalForSummaryCache.__labryoFinancialSummaryCache) {
    globalForSummaryCache.__labryoFinancialSummaryCache = new Map();
  }
  return globalForSummaryCache.__labryoFinancialSummaryCache;
}

function getLocalTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/financials/summary', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const rawTimeframe = (searchParams.get('timeframe') || 'all').toLowerCase();
    const timeframe = (['today', 'week', 'month', 'year', 'all'].includes(rawTimeframe)
      ? rawTimeframe
      : 'all') as 'today' | 'week' | 'month' | 'year' | 'all';

    const currentDbUrl = process.env.DATABASE_URL || '';
    const versionKey = `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`;
    const dayKey = getLocalTodayKey();
    const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';
    const cache = getSummaryCache();

    if (isSqlitePrimaryEnabled()) {
      const hit = cache.get(timeframe);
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

    const summary = await getFinancialSummarySql(timeframe);

    if (isSqlitePrimaryEnabled()) {
      const jsonBody = JSON.stringify(summary);
      const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
      const etag = `W/"fin-sum-${getServerBootId()}-${timeframe}-${hash}"`;
      cache.set(timeframe, {
        dbUrl: currentDbUrl,
        versionKey: `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`,
        dayKey,
        expiresAt: Date.now() + SUMMARY_CACHE_TTL_MS,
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

    return NextResponse.json(summary);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل في حساب الملخص المالي', { logTag: 'financials_summary' });
  }
}
