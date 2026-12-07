import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  createTestSql,
  ensureDbReady,
  getCatalogRepoCacheVersion,
  isSqlitePrimaryEnabled,
  listCatalogTestsSql,
  listPanelsSql,
  listSamplesSql,
} from '../../../lib/repos';
import { normalizeTestNameKey } from '../../../lib/repos/normalization';
import { withAuditActor } from '../../../lib/auditContext';
import { withSqliteRetry } from '../../../lib/sqliteLock';
import { broadcastEvent, getServerBootId } from '../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';
import { buildCachedJsonResponse, compressJsonPayloadIfLarge } from '../../../lib/httpCompression';

export const dynamic = 'force-dynamic';

const TEST_FREQ_CACHE_TTL_MS = 10 * 60 * 1000;
const TESTS_PAYLOAD_CACHE_TTL_MS = 30 * 60 * 1000;
const RECENT_SAMPLE_WINDOW_FOR_FREQUENCIES = 1000;

interface FrequencyCacheEntry {
  dbUrl: string;
  expiresAt: number;
  frequencies: Record<string, number>;
}

interface TestsPayloadCacheEntry {
  dbUrl: string;
  catalogVersion: number;
  expiresAt: number;
  etag: string;
  jsonBody: string;
  gzipBody: Buffer | null;
}

const globalForTestFreq = globalThis as unknown as {
  __labryoTestFrequencyCache?: FrequencyCacheEntry | null;
  __labryoTestsPayloadCache?: TestsPayloadCacheEntry | null;
};

export async function GET(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/tests', method: 'GET' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const currentDbUrl = process.env.DATABASE_URL || '';
    const catalogVersion = getCatalogRepoCacheVersion();
    const now = Date.now();
    const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';

    if (isSqlitePrimaryEnabled()) {
      const payloadCache = globalForTestFreq.__labryoTestsPayloadCache;
      if (
        payloadCache &&
        payloadCache.dbUrl === currentDbUrl &&
        payloadCache.catalogVersion === catalogVersion &&
        now < payloadCache.expiresAt
      ) {
        if (ifNoneMatch && ifNoneMatch === payloadCache.etag) {
          return new NextResponse(null, {
            status: 304,
            headers: {
              ETag: payloadCache.etag,
              'Cache-Control': 'private, max-age=0, must-revalidate',
              Vary: 'Accept-Encoding',
            },
          });
        }
        return buildCachedJsonResponse(request, {
          jsonBody: payloadCache.jsonBody,
          gzipBody: payloadCache.gzipBody,
          etag: payloadCache.etag,
        });
      }
    }

    const [allTests, panels] = await Promise.all([listCatalogTestsSql(), listPanelsSql()]);
    const activeTests = (allTests || []).filter((t: any) => t.active !== false);

    // Compute test frequencies from a bounded recent-sample window + in-memory TTL cache
    // so 100k+ patient databases never scan 900k+ SampleTest rows on startup/focus.
    let frequencies: Record<string, number> = {};
    if (isSqlitePrimaryEnabled()) {
      const cached = globalForTestFreq.__labryoTestFrequencyCache;
      if (cached && cached.dbUrl === currentDbUrl && Date.now() < cached.expiresAt) {
        frequencies = cached.frequencies;
      } else {
        const client = await ensureDbReady();
        const rows = await withSqliteRetry(
          () =>
            client.$queryRawUnsafe<Array<{ testId: string; cnt: number | bigint }>>(
              `SELECT st."testId" AS testId, COUNT(*) AS cnt
               FROM (
                 SELECT "id"
                 FROM "Sample"
                 WHERE "isDeleted" = 0
                 ORDER BY "createdAt" DESC, "id" DESC
                 LIMIT ?
               ) recent
               JOIN "SampleTest" st ON st."sampleId" = recent."id"
               GROUP BY st."testId";`,
              RECENT_SAMPLE_WINDOW_FOR_FREQUENCIES
            ),
          'tests-frequencies'
        );

        const codeByTestId = new Map<string, string>();
        for (const t of activeTests) {
          if (t?.id && t?.code) {
            codeByTestId.set(String(t.id), String(t.code).toUpperCase().trim());
          }
        }

        for (const r of rows || []) {
          const count = Number(r.cnt || 0);
          const tid = r.testId ? String(r.testId) : '';
          if (tid) {
            frequencies[tid] = (frequencies[tid] || 0) + count;
            const cUpper = codeByTestId.get(tid);
            if (cUpper) {
              frequencies[cUpper] = (frequencies[cUpper] || 0) + count;
            }
          }
        }

        globalForTestFreq.__labryoTestFrequencyCache = {
          dbUrl: currentDbUrl,
          expiresAt: Date.now() + TEST_FREQ_CACHE_TTL_MS,
          frequencies,
        };
      }
    } else {
      const res = await listSamplesSql({ limit: 200, includeDeltaCheck: false });
      for (const sample of res.samples || []) {
        const items = sample.tests || (sample as any).results || [];
        for (const item of items) {
          const tid = item.testId || item.test?.id || item.id;
          if (tid) frequencies[String(tid)] = (frequencies[String(tid)] || 0) + 1;
          const code = item.code || item.test?.code;
          if (code) {
            const cUpper = String(code).toUpperCase().trim();
            frequencies[cUpper] = (frequencies[cUpper] || 0) + 1;
          }
        }
      }
    }

    const latestCatalogVersion = getCatalogRepoCacheVersion();
    const payload = {
      tests: activeTests,
      panels: panels || [],
      frequencies,
      catalogVersion: latestCatalogVersion,
    };

    if (isSqlitePrimaryEnabled()) {
      const jsonBody = JSON.stringify(payload);
      const gzipBody = compressJsonPayloadIfLarge(jsonBody);
      const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
      const bootId = getServerBootId();
      const etag = `W/"tests-${bootId}-${latestCatalogVersion}-${hash}"`;
      globalForTestFreq.__labryoTestsPayloadCache = {
        dbUrl: currentDbUrl,
        catalogVersion: latestCatalogVersion,
        expiresAt: Date.now() + TESTS_PAYLOAD_CACHE_TTL_MS,
        etag,
        jsonBody,
        gzipBody,
      };
      if (ifNoneMatch && ifNoneMatch === etag) {
        return new NextResponse(null, {
          status: 304,
          headers: {
            ETag: etag,
            'Cache-Control': 'private, max-age=0, must-revalidate',
            Vary: 'Accept-Encoding',
          },
        });
      }
      return buildCachedJsonResponse(request, {
        jsonBody,
        gzipBody,
        etag,
      });
    }

    return NextResponse.json(payload);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل جلب قائمة الفحوصات', { logTag: 'tests' });
  }
}

export async function POST(req: Request) {
  const rbacGuard = await enforceApiRbac(req, { routePath: '/api/tests', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const data = await req.json();
    if (!data.name || data.price === undefined) {
      return NextResponse.json({ message: 'اسم الفحص والسعر مطلوبان' }, { status: 400 });
    }

    if (!data.force) {
      const allTests = await listCatalogTestsSql();
      const activeTests = (allTests || []).filter((t: any) => t.active !== false);
      const normInputName = normalizeTestNameKey(data.name);
      const inputCodeTrimmed = data.code != null ? String(data.code).trim() : '';
      const inputCodeUpper = inputCodeTrimmed ? inputCodeTrimmed.toUpperCase() : '';

      const nameMatch = normInputName
        ? activeTests.find((t: any) => {
            const normExisting = normalizeTestNameKey(t.name);
            return Boolean(normExisting && normExisting === normInputName);
          })
        : undefined;

      const codeMatch = inputCodeUpper
        ? activeTests.find(
            (t: any) => t.code && String(t.code).trim().toUpperCase() === inputCodeUpper
          )
        : undefined;

      if (nameMatch || codeMatch) {
        const conflictType: 'both' | 'name' | 'code' =
          nameMatch && codeMatch ? 'both' : nameMatch ? 'name' : 'code';
        const existingTest = nameMatch || codeMatch;

        let message: string;
        if (conflictType === 'both') {
          message =
            nameMatch.id === codeMatch.id
              ? `التحليل "${nameMatch.name}" والكود "${inputCodeUpper}" موجودان مسبقاً في الكتالوج — يرجى تعديل الاسم والكود المختصر أو تحديث التحليل الموجود.`
              : `اسم التحليل "${nameMatch.name}" موجود مسبقاً، كما أن الكود "${inputCodeUpper}" مستخدم للتحليل "${codeMatch.name}" — يرجى تعديل الاسم والكود المختصر.`;
        } else if (conflictType === 'code') {
          message = `الكود "${inputCodeUpper}" مستخدم مسبقاً للتحليل "${codeMatch.name}" — يرجى تغيير الكود المختصر.`;
        } else {
          message = `اسم التحليل "${nameMatch.name}" موجود مسبقاً${nameMatch.code ? ` (الكود: ${nameMatch.code})` : ''} — يرجى اختيار اسم مختلف أو تعديل التحليل الموجود.`;
        }

        return NextResponse.json(
          {
            isDuplicate: true,
            conflictType,
            message,
            existingTest,
          },
          { status: 409 }
        );
      }
    }

    const newTest = await withAuditActor(req, () => createTestSql(data));
    globalForTestFreq.__labryoTestsPayloadCache = null;
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', newTest.id);
    }
    return NextResponse.json(newTest, { status: 201 });
  } catch (err: any) {
    console.error('Error creating test:', err);
    return safeApiErrorResponse(err, 'خطأ أثناء إضافة الفحص', { logTag: 'tests' });
  }
}
