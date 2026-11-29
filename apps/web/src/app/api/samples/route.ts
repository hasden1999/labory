import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  createSampleSql,
  ensureSampleTubesSql,
  getSampleRepoCacheVersion,
  isSqlitePrimaryEnabled,
  listSamplesSql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getServerBootId } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface SamplesPayloadCacheEntry {
  dbUrl: string;
  version: number;
  dayKey: string;
  expiresAt: number;
  etag: string;
  jsonBody: string;
}

const SAMPLES_PAYLOAD_CACHE_TTL_MS = 60 * 1000;
const SAMPLES_PAYLOAD_CACHE_MAX = 32;

const globalForSamplesCache = globalThis as unknown as {
  __labryoSamplesPayloadCache?: Map<string, SamplesPayloadCacheEntry>;
};

function getSamplesPayloadCache(): Map<string, SamplesPayloadCacheEntry> {
  if (!globalForSamplesCache.__labryoSamplesPayloadCache) {
    globalForSamplesCache.__labryoSamplesPayloadCache = new Map();
  }
  return globalForSamplesCache.__labryoSamplesPayloadCache;
}

function getLocalTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const patientId = searchParams.get('patientId') || undefined;
    const dateFilter = searchParams.get('dateFilter') || undefined;
    const customDate = searchParams.get('customDate') || undefined;
    const status = searchParams.get('status') || undefined;
    const activePendingOnly = searchParams.get('activePendingOnly') === 'true';
    const unpaidOnly = searchParams.get('unpaidOnly') === 'true' || searchParams.get('debtOnly') === 'true';
    const urgentOnly = searchParams.get('urgentOnly') === 'true' || searchParams.get('urgent') === 'true';
    const query = searchParams.get('query') || searchParams.get('search') || undefined;
    const doctorId = searchParams.get('doctorId') || undefined;
    const includeDeltaCheck = searchParams.get('includeDeltaCheck') !== 'false';
    const lite = searchParams.get('lite') === '1' || searchParams.get('lite') === 'true';
    const pageParam = searchParams.get('page');
    const limitParam = searchParams.get('limit');

    const hasPagination = pageParam !== null || limitParam !== null;
    const currentDbUrl = process.env.DATABASE_URL || '';
    const cacheVersion = getSampleRepoCacheVersion();
    const todayKey = getLocalTodayKey();
    const now = Date.now();
    const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';
    const cacheKey = `${hasPagination ? 'p' : 'a'}|${searchParams.toString()}`;
    const cache = getSamplesPayloadCache();

    if (isSqlitePrimaryEnabled()) {
      const hit = cache.get(cacheKey);
      if (
        hit &&
        hit.dbUrl === currentDbUrl &&
        hit.version === cacheVersion &&
        hit.dayKey === todayKey &&
        now < hit.expiresAt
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

    const result = await listSamplesSql({
      patientId,
      dateFilter,
      customDate,
      status,
      activePendingOnly,
      debtOnly: unpaidOnly,
      urgent: urgentOnly,
      search: query,
      doctorId,
      includeDeltaCheck,
      lite,
      page: hasPagination ? Number(pageParam || 1) : 1,
      limit: hasPagination ? Number(limitParam || 50) : 200,
    });

    const payload = hasPagination
      ? {
          samples: result.samples,
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: result.totalPages,
          stats: result.stats,
        }
      : result.samples;

    if (isSqlitePrimaryEnabled()) {
      const jsonBody = JSON.stringify(payload);
      const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
      const etag = `W/"samples-${getServerBootId()}-${cacheVersion}-${hash}"`;
      if (cache.size >= SAMPLES_PAYLOAD_CACHE_MAX) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
      }
      cache.set(cacheKey, {
        dbUrl: currentDbUrl,
        version: getSampleRepoCacheVersion(),
        dayKey: todayKey,
        expiresAt: Date.now() + SAMPLES_PAYLOAD_CACHE_TTL_MS,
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

    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json(
      { message: err?.message || 'فشل جلب العينات' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const newSample = await withAuditActor(request, () => createSampleSql(body));

    // Lazily materialize CLSI-ordered SampleTube records for immediate barcode printing & phlebotomy queue
    if (newSample?.id && isSqlitePrimaryEnabled()) {
      try {
        const ensured = await ensureSampleTubesSql(String(newSample.id), { syncNewTests: false });
        if (ensured?.tubes) {
          (newSample as any).tubes = ensured.tubes;
        }
      } catch (tubeErr) {
        console.warn('[API /samples POST] Tube initialization note:', tubeErr);
      }
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SAMPLE', 'CREATE', newSample.id, {
        sampleNumber: newSample.sampleNumber,
        status: newSample.status,
      });
    }

    return NextResponse.json(newSample, { status: 201 });
  } catch (err: any) {
    if (err?.code === 'DUPLICATE_ENTRY' || err?.code === 'DUPLICATE_SAMPLE') {
      return NextResponse.json(
        {
          duplicate: true,
          duplicateSampleNumber: err.duplicateSampleNumber ?? err.existingSampleNumber,
          message: err.message,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { message: err.message || 'فشل إضافة العينة' },
      { status: 500 }
    );
  }
}
