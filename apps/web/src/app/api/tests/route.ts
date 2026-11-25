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
import { withAuditActor } from '../../../lib/auditContext';
import { withSqliteRetry } from '../../../lib/sqliteLock';
import { broadcastEvent } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

const TEST_FREQ_CACHE_TTL_MS = 5 * 60 * 1000;
const TESTS_PAYLOAD_CACHE_TTL_MS = 60 * 1000;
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
}

const globalForTestFreq = globalThis as unknown as {
  __labryoTestFrequencyCache?: FrequencyCacheEntry | null;
  __labryoTestsPayloadCache?: TestsPayloadCacheEntry | null;
};

export async function GET(request: Request) {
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
            },
          });
        }
        return new NextResponse(payloadCache.jsonBody, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ETag: payloadCache.etag,
            'Cache-Control': 'private, max-age=0, must-revalidate',
          },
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

    const payload = {
      tests: activeTests,
      panels: panels || [],
      frequencies,
    };

    if (isSqlitePrimaryEnabled()) {
      const jsonBody = JSON.stringify(payload);
      const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
      const etag = `W/"tests-${catalogVersion}-${hash}"`;
      globalForTestFreq.__labryoTestsPayloadCache = {
        dbUrl: currentDbUrl,
        catalogVersion: getCatalogRepoCacheVersion(),
        expiresAt: Date.now() + TESTS_PAYLOAD_CACHE_TTL_MS,
        etag,
        jsonBody,
      };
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
    return NextResponse.json({ message: err?.message || 'فشل جلب قائمة الفحوصات' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const data = await req.json();
    if (!data.name || data.price === undefined) {
      return NextResponse.json({ message: 'اسم الفحص والسعر مطلوبان' }, { status: 400 });
    }

    if (!data.force) {
      const allTests = await listCatalogTestsSql();
      const normInputName = String(data.name)
        .toLowerCase()
        .replace(/[^a-z0-9\u0600-\u06FF]/g, '')
        .trim();
      const existing = (allTests || []).find((t: any) => {
        if (t.active === false) return false;
        const normExisting = String(t.name)
          .toLowerCase()
          .replace(/[^a-z0-9\u0600-\u06FF]/g, '')
          .trim();
        if (normExisting && normExisting === normInputName) return true;
        if (
          data.code &&
          t.code &&
          String(t.code).trim().toUpperCase() === String(data.code).trim().toUpperCase()
        ) {
          return true;
        }
        return false;
      });

      if (existing) {
        return NextResponse.json(
          {
            isDuplicate: true,
            message: `تنبيه: يوجد فحص مسجل مسبقاً بنفس الاسم أو الرمز: "${existing.name}" (${existing.code || 'بدون رمز'}). لتأكيد الإضافة رغم التكرار، أرسل force: true.`,
            existingTest: existing,
          },
          { status: 409 }
        );
      }
    }

    const newTest = await withAuditActor(req, () => createTestSql(data));
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', newTest.id);
    }
    return NextResponse.json(newTest, { status: 201 });
  } catch (err: any) {
    console.error('Error creating test:', err);
    return NextResponse.json({ message: err?.message || 'خطأ أثناء إضافة الفحص' }, { status: 500 });
  }
}