import crypto from 'crypto';
import { NextResponse } from 'next/server';
import {
  createSpecialtySql,
  createTestGroupSql,
  deleteSpecialtySql,
  deleteTestGroupSql,
  getCatalogRepoCacheVersion,
  isSqlitePrimaryEnabled,
  listCatalogTestsSql,
  listSpecialtiesSql,
  listTestGroupsSql,
  updateSpecialtySql,
  updateTestGroupSql,
  updateTestSpecialtySql,
} from '../../../lib/repos';
import { withAuditActor } from '../../../lib/auditContext';
import { broadcastEvent, getServerBootId } from '../../../lib/networkDeviceManager';
import { enforceApiRbac } from '../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../lib/safeApiError';

export const dynamic = 'force-dynamic';

const SPECIALTIES_PAYLOAD_CACHE_TTL_MS = 60 * 1000;

interface SpecialtiesPayloadCacheEntry {
  dbUrl: string;
  catalogVersion: number;
  expiresAt: number;
  etag: string;
  jsonBody: string;
}

const globalForSpecialties = globalThis as unknown as {
  __labryoSpecialtiesPayloadCache?: SpecialtiesPayloadCacheEntry | null;
};

export async function GET(request: Request) {
  try {
    const rbacGuard = await enforceApiRbac(request, { routePath: '/api/specialties', method: 'GET' });
    if (!rbacGuard.ok) return rbacGuard.response;
    const currentDbUrl = process.env.DATABASE_URL || '';
  const catalogVersion = getCatalogRepoCacheVersion();
  const now = Date.now();
  const ifNoneMatch = request?.headers?.get('if-none-match')?.trim() || '';

  if (isSqlitePrimaryEnabled()) {
    const cached = globalForSpecialties.__labryoSpecialtiesPayloadCache;
    if (
      cached &&
      cached.dbUrl === currentDbUrl &&
      cached.catalogVersion === catalogVersion &&
      now < cached.expiresAt
    ) {
      if (ifNoneMatch && ifNoneMatch === cached.etag) {
        return new NextResponse(null, {
          status: 304,
          headers: {
            ETag: cached.etag,
            'Cache-Control': 'private, max-age=0, must-revalidate',
          },
        });
      }
      return new NextResponse(cached.jsonBody, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ETag: cached.etag,
          'Cache-Control': 'private, max-age=0, must-revalidate',
        },
      });
    }
  }

  const [specialties, groups, tests] = await Promise.all([
    listSpecialtiesSql(),
    listTestGroupsSql(),
    listCatalogTestsSql(),
  ]);

  const result = (specialties || [])
    .map(spec => {
      const specGroups = (groups || [])
        .filter(g => g.specialtyId === spec.id)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
        .map(grp => {
          const grpTests = (tests || [])
            .filter(t => t.specialtyId === spec.id && t.groupId === grp.id)
            .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
          return {
            ...grp,
            tests: grpTests,
            testCount: grpTests.length,
          };
        });

      const directTests = (tests || [])
        .filter(t => t.specialtyId === spec.id && !t.groupId)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

      return {
        ...spec,
        groups: specGroups,
        directTests,
        totalTestCount: (tests || []).filter(t => t.specialtyId === spec.id).length,
      };
    })
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

  const unassignedTests = (tests || [])
    .filter(t => !t.specialtyId)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const payload = {
    specialties: result,
    groups,
    unassignedTests,
  };

  if (isSqlitePrimaryEnabled()) {
    const jsonBody = JSON.stringify(payload);
    const hash = crypto.createHash('sha1').update(jsonBody).digest('hex').slice(0, 16);
    const etag = `W/"specialties-${getServerBootId()}-${catalogVersion}-${hash}"`;
    globalForSpecialties.__labryoSpecialtiesPayloadCache = {
      dbUrl: currentDbUrl,
      catalogVersion: getCatalogRepoCacheVersion(),
      expiresAt: Date.now() + SPECIALTIES_PAYLOAD_CACHE_TTL_MS,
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
    return safeApiErrorResponse(err, 'تعذر تحميل التخصصات والمجموعات', { logTag: 'SpecialtiesGET' });
  }
}

export async function POST(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/specialties', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const type = body.type || 'specialty';

    if (type === 'group') {
      if (!body.specialtyId) {
        return NextResponse.json({ message: 'معرف الاختصاص مطلوب' }, { status: 400 });
      }
      if (!body.nameEn?.trim()) {
        return NextResponse.json({ message: 'اسم المجموعة بالإنجليزية مطلوب' }, { status: 400 });
      }
      const grp = await withAuditActor(request, () =>
        createTestGroupSql({
          specialtyId: body.specialtyId,
          nameEn: body.nameEn.trim(),
          nameAr: body.nameAr?.trim() || undefined,
          sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : undefined,
          isActive: body.isActive !== false,
        })
      );
      if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'CREATE', grp.id);
      return NextResponse.json(grp, { status: 201 });
    }

    // Default: add specialty
    if (!body.nameEn?.trim()) {
      return NextResponse.json({ message: 'اسم الاختصاص بالإنجليزية مطلوب' }, { status: 400 });
    }
    const spec = await withAuditActor(request, () =>
      createSpecialtySql({
        nameEn: body.nameEn.trim(),
        nameAr: body.nameAr?.trim() || undefined,
        sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : undefined,
        isActive: body.isActive !== false,
      })
    );
    if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'CREATE', spec.id);
    return NextResponse.json(spec, { status: 201 });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشلت العملية', { logTag: 'specialties' });
  }
}

export async function PUT(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/specialties', method: 'PUT' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const body = await request.json();
    const type = body.type || 'specialty';

    if (type === 'assign-test') {
      if (!body.testId) {
        return NextResponse.json({ message: 'معرف الفحص مطلوب' }, { status: 400 });
      }
      const updated = await withAuditActor(request, () =>
        updateTestSpecialtySql(
          body.testId,
          body.specialtyId || null,
          body.groupId || null,
          body.sortOrder !== undefined ? Number(body.sortOrder) : null
        )
      );
      if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'UPDATE', body.testId);
      return NextResponse.json(updated);
    }

    if (type === 'group') {
      if (!body.id) {
        return NextResponse.json({ message: 'معرف المجموعة مطلوب' }, { status: 400 });
      }
      const updated = await withAuditActor(request, () =>
        updateTestGroupSql(body.id, {
          nameEn: body.nameEn,
          nameAr: body.nameAr,
          sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        })
      );
      if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'UPDATE', body.id);
      return NextResponse.json(updated);
    }

    // Default: update specialty
    if (!body.id) {
      return NextResponse.json({ message: 'معرف الاختصاص مطلوب' }, { status: 400 });
    }
    const updated = await withAuditActor(request, () =>
      updateSpecialtySql(body.id, {
        nameEn: body.nameEn,
        nameAr: body.nameAr,
        sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : undefined,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
      })
    );
    if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'UPDATE', body.id);
    return NextResponse.json(updated);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشلت العملية', { logTag: 'specialties' });
  }
}

export async function DELETE(request: Request) {
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/specialties', method: 'DELETE' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const type = searchParams.get('type') || 'specialty';

    if (!id) {
      return NextResponse.json({ message: 'المعرف مطلوب' }, { status: 400 });
    }

    if (type === 'group') {
      const res = await withAuditActor(request, () => deleteTestGroupSql(id));
      if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'DELETE', id);
      return NextResponse.json(res);
    }

    const res = await withAuditActor(request, () => deleteSpecialtySql(id));
    if (isSqlitePrimaryEnabled()) broadcastEvent('SETTING', 'DELETE', id);
    return NextResponse.json(res);
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشلت العملية', { logTag: 'specialties' });
  }
}
