import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { isStrictLoopbackAccessRequest } from '@/lib/backupSecurity';
import { APP_RUNTIME_VERSION } from '@/lib/appVersion';
import { getServerBootId } from '@/lib/networkDeviceManager';
import {
  APP_LAST_BOOTED_VERSION_KV_KEY,
  APP_LAST_UPGRADE_REPORT_KV_KEY,
  CONFIG_LOCK_SNAPSHOT_KV_KEY,
} from '@/lib/configLockSnapshot';

export const dynamic = 'force-dynamic';

// STRICT ALLOWLIST — NEVER read arbitrary SystemKV keys (e.g. license:*, staff:pin:*, secrets)
const ALLOWED_DIAGNOSTIC_KV_KEYS = [
  APP_LAST_BOOTED_VERSION_KV_KEY,
  APP_LAST_UPGRADE_REPORT_KV_KEY,
  CONFIG_LOCK_SNAPSHOT_KV_KEY,
  'migration:v146',
  'migration:englishSectionsAndLocksV1',
  'catalog:rangesSyncVersion',
  'catalog:appendSyncVersion',
  'catalog:userCategoryEditedIds',
  'catalog:userRangeEditedIds',
  'catalog:userDeletedIds',
] as const;

function safeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeUpgradeReportForDiagnostics(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const safeFields = Array.isArray(obj.repairedFields)
    ? obj.repairedFields
        .filter((f): f is string => typeof f === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(f))
        .slice(0, 60)
    : [];
  return {
    previousVersion: typeof obj.previousVersion === 'string' ? obj.previousVersion.slice(0, 32) : null,
    currentVersion: typeof obj.currentVersion === 'string' ? obj.currentVersion.slice(0, 32) : null,
    checkedAt: typeof obj.checkedAt === 'string' ? obj.checkedAt.slice(0, 40) : null,
    status: typeof obj.status === 'string' ? obj.status.slice(0, 40) : null,
    repaired: Boolean(obj.repaired),
    repairedCount: Number.isFinite(Number(obj.repairedCount)) ? Number(obj.repairedCount) : 0,
    repairedFields: safeFields,
    staleSnapshotWarning: Boolean(obj.staleSnapshotWarning),
  };
}

function parseJsonSafe(raw: string | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function countJsonStringArray(raw: string | undefined): number {
  const parsed = parseJsonSafe(raw);
  return Array.isArray(parsed) ? parsed.length : 0;
}

function sanitizeConfigLockKvMetadata(raw: string | undefined) {
  if (!raw) {
    return {
      kvExists: false,
      kvEnvelopeVersion: null,
      kvChecksumValid: null,
      kvChecksumPrefix8: null,
      kvCapturedAt: null,
      kvAppVersion: null,
      lockedTestsCount: 0,
      catalogPriceMapCount: 0,
    };
  }
  const parsed = parseJsonSafe(raw) as Record<string, any> | null;
  if (!parsed || typeof parsed !== 'object') {
    return {
      kvExists: true,
      kvEnvelopeVersion: null,
      kvChecksumValid: false,
      kvChecksumPrefix8: null,
      kvCapturedAt: null,
      kvAppVersion: null,
      lockedTestsCount: 0,
      catalogPriceMapCount: 0,
    };
  }
  const declared = typeof parsed.checksum === 'string' ? parsed.checksum.trim().toLowerCase() : '';
  let checksumValid = false;
  if (parsed.payload && typeof parsed.payload === 'object' && /^[0-9a-f]{64}$/.test(declared)) {
    const computed = crypto.createHash('sha256').update(JSON.stringify(parsed.payload)).digest('hex');
    checksumValid = computed === declared;
  }
  return {
    kvExists: true,
    kvEnvelopeVersion: Number(parsed.version) || null,
    kvChecksumValid: checksumValid,
    kvChecksumPrefix8: declared ? declared.slice(0, 8) : null,
    kvCapturedAt: typeof parsed.capturedAt === 'string' ? parsed.capturedAt.slice(0, 40) : null,
    kvAppVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion.slice(0, 32) : null,
    lockedTestsCount: Array.isArray(parsed.payload?.lockedTests) ? parsed.payload.lockedTests.length : 0,
    catalogPriceMapCount:
      parsed.payload?.catalogPriceMap && typeof parsed.payload.catalogPriceMap === 'object'
        ? Object.keys(parsed.payload.catalogPriceMap).length
        : 0,
  };
}

export async function GET(request: Request) {
  const expectedSecret = String(process.env.LABRYO_DEVICE_SECRET || '').trim();
  const providedSecret = String(request.headers.get('x-labryo-bridge-secret') || '').trim();

  if (
    !isStrictLoopbackAccessRequest(request) ||
    !expectedSecret ||
    !safeSecretEquals(providedSecret, expectedSecret)
  ) {
    return NextResponse.json(
      { ok: false, error: 'Forbidden: loopback + internal bridge secret required' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const { initDbWAL, prisma } = await import('@/lib/prisma');
    await initDbWAL();

    const [uvRows, jmRows, kvRows, patientCount, sampleCount, activeTests, inactiveTests] =
      await Promise.all([
        prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA user_version;'),
        prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA journal_mode;'),
        prisma.systemKV.findMany({
          where: { key: { in: [...ALLOWED_DIAGNOSTIC_KV_KEYS] } },
          select: { key: true, valueJson: true },
        }),
        prisma.patient.count(),
        prisma.sample.count(),
        prisma.testCatalog.count({ where: { active: true } }),
        prisma.testCatalog.count({ where: { active: false } }),
      ]);

    const kvMap = new Map<string, string>();
    for (const row of kvRows) {
      kvMap.set(row.key, row.valueJson);
    }

    const userVersion = Number(Object.values((uvRows && uvRows[0]) || {})[0] || 0);
    const journalMode = String(Object.values((jmRows && jmRows[0]) || {})[0] || 'unknown').toLowerCase();

    const rawUpgradeReport = parseJsonSafe(kvMap.get(APP_LAST_UPGRADE_REPORT_KV_KEY));
    const rawV146 = parseJsonSafe(kvMap.get('migration:v146'));
    const rawEngSec = parseJsonSafe(kvMap.get('migration:englishSectionsAndLocksV1'));

    return NextResponse.json(
      {
        ok: true,
        zeroPhi: true,
        appRuntimeVersion: APP_RUNTIME_VERSION,
        serverBootId: getServerBootId(),
        nodeVersion: process.version,
        arch: process.arch,
        sqlite: {
          userVersion,
          journalMode,
        },
        counts: {
          patients: patientCount,
          samples: sampleCount,
          activeTests,
          inactiveTests,
        },
        migrations: {
          lastBootedVersion: (kvMap.get(APP_LAST_BOOTED_VERSION_KV_KEY) || '').slice(0, 32) || null,
          rangesSyncVersion: (kvMap.get('catalog:rangesSyncVersion') || '').slice(0, 64) || null,
          appendSyncVersion: (kvMap.get('catalog:appendSyncVersion') || '').slice(0, 64) || null,
          v146Applied: Boolean(kvMap.has('migration:v146')),
          v146Summary:
            rawV146 && typeof rawV146 === 'object'
              ? {
                  completedAt: typeof (rawV146 as any).completedAt === 'string' ? (rawV146 as any).completedAt.slice(0, 40) : null,
                  version:
                    typeof (rawV146 as any).version === 'string' || typeof (rawV146 as any).version === 'number'
                      ? String((rawV146 as any).version).slice(0, 32)
                      : null,
                }
              : null,
          englishSectionsApplied: Boolean(kvMap.has('migration:englishSectionsAndLocksV1')),
          englishSectionsSummary:
            rawEngSec && typeof rawEngSec === 'object'
              ? {
                  completedAt: typeof (rawEngSec as any).completedAt === 'string' ? (rawEngSec as any).completedAt.slice(0, 40) : null,
                  migratedCount: Number((rawEngSec as any).normalizedCategories ?? (rawEngSec as any).migratedCount) || 0,
                }
              : null,
        },
        catalogLockCounts: {
          userCategoryEditedCount: countJsonStringArray(kvMap.get('catalog:userCategoryEditedIds')),
          userRangeEditedCount: countJsonStringArray(kvMap.get('catalog:userRangeEditedIds')),
          userDeletedCount: countJsonStringArray(kvMap.get('catalog:userDeletedIds')),
        },
        configLockKv: sanitizeConfigLockKvMetadata(kvMap.get(CONFIG_LOCK_SNAPSHOT_KV_KEY)),
        lastUpgradeReport: sanitizeUpgradeReportForDiagnostics(rawUpgradeReport),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Diagnostics metadata unavailable' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
