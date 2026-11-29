import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  createDoctorSql,
  getDoctorsLiteSql,
  getDoctorsWithStatsSql,
  getFinancialCacheVersion,
  getSampleRepoCacheVersion,
  isSqlitePrimaryEnabled,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getServerBootId } from '../../../lib/networkDeviceManager';

export const dynamic = 'force-dynamic';

interface DoctorsCacheEntry {
  dbUrl: string;
  versionKey: string;
  expiresAt: number;
  etag: string;
  jsonBody: string;
}

const DOCTORS_CACHE_TTL_MS = 60 * 1000;
const globalForDoctorsCache = globalThis as unknown as {
  __labryoDoctorsPayloadCache?: Map<string, DoctorsCacheEntry>;
};

function getDoctorsCache(): Map<string, DoctorsCacheEntry> {
  if (!globalForDoctorsCache.__labryoDoctorsPayloadCache) {
    globalForDoctorsCache.__labryoDoctorsPayloadCache = new Map();
  }
  return globalForDoctorsCache.__labryoDoctorsPayloadCache;
}

export async function GET(request: Request) {
  const url = request?.url ? new URL(request.url) : null;
  const lite = url?.searchParams.get('lite');
  const isLite = lite === '1' || lite === 'true';
  const currentDbUrl = process.env.DATABASE_URL || '';
  const versionKey = isLite
    ? `f:${getFinancialCacheVersion()}`
    : `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`;
  const cacheKey = isLite ? 'lite' : 'stats';
  const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';
  const cache = getDoctorsCache();

  if (isSqlitePrimaryEnabled()) {
    const hit = cache.get(cacheKey);
    if (hit && hit.dbUrl === currentDbUrl && hit.versionKey === versionKey && Date.now() < hit.expiresAt) {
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

  const payload = isLite ? await getDoctorsLiteSql() : await getDoctorsWithStatsSql();
  if (isSqlitePrimaryEnabled()) {
    const jsonBody = JSON.stringify(payload);
    const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
    const etag = `W/"doctors-${getServerBootId()}-${cacheKey}-${hash}"`;
    const latestVersionKey = isLite
      ? `f:${getFinancialCacheVersion()}`
      : `s:${getSampleRepoCacheVersion()}|f:${getFinancialCacheVersion()}`;
    cache.set(cacheKey, {
      dbUrl: currentDbUrl,
      versionKey: latestVersionKey,
      expiresAt: Date.now() + DOCTORS_CACHE_TTL_MS,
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
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body.name || !body.name.trim()) {
      return NextResponse.json({ message: 'اسم الطبيب مطلوب' }, { status: 400 });
    }

    const rawCommission =
      body.commissionPercent !== undefined
        ? Number(body.commissionPercent)
        : body.commissionRate !== undefined
          ? Number(body.commissionRate)
          : 10;

    const newDoctor = await withAuditActor(request, () =>
      createDoctorSql({
        name: body.name.trim(),
        phone: body.phone || '',
        specialty: body.specialty || 'General',
        commissionPercent: Number.isFinite(rawCommission) ? rawCommission : 10,
        clinic: body.clinic ?? body.clinicAddress ?? '',
        clinicAddress: body.clinicAddress ?? body.clinic ?? '',
        notes: body.notes || '',
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      })
    );
    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('SETTING', 'CREATE', newDoctor.id);
    }

    return NextResponse.json(newDoctor, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ message: err.message || 'فشل إضافة الطبيب' }, { status: 500 });
  }
}