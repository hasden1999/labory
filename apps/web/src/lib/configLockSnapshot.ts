import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { writeFileAtomicDurable } from './atomicFile';
import { SQLITE_TX_OPTIONS } from './sqliteLock';

export const CONFIG_LOCK_SNAPSHOT_KV_KEY = 'config:lockSnapshot';
export const APP_LAST_BOOTED_VERSION_KV_KEY = 'app:lastBootedVersion';
export const APP_LAST_UPGRADE_REPORT_KV_KEY = 'app:lastUpgradeReport';
export const CONFIG_LOCK_SNAPSHOT_FILENAME = 'config_lock_snapshot.json';
export const UPGRADE_REPORT_FILENAME = 'upgrade_report.json';

const CATALOG_CATEGORY_LOCKS_KV_KEY = 'catalog:userCategoryEditedIds';
const CATALOG_RANGE_LOCKS_KV_KEY = 'catalog:userRangeEditedIds';
const CATALOG_DELETED_LOCKS_KV_KEY = 'catalog:userDeletedIds';

export interface ConfigLockReferenceRangeSnapshot {
  id: string;
  label: string;
  sex: string;
  ageMin: number | null;
  ageMax: number | null;
  ageUnit: string;
  low: number | null;
  high: number | null;
  text: string | null;
  unit: string | null;
  note: string | null;
  source: string | null;
  sourceUrl: string | null;
  isUserEdited: boolean;
  sortOrder: number;
}

export interface ConfigLockCatalogPriceEntry {
  price: number;
  costEstimate: number;
  active: boolean;
}

export interface ConfigLockCatalogTestSnapshot {
  id: string;
  code?: string | null;
  name?: string;
  arabicName?: string | null;
  category: string | null;
  price?: number;
  costEstimate?: number;
  unit?: string | null;
  active?: boolean;
  specialtyId?: string | null;
  groupId?: string | null;
  sortOrder?: number | null;
  refRangeLow: number | null;
  refRangeHigh: number | null;
  normalMaleLow: number | null;
  normalMaleHigh: number | null;
  normalFemaleLow: number | null;
  normalFemaleHigh: number | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  refRangeText: string | null;
  referenceRanges?: ConfigLockReferenceRangeSnapshot[];
}

export interface ConfigLockSettingsSnapshot {
  labName: string;
  labSubtitle: string | null;
  doctorName: string | null;
  doctorTitle: string | null;
  labLicense: string | null;
  whatsappNumber: string | null;
  currency: string;
  logoPath: string | null;
  logoUrl: string | null;
  enableWatermark: boolean;
  address: string | null;
  phone: string | null;
  reportHeader: string | null;
  reportFooter: string | null;
  reportTemplate: string | null;
  cbcLayoutTemplate: string | null;
  showPanicFlags?: boolean;
  showClinicalComments?: boolean;
  showReferenceRanges?: boolean;
  fontFamily: string | null;
  fontSize: string | null;
  installedVersion?: string | null;
  printRangeScope: string | null;
  groupingStyle: string | null;
  logoWidthMm: number | null;
  logoAlign: string | null;
  logoOffsetXMm: number | null;
  logoOffsetYMm: number | null;
  extended: Record<string, any>;
}

export interface ConfigLockSnapshotPayload {
  settings: ConfigLockSettingsSnapshot | null;
  catalogLocks: {
    userCategoryEditedIds: string[];
    userRangeEditedIds: string[];
    userDeletedIds: string[];
  };
  catalogPriceMap?: Record<string, ConfigLockCatalogPriceEntry>;
  lockedTests: ConfigLockCatalogTestSnapshot[];
}

export interface ConfigLockSnapshotEnvelope {
  version: 1 | 2;
  capturedAt: string;
  appVersion: string;
  checksum: string;
  payload: ConfigLockSnapshotPayload;
}

export interface UpgradeReportSummary {
  previousVersion: string | null;
  currentVersion: string;
  checkedAt: string;
  status: 'OK' | 'REPAIRED' | 'STALE_SNAPSHOT_WARNING';
  repaired: boolean;
  repairedCount: number;
  repairedFields: string[];
  staleSnapshotWarning: boolean;
}

export interface VerifyConfigLockResult {
  checked: boolean;
  repaired: boolean;
  repairedFields: string[];
  currentVersion: string;
  previousVersion: string | null;
  staleSnapshotWarning: boolean;
}

function isRuntimeDisabled(): boolean {
  return (
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.arch === 'ia32' ||
    process.env.LAB_LAN_CLIENT_MODE === '1'
  );
}

let cachedPkgVersion: string | null = null;

export function getCurrentLabryoAppVersion(): string {
  const fromEnv = String(process.env.LABRYO_APP_VERSION || '').trim();
  if (fromEnv) return fromEnv;
  if (cachedPkgVersion) return cachedPkgVersion;
  const fromNpm = String(process.env.npm_package_version || '').trim();
  if (fromNpm) {
    cachedPkgVersion = fromNpm;
    return cachedPkgVersion;
  }
  try {
    const candidates = [
      path.resolve(process.cwd(), 'package.json'),
      path.resolve(process.cwd(), 'apps', 'web', 'package.json'),
    ];
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (parsed && typeof parsed.version === 'string' && parsed.version.trim()) {
        const ver = parsed.version.trim();
        cachedPkgVersion = ver;
        return ver;
      }
    }
  } catch {
    // Fall back safely
  }
  cachedPkgVersion = '2.5.3';
  return cachedPkgVersion;
}

export function resolveConfigLockDataDir(explicitDir?: string): string {
  if (explicitDir) return path.resolve(explicitDir);
  if (process.env.LABRYO_DATA_DIR) {
    return path.resolve(process.env.LABRYO_DATA_DIR);
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'labryo_data');
  }
  const base = process.cwd().includes('apps')
    ? process.cwd()
    : path.join(process.cwd(), 'apps', 'web');
  return path.resolve(base, 'data');
}

function computePayloadChecksum(payload: ConfigLockSnapshotPayload): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function isPlainRecord(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function toNullableNum(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function deepValueEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepValueEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    if (aKeys.length !== bKeys.length) return false;
    for (let i = 0; i < aKeys.length; i += 1) {
      if (aKeys[i] !== bKeys[i]) return false;
      if (!deepValueEqual(a[aKeys[i]], b[bKeys[i]])) return false;
    }
    return true;
  }
  return false;
}

function parseJsonObjectSafe(raw: unknown): Record<string, any> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseStringArraySafe(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((x) => String(x || '').trim()).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((x) => String(x || '').trim()).filter(Boolean)));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeRefRangeEntry(rr: any, idx: number): ConfigLockReferenceRangeSnapshot {
  return {
    id: String(rr.id || ''),
    label: String(rr.label || 'Default'),
    sex: String(rr.sex || 'any'),
    ageMin: toNullableNum(rr.ageMin),
    ageMax: toNullableNum(rr.ageMax),
    ageUnit: String(rr.ageUnit || 'years'),
    low: toNullableNum(rr.low),
    high: toNullableNum(rr.high),
    text: rr.text != null ? String(rr.text) : null,
    unit: rr.unit != null ? String(rr.unit) : null,
    note: rr.note != null ? String(rr.note) : null,
    source: rr.source != null ? String(rr.source) : null,
    sourceUrl: rr.sourceUrl != null ? String(rr.sourceUrl) : null,
    isUserEdited: Boolean(rr.isUserEdited),
    sortOrder: Number(rr.sortOrder ?? idx),
  };
}

function comparableRefRanges(list: any[]): any[] {
  return [...(list || [])]
    .sort((a, b) => Number(a?.sortOrder ?? 0) - Number(b?.sortOrder ?? 0) || String(a?.id || '').localeCompare(String(b?.id || '')))
    .map((rr, idx) => normalizeRefRangeEntry(rr, idx));
}

async function readKvRaw(client: any, key: string): Promise<string | null> {
  try {
    if (typeof client?.$queryRawUnsafe === 'function') {
      const rows: any[] = await client.$queryRawUnsafe(
        'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
        key
      );
      if (Array.isArray(rows) && rows.length > 0 && rows[0]?.valueJson != null) {
        return String(rows[0].valueJson);
      }
      return null;
    }
    if (client?.systemKV?.findUnique) {
      const row = await client.systemKV.findUnique({ where: { key } });
      return row?.valueJson != null ? String(row.valueJson) : null;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeKvRaw(client: any, key: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value);
  const nowMs = Date.now();
  if (typeof client?.$executeRawUnsafe === 'function') {
    await client.$executeRawUnsafe(
      `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
       ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
      key,
      serialized,
      nowMs
    );
    return;
  }
  if (client?.systemKV?.upsert) {
    await client.systemKV.upsert({
      where: { key },
      update: { valueJson: serialized },
      create: { key, valueJson: serialized },
    });
  }
}

function verifyEnvelope(raw: unknown): ConfigLockSnapshotEnvelope | null {
  if (!isPlainRecord(raw)) return null;
  if (
    (raw.version !== 1 && raw.version !== 2) ||
    typeof raw.checksum !== 'string' ||
    !isPlainRecord(raw.payload)
  ) {
    return null;
  }
  const payload = raw.payload as ConfigLockSnapshotPayload;
  const expected = computePayloadChecksum(payload);
  if (expected !== raw.checksum) {
    return null;
  }
  return {
    version: raw.version as 1 | 2,
    capturedAt: typeof raw.capturedAt === 'string' ? raw.capturedAt : '',
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
    checksum: raw.checksum,
    payload,
  };
}

function readSnapshotFile(dataDir: string): ConfigLockSnapshotEnvelope | null {
  try {
    const filePath = path.join(dataDir, CONFIG_LOCK_SNAPSHOT_FILENAME);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return null;
    return verifyEnvelope(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeJsonFileAtomic(targetPath: string, data: unknown): void {
  writeFileAtomicDurable(targetPath, JSON.stringify(data, null, 2), 'utf8');
}

function writeSnapshotFileAtomic(dataDir: string, envelope: ConfigLockSnapshotEnvelope): void {
  writeJsonFileAtomic(path.join(dataDir, CONFIG_LOCK_SNAPSHOT_FILENAME), envelope);
}

async function resolveClient(client?: any): Promise<any | null> {
  if (client) return client;
  try {
    const prismaMod = await import('./prisma');
    return prismaMod.prisma ?? null;
  } catch {
    return null;
  }
}

function hasNonEmptyString(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

function hasNonEmptyRecord(val: unknown): boolean {
  return isPlainRecord(val) && Object.keys(val).length > 0;
}

/**
 * Captures a SHA-256 checksummed ConfigLock v2 snapshot of ALL 29 Settings columns,
 * full `extendedJson` (including templates, fonts, colors, logo geometry, favoriteTestIds,
 * cbcConfig, cbcRangeMode, cbcDemographicMatrix, printerPrefs, supervisors, watermark/letterhead),
 * full `catalogPriceMap` (all tests, no 500-row cap), catalog customization lock ledgers,
 * and all `lockedTests` (including their `ReferenceRange[]`) into both:
 * 1) `SystemKV['config:lockSnapshot']`
 * 2) `<DATA_DIR>/config_lock_snapshot.json` (atomic temp+rename write)
 *
 * Strictly best-effort: never throws to disrupt runtime API requests or startup.
 */
export async function captureConfigLockSnapshot(
  clientOverride?: any,
  dataDirOverride?: string
): Promise<boolean> {
  if (isRuntimeDisabled()) return false;
  try {
    const client = await resolveClient(clientOverride);
    if (!client) return false;

    let settingsRow: any = null;
    try {
      if (client.settings?.findUnique) {
        settingsRow = await client.settings.findUnique({ where: { id: 'singleton' } });
      }
    } catch {
      settingsRow = null;
    }

    const [catRaw, rangeRaw, delRaw] = await Promise.all([
      readKvRaw(client, CATALOG_CATEGORY_LOCKS_KV_KEY),
      readKvRaw(client, CATALOG_RANGE_LOCKS_KV_KEY),
      readKvRaw(client, CATALOG_DELETED_LOCKS_KV_KEY),
    ]);

    const userCategoryEditedIds = parseStringArraySafe(catRaw);
    const userRangeEditedIds = parseStringArraySafe(rangeRaw);
    const userDeletedIds = parseStringArraySafe(delRaw);

    const lockedIdsSet = new Set<string>([...userCategoryEditedIds, ...userRangeEditedIds]);
    const catalogPriceMap: Record<string, ConfigLockCatalogPriceEntry> = {};
    let lockedTests: ConfigLockCatalogTestSnapshot[] = [];

    if (client.testCatalog?.findMany) {
      try {
        const allCatalogRows: any[] = await client.testCatalog.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            arabicName: true,
            category: true,
            price: true,
            costEstimate: true,
            unit: true,
            active: true,
            specialtyId: true,
            groupId: true,
            sortOrder: true,
            refRangeLow: true,
            refRangeHigh: true,
            normalMaleLow: true,
            normalMaleHigh: true,
            normalFemaleLow: true,
            normalFemaleHigh: true,
            criticalLow: true,
            criticalHigh: true,
            refRangeText: true,
          },
          orderBy: { id: 'asc' },
        });

        const rangesByTestId = new Map<string, ConfigLockReferenceRangeSnapshot[]>();
        if (lockedIdsSet.size > 0 && client.referenceRange?.findMany) {
          try {
            const allRanges: any[] = await client.referenceRange.findMany({
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            });
            for (const rr of allRanges || []) {
              const tid = String(rr.testId || '');
              if (!lockedIdsSet.has(tid)) continue;
              const arr = rangesByTestId.get(tid) || [];
              arr.push(normalizeRefRangeEntry(rr, arr.length));
              rangesByTestId.set(tid, arr);
            }
          } catch {
            // Continue without referenceRanges if table unavailable on legacy mock DB
          }
        }

        for (const r of allCatalogRows || []) {
          const id = String(r.id);
          catalogPriceMap[id] = {
            price: Number(r.price ?? 0),
            costEstimate: Number(r.costEstimate ?? 0),
            active: r.active !== false,
          };

          if (lockedIdsSet.has(id)) {
            lockedTests.push({
              id,
              code: r.code != null ? String(r.code) : null,
              name: String(r.name || ''),
              arabicName: r.arabicName != null ? String(r.arabicName) : null,
              category: r.category != null ? String(r.category) : null,
              price: Number(r.price ?? 0),
              costEstimate: Number(r.costEstimate ?? 0),
              unit: r.unit != null ? String(r.unit) : null,
              active: r.active !== false,
              specialtyId: r.specialtyId != null ? String(r.specialtyId) : null,
              groupId: r.groupId != null ? String(r.groupId) : null,
              sortOrder: toNullableNum(r.sortOrder),
              refRangeLow: toNullableNum(r.refRangeLow),
              refRangeHigh: toNullableNum(r.refRangeHigh),
              normalMaleLow: toNullableNum(r.normalMaleLow),
              normalMaleHigh: toNullableNum(r.normalMaleHigh),
              normalFemaleLow: toNullableNum(r.normalFemaleLow),
              normalFemaleHigh: toNullableNum(r.normalFemaleHigh),
              criticalLow: toNullableNum(r.criticalLow),
              criticalHigh: toNullableNum(r.criticalHigh),
              refRangeText: r.refRangeText != null ? String(r.refRangeText) : null,
              referenceRanges: rangesByTestId.get(id) || [],
            });
          }
        }
      } catch {
        lockedTests = [];
      }
    }

    const extended = parseJsonObjectSafe(settingsRow?.extendedJson);
    const payload: ConfigLockSnapshotPayload = {
      settings: settingsRow
        ? {
            labName: String(settingsRow.labName || ''),
            labSubtitle: settingsRow.labSubtitle ?? null,
            doctorName: settingsRow.doctorName ?? null,
            doctorTitle: settingsRow.doctorTitle ?? null,
            labLicense: settingsRow.labLicense ?? null,
            whatsappNumber: settingsRow.whatsappNumber ?? null,
            currency: String(settingsRow.currency || 'د.ع'),
            logoPath: settingsRow.logoPath ?? null,
            logoUrl: settingsRow.logoUrl ?? null,
            enableWatermark: Boolean(settingsRow.enableWatermark),
            address: settingsRow.address ?? null,
            phone: settingsRow.phone ?? null,
            reportHeader: settingsRow.reportHeader ?? null,
            reportFooter: settingsRow.reportFooter ?? null,
            reportTemplate: settingsRow.reportTemplate ?? null,
            cbcLayoutTemplate: settingsRow.cbcLayoutTemplate ?? null,
            showPanicFlags: settingsRow.showPanicFlags !== false,
            showClinicalComments: settingsRow.showClinicalComments !== false,
            showReferenceRanges: settingsRow.showReferenceRanges !== false,
            fontFamily: settingsRow.fontFamily ?? null,
            fontSize: settingsRow.fontSize ?? null,
            installedVersion: settingsRow.installedVersion ?? null,
            printRangeScope: settingsRow.printRangeScope ?? null,
            groupingStyle: settingsRow.groupingStyle ?? null,
            logoWidthMm: toNullableNum(settingsRow.logoWidthMm),
            logoAlign: settingsRow.logoAlign ?? null,
            logoOffsetXMm: toNullableNum(settingsRow.logoOffsetXMm),
            logoOffsetYMm: toNullableNum(settingsRow.logoOffsetYMm),
            extended,
          }
        : null,
      catalogLocks: {
        userCategoryEditedIds,
        userRangeEditedIds,
        userDeletedIds,
      },
      catalogPriceMap,
      lockedTests,
    };

    const envelope: ConfigLockSnapshotEnvelope = {
      version: 2,
      capturedAt: new Date().toISOString(),
      appVersion: getCurrentLabryoAppVersion(),
      checksum: computePayloadChecksum(payload),
      payload,
    };

    await writeKvRaw(client, CONFIG_LOCK_SNAPSHOT_KV_KEY, envelope).catch(() => {});
    writeSnapshotFileAtomic(resolveConfigLockDataDir(dataDirOverride), envelope);
    return true;
  } catch {
    return false;
  }
}

const globalForConfigLock = globalThis as unknown as {
  __labryoConfigLockTimer?: ReturnType<typeof setTimeout> | null;
};

/**
 * Debounced best-effort snapshot trigger after catalog/settings mutations.
 * Uses `.unref()` so tests and short-lived CLI processes exit cleanly.
 */
export function scheduleConfigLockSnapshotCapture(client?: any, delayMs = 600): void {
  if (isRuntimeDisabled()) return;
  try {
    if (globalForConfigLock.__labryoConfigLockTimer) {
      clearTimeout(globalForConfigLock.__labryoConfigLockTimer);
    }
    const timer = setTimeout(() => {
      globalForConfigLock.__labryoConfigLockTimer = null;
      void captureConfigLockSnapshot(client);
    }, Math.max(50, delayMs));
    if (typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }
    globalForConfigLock.__labryoConfigLockTimer = timer;
  } catch {
    // Strictly best-effort
  }
}

/**
 * Cancels any pending debounced snapshot timer and captures the latest snapshot synchronously
 * before graceful shutdown / WAL TRUNCATE checkpoint.
 */
export async function flushConfigLockSnapshot(
  client?: any,
  dataDirOverride?: string
): Promise<boolean> {
  if (isRuntimeDisabled()) return false;
  try {
    if (globalForConfigLock.__labryoConfigLockTimer) {
      clearTimeout(globalForConfigLock.__labryoConfigLockTimer);
      globalForConfigLock.__labryoConfigLockTimer = null;
    }
    return await captureConfigLockSnapshot(client, dataDirOverride);
  } catch {
    return false;
  }
}

function pickNewestValidSnapshot(
  fileSnap: ConfigLockSnapshotEnvelope | null,
  kvSnap: ConfigLockSnapshotEnvelope | null
): ConfigLockSnapshotEnvelope | null {
  if (fileSnap && kvSnap) {
    const fileTs = Date.parse(fileSnap.capturedAt || '') || 0;
    const kvTs = Date.parse(kvSnap.capturedAt || '') || 0;
    return fileTs >= kvTs ? fileSnap : kvSnap;
  }
  return fileSnap || kvSnap || null;
}

const SETTINGS_STRING_COLS = [
  'labName',
  'labSubtitle',
  'doctorName',
  'doctorTitle',
  'labLicense',
  'whatsappNumber',
  'currency',
  'logoPath',
  'logoUrl',
  'address',
  'phone',
  'reportHeader',
  'reportFooter',
  'reportTemplate',
  'cbcLayoutTemplate',
  'fontFamily',
  'fontSize',
  'printRangeScope',
  'groupingStyle',
  'logoAlign',
] as const;

const SETTINGS_BOOL_COLS = [
  'enableWatermark',
  'showPanicFlags',
  'showClinicalComments',
  'showReferenceRanges',
] as const;

const SETTINGS_NUM_COLS = [
  'logoWidthMm',
  'logoOffsetXMm',
  'logoOffsetYMm',
] as const;

const STALE_FALLBACK_STRING_COLS = [
  'labName',
  'labSubtitle',
  'doctorName',
  'doctorTitle',
  'labLicense',
  'whatsappNumber',
  'logoPath',
  'logoUrl',
  'address',
  'phone',
  'reportHeader',
  'reportFooter',
] as const;

/**
 * Runs on first boot of a new `LABRYO_APP_VERSION` (`SystemKV['app:lastBootedVersion']`).
 * Supports BOTH ConfigLock v1 and v2 snapshots:
 * - Clean upgrade boundary (`liveRev <= snapRev`): detects & repairs exact VALUE-DRIFT across
 *   all 28 Settings columns (excluding `installedVersion`), all `extendedJson` keys, full
 *   `catalogPriceMap`, `userDeletedIds` (`active: false`), and all `lockedTests` (including `ReferenceRange[]`).
 * - Stale snapshot (`liveRev > snapRev`): NEVER clobbers newer user edits; applies null/empty
 *   safety fallback ONLY (identity, `favoriteTestIds`, `cbcConfig`, `cbcRangeMode`,
 *   `cbcDemographicMatrix`, `printerPrefs`, `supervisors`, `watermarkImage`, `customLetterheadUrl`)
 *   and sets `staleSnapshotWarning: true`.
 * - Persists a strictly Zero-PHI upgrade summary to BOTH `SystemKV['app:lastUpgradeReport']`
 *   AND atomic `<dataDir>/upgrade_report.json`.
 * Never throws to break app startup.
 */
export async function verifyConfigLockAfterUpgrade(
  client: any,
  dataDirOverride?: string
): Promise<VerifyConfigLockResult> {
  const currentVersion = getCurrentLabryoAppVersion();
  const baseResult: VerifyConfigLockResult = {
    checked: false,
    repaired: false,
    repairedFields: [],
    currentVersion,
    previousVersion: null,
    staleSnapshotWarning: false,
  };

  if (isRuntimeDisabled() || !client) {
    return baseResult;
  }

  try {
    const rawPrev = await readKvRaw(client, APP_LAST_BOOTED_VERSION_KV_KEY);
    let previousVersion: string | null = null;
    if (rawPrev) {
      try {
        const parsed = JSON.parse(rawPrev);
        previousVersion = typeof parsed === 'string' ? parsed : String(parsed || '');
      } catch {
        previousVersion = rawPrev.replace(/^"|"$/g, '');
      }
    }
    baseResult.previousVersion = previousVersion || null;

    if (previousVersion && previousVersion === currentVersion) {
      return baseResult;
    }

    baseResult.checked = true;
    const dataDir = resolveConfigLockDataDir(dataDirOverride);
    const fileSnap = readSnapshotFile(dataDir);
    const kvSnapRaw = await readKvRaw(client, CONFIG_LOCK_SNAPSHOT_KV_KEY);
    let kvSnap: ConfigLockSnapshotEnvelope | null = null;
    if (kvSnapRaw) {
      try {
        kvSnap = verifyEnvelope(JSON.parse(kvSnapRaw));
      } catch {
        kvSnap = null;
      }
    }

    const snapshot = pickNewestValidSnapshot(fileSnap, kvSnap);
    const repairedFields: string[] = [];
    let staleSnapshotWarning = false;

    if (snapshot) {
      const snapSettings = snapshot.payload.settings;
      let liveSettingsRow: any = null;
      if (snapSettings && client.settings?.findUnique) {
        try {
          liveSettingsRow = await client.settings.findUnique({ where: { id: 'singleton' } });
        } catch {
          liveSettingsRow = null;
        }
      }

      const snapExt = isPlainRecord(snapSettings?.extended) ? snapSettings!.extended : {};
      const liveExt = parseJsonObjectSafe(liveSettingsRow?.extendedJson);
      const snapRev = Number(snapExt.settingsRevision ?? 0) || 0;
      const liveRev = Number(liveExt.settingsRevision ?? 0) || 0;
      const isStaleSnapshot = Boolean(liveSettingsRow && snapSettings && liveRev > snapRev);
      staleSnapshotWarning = isStaleSnapshot;

      // 1. Verify & repair Settings
      if (snapSettings && liveSettingsRow && client.settings?.update) {
        try {
          const snapWasConfigured =
            Boolean(snapExt.isConfigured) || hasNonEmptyString(snapSettings.labName);

          if (snapWasConfigured) {
            const columnPatch: Record<string, any> = {};
            const extPatch: Record<string, any> = { ...liveExt };
            let extModified = false;

            if (!isStaleSnapshot) {
              // Exact value-drift repair on all typed columns (excluding installedVersion)
              for (const col of SETTINGS_STRING_COLS) {
                const snapVal = (snapSettings as any)[col];
                if (snapVal === undefined) continue;
                const normSnap = snapVal ?? null;
                const normLive = liveSettingsRow[col] ?? null;
                if (normLive !== normSnap) {
                  columnPatch[col] = normSnap;
                  repairedFields.push(`Settings.${col}`);
                }
              }

              for (const col of SETTINGS_BOOL_COLS) {
                const snapVal = (snapSettings as any)[col];
                if (snapVal === undefined) continue;
                if (Boolean(liveSettingsRow[col]) !== Boolean(snapVal)) {
                  columnPatch[col] = Boolean(snapVal);
                  repairedFields.push(`Settings.${col}`);
                }
              }

              for (const col of SETTINGS_NUM_COLS) {
                const snapVal = (snapSettings as any)[col];
                if (snapVal === undefined) continue;
                const normSnap = toNullableNum(snapVal);
                const normLive = toNullableNum(liveSettingsRow[col]);
                if (normLive !== normSnap) {
                  columnPatch[col] = normSnap;
                  repairedFields.push(`Settings.${col}`);
                }
              }

              // Exact value-drift repair on ALL extendedJson keys
              for (const [k, snapVal] of Object.entries(snapExt)) {
                if (k === 'installedVersion') continue;
                if (!deepValueEqual(liveExt[k], snapVal)) {
                  extPatch[k] = snapVal;
                  extModified = true;
                  repairedFields.push(`Settings.extendedJson.${k}`);
                }
              }
            } else {
              // Stale snapshot (liveRev > snapRev): NEVER clobber newer user edits; null/empty safety repair ONLY
              for (const col of STALE_FALLBACK_STRING_COLS) {
                const snapVal = (snapSettings as any)[col];
                const liveVal = liveSettingsRow[col];
                if (hasNonEmptyString(snapVal) && !hasNonEmptyString(liveVal)) {
                  columnPatch[col] = snapVal;
                  if (!hasNonEmptyString(extPatch[col])) {
                    extPatch[col] = snapVal;
                    extModified = true;
                  }
                  repairedFields.push(`Settings.${col}`);
                }
              }

              if (
                snapExt.isConfigured === true &&
                liveExt.isConfigured !== true &&
                hasNonEmptyString(columnPatch.labName || liveSettingsRow.labName)
              ) {
                extPatch.isConfigured = true;
                extModified = true;
                repairedFields.push('Settings.extendedJson.isConfigured');
              }

              const snapFavs = parseStringArraySafe(snapExt.favoriteTestIds);
              const liveFavs = parseStringArraySafe(liveExt.favoriteTestIds);
              if (snapFavs.length > 0 && liveFavs.length === 0) {
                extPatch.favoriteTestIds = snapFavs;
                extModified = true;
                repairedFields.push('Settings.extendedJson.favoriteTestIds');
              }

              if (hasNonEmptyRecord(snapExt.cbcConfig) && !hasNonEmptyRecord(liveExt.cbcConfig)) {
                extPatch.cbcConfig = snapExt.cbcConfig;
                extModified = true;
                repairedFields.push('Settings.extendedJson.cbcConfig');
              }

              if (hasNonEmptyString(snapExt.cbcRangeMode) && !hasNonEmptyString(liveExt.cbcRangeMode)) {
                extPatch.cbcRangeMode = snapExt.cbcRangeMode;
                extModified = true;
                repairedFields.push('Settings.extendedJson.cbcRangeMode');
              }

              if (
                hasNonEmptyRecord(snapExt.cbcDemographicMatrix) &&
                !hasNonEmptyRecord(liveExt.cbcDemographicMatrix)
              ) {
                extPatch.cbcDemographicMatrix = snapExt.cbcDemographicMatrix;
                extModified = true;
                repairedFields.push('Settings.extendedJson.cbcDemographicMatrix');
              }

              if (
                hasNonEmptyRecord(snapExt.specializedFormRanges) &&
                !hasNonEmptyRecord(liveExt.specializedFormRanges)
              ) {
                extPatch.specializedFormRanges = snapExt.specializedFormRanges;
                extModified = true;
                repairedFields.push('Settings.extendedJson.specializedFormRanges');
              }

              if (hasNonEmptyRecord(snapExt.printerPrefs) && !hasNonEmptyRecord(liveExt.printerPrefs)) {
                extPatch.printerPrefs = snapExt.printerPrefs;
                extModified = true;
                repairedFields.push('Settings.extendedJson.printerPrefs');
              }

              if (
                hasNonEmptyRecord(snapExt.customSimpleForms?.items) &&
                !hasNonEmptyRecord(liveExt.customSimpleForms?.items)
              ) {
                extPatch.customSimpleForms = snapExt.customSimpleForms;
                extModified = true;
                repairedFields.push('Settings.extendedJson.customSimpleForms');
              }

              if (
                hasNonEmptyRecord(snapExt.appearancePackBaseline) &&
                !hasNonEmptyRecord(liveExt.appearancePackBaseline)
              ) {
                extPatch.appearancePackBaseline = snapExt.appearancePackBaseline;
                extModified = true;
                repairedFields.push('Settings.extendedJson.appearancePackBaseline');
              }

              if (
                Array.isArray(snapExt.supervisors) &&
                snapExt.supervisors.length > 0 &&
                (!Array.isArray(liveExt.supervisors) || liveExt.supervisors.length === 0)
              ) {
                extPatch.supervisors = snapExt.supervisors;
                extModified = true;
                repairedFields.push('Settings.extendedJson.supervisors');
              }

              for (const imgField of ['watermarkImage', 'customLetterheadUrl'] as const) {
                if (hasNonEmptyString(snapExt[imgField]) && !hasNonEmptyString(liveExt[imgField])) {
                  extPatch[imgField] = snapExt[imgField];
                  extModified = true;
                  repairedFields.push(`Settings.extendedJson.${imgField}`);
                }
              }
            }

            if (extModified) {
              columnPatch.extendedJson = JSON.stringify(extPatch);
            }

            if (Object.keys(columnPatch).length > 0) {
              await client.settings.update({
                where: { id: 'singleton' },
                data: columnPatch,
              });
            }
          }
        } catch (settingsErr: any) {
          console.warn('[ConfigLock] Settings repair notice:', settingsErr?.message || settingsErr);
        }
      }

      // 2. Verify & restore SystemKV catalog customization lock ledgers (monotonic union, never lose locks)
      const snapCategoryLocks = parseStringArraySafe(snapshot.payload.catalogLocks?.userCategoryEditedIds);
      const snapRangeLocks = parseStringArraySafe(snapshot.payload.catalogLocks?.userRangeEditedIds);
      const snapDeletedLocks = parseStringArraySafe(snapshot.payload.catalogLocks?.userDeletedIds);
      const lockMappings: Array<{ key: string; snapIds: string[]; label: string }> = [
        { key: CATALOG_CATEGORY_LOCKS_KV_KEY, snapIds: snapCategoryLocks, label: 'catalog:userCategoryEditedIds' },
        { key: CATALOG_RANGE_LOCKS_KV_KEY, snapIds: snapRangeLocks, label: 'catalog:userRangeEditedIds' },
        { key: CATALOG_DELETED_LOCKS_KV_KEY, snapIds: snapDeletedLocks, label: 'catalog:userDeletedIds' },
      ];

      for (const item of lockMappings) {
        if (item.snapIds.length === 0) continue;
        const liveIds = parseStringArraySafe(await readKvRaw(client, item.key));
        const liveSet = new Set(liveIds);
        const missing = item.snapIds.filter((id) => !liveSet.has(id));
        if (missing.length > 0) {
          const merged = Array.from(new Set([...liveIds, ...missing]));
          await writeKvRaw(client, item.key, merged).catch(() => {});
          repairedFields.push(`${item.label}(+${missing.length})`);
        }
      }

      // 3. Verify full catalogPriceMap + userDeletedIds active flag (when !isStaleSnapshot)
      const priceMap = isPlainRecord(snapshot.payload.catalogPriceMap)
        ? snapshot.payload.catalogPriceMap
        : null;
      if (
        !isStaleSnapshot &&
        client.testCatalog?.findMany &&
        client.testCatalog?.update &&
        (priceMap || snapDeletedLocks.length > 0)
      ) {
        try {
          const liveRows: any[] = await client.testCatalog.findMany({
            select: { id: true, price: true, costEstimate: true, active: true },
          });
          const liveById = new Map<string, any>();
          for (const r of liveRows || []) liveById.set(String(r.id), r);

          if (priceMap) {
            for (const [testId, snapEntry] of Object.entries(priceMap)) {
              const live = liveById.get(testId);
              if (!live || !isPlainRecord(snapEntry)) continue;
              const patch: Record<string, any> = {};
              if (snapEntry.price !== undefined && Number(live.price ?? 0) !== Number(snapEntry.price)) {
                patch.price = Number(snapEntry.price);
              }
              if (
                snapEntry.costEstimate !== undefined &&
                Number(live.costEstimate ?? 0) !== Number(snapEntry.costEstimate)
              ) {
                patch.costEstimate = Number(snapEntry.costEstimate);
              }
              if (snapEntry.active !== undefined && Boolean(live.active) !== Boolean(snapEntry.active)) {
                patch.active = Boolean(snapEntry.active);
              }
              if (Object.keys(patch).length > 0) {
                await client.testCatalog.update({ where: { id: testId }, data: patch });
                if (patch.price !== undefined) repairedFields.push(`TestCatalog.${testId}.price`);
                if (patch.costEstimate !== undefined) repairedFields.push(`TestCatalog.${testId}.costEstimate`);
                if (patch.active !== undefined) repairedFields.push(`TestCatalog.${testId}.active`);
              }
            }
          }

          for (const delId of snapDeletedLocks) {
            const live = liveById.get(delId);
            if (live && live.active !== false && (!priceMap || !priceMap[delId])) {
              await client.testCatalog.update({ where: { id: delId }, data: { active: false } });
              repairedFields.push(`TestCatalog.${delId}.active`);
            }
          }
        } catch (priceErr: any) {
          console.warn('[ConfigLock] Catalog price map repair notice:', priceErr?.message || priceErr);
        }
      }

      // 4. Verify locked tests' category, scalar ranges, metadata, and ReferenceRange[]
      const lockedTests = Array.isArray(snapshot.payload.lockedTests)
        ? snapshot.payload.lockedTests
        : [];
      if (lockedTests.length > 0 && client.testCatalog?.findUnique && client.testCatalog?.update) {
        const rangeLockSet = new Set(snapRangeLocks);
        const catLockSet = new Set(snapCategoryLocks);
        for (const snapTest of lockedTests) {
          try {
            const liveTest = await client.testCatalog.findUnique({
              where: { id: snapTest.id },
              ...(client.referenceRange ? { include: { referenceRanges: { orderBy: { sortOrder: 'asc' } } } } : {}),
            });
            if (!liveTest) continue;
            const patch: Record<string, any> = {};

            if (!isStaleSnapshot) {
              if (
                catLockSet.has(snapTest.id) &&
                snapTest.category !== undefined &&
                (liveTest.category ?? null) !== (snapTest.category ?? null)
              ) {
                patch.category = snapTest.category;
              }

              if (rangeLockSet.has(snapTest.id)) {
                const scalarNumCols = [
                  'refRangeLow',
                  'refRangeHigh',
                  'normalMaleLow',
                  'normalMaleHigh',
                  'normalFemaleLow',
                  'normalFemaleHigh',
                  'criticalLow',
                  'criticalHigh',
                ] as const;
                for (const col of scalarNumCols) {
                  const snapNum = toNullableNum((snapTest as any)[col]);
                  const liveNum = toNullableNum(liveTest[col]);
                  if (liveNum !== snapNum) {
                    patch[col] = snapNum;
                  }
                }
                const snapText = snapTest.refRangeText ?? null;
                const liveText = liveTest.refRangeText ?? null;
                if (liveText !== snapText) {
                  patch.refRangeText = snapText;
                }
              }

              if (snapTest.price !== undefined && Number(liveTest.price ?? 0) !== Number(snapTest.price)) {
                patch.price = Number(snapTest.price);
              }
              if (snapTest.unit !== undefined && (liveTest.unit ?? null) !== (snapTest.unit ?? null)) {
                patch.unit = snapTest.unit;
              }
            } else {
              // Stale snapshot: null/empty safety fallback ONLY
              if (
                catLockSet.has(snapTest.id) &&
                hasNonEmptyString(snapTest.category) &&
                !hasNonEmptyString(liveTest.category)
              ) {
                patch.category = snapTest.category;
              }
              if (rangeLockSet.has(snapTest.id)) {
                const liveHasNoRanges =
                  liveTest.refRangeLow == null &&
                  liveTest.refRangeHigh == null &&
                  liveTest.normalMaleLow == null &&
                  liveTest.normalMaleHigh == null &&
                  liveTest.normalFemaleLow == null &&
                  liveTest.normalFemaleHigh == null &&
                  !hasNonEmptyString(liveTest.refRangeText);
                const snapHasRanges =
                  snapTest.refRangeLow != null ||
                  snapTest.refRangeHigh != null ||
                  snapTest.normalMaleLow != null ||
                  snapTest.normalMaleHigh != null ||
                  snapTest.normalFemaleLow != null ||
                  snapTest.normalFemaleHigh != null ||
                  hasNonEmptyString(snapTest.refRangeText);
                if (liveHasNoRanges && snapHasRanges) {
                  patch.refRangeLow = snapTest.refRangeLow;
                  patch.refRangeHigh = snapTest.refRangeHigh;
                  patch.normalMaleLow = snapTest.normalMaleLow;
                  patch.normalMaleHigh = snapTest.normalMaleHigh;
                  patch.normalFemaleLow = snapTest.normalFemaleLow;
                  patch.normalFemaleHigh = snapTest.normalFemaleHigh;
                  patch.criticalLow = snapTest.criticalLow;
                  patch.criticalHigh = snapTest.criticalHigh;
                  patch.refRangeText = snapTest.refRangeText;
                }
              }
            }

            if (Object.keys(patch).length > 0) {
              await client.testCatalog.update({ where: { id: snapTest.id }, data: patch });
              repairedFields.push(`TestCatalog.${snapTest.id}`);
            }

            // Repair ReferenceRange[] drift on range-locked tests when !isStaleSnapshot
            if (
              !isStaleSnapshot &&
              rangeLockSet.has(snapTest.id) &&
              Array.isArray(snapTest.referenceRanges) &&
              client.referenceRange?.deleteMany &&
              client.referenceRange?.create
            ) {
              const liveNorm = comparableRefRanges(liveTest.referenceRanges || []);
              const snapNorm = comparableRefRanges(snapTest.referenceRanges);
              if (!deepValueEqual(liveNorm, snapNorm)) {
                const applyRefRangeRepair = async (tx: any) => {
                  await tx.referenceRange.deleteMany({ where: { testId: snapTest.id } });
                  for (let idx = 0; idx < snapNorm.length; idx += 1) {
                    const rr = snapNorm[idx];
                    await tx.referenceRange.create({
                      data: {
                        id: rr.id || `rr-lock-${snapTest.id}-${idx}`,
                        testId: snapTest.id,
                        label: rr.label,
                        sex: rr.sex,
                        ageMin: rr.ageMin,
                        ageMax: rr.ageMax,
                        ageUnit: rr.ageUnit,
                        low: rr.low,
                        high: rr.high,
                        text: rr.text,
                        unit: rr.unit,
                        note: rr.note,
                        source: rr.source,
                        sourceUrl: rr.sourceUrl,
                        isUserEdited: rr.isUserEdited,
                        sortOrder: rr.sortOrder,
                      },
                    });
                  }
                };
                if (typeof client.$transaction === 'function') {
                  await client.$transaction(applyRefRangeRepair, SQLITE_TX_OPTIONS);
                } else {
                  await applyRefRangeRepair(client);
                }
                repairedFields.push(`ReferenceRange.${snapTest.id}`);
              }
            }
          } catch {
            // Continue verifying remaining locked tests
          }
        }
      }
    }

    const report: UpgradeReportSummary = {
      previousVersion: previousVersion || null,
      currentVersion,
      checkedAt: new Date().toISOString(),
      status:
        repairedFields.length > 0
          ? 'REPAIRED'
          : staleSnapshotWarning
            ? 'STALE_SNAPSHOT_WARNING'
            : 'OK',
      repaired: repairedFields.length > 0,
      repairedCount: repairedFields.length,
      repairedFields: repairedFields.slice(0, 200),
      staleSnapshotWarning,
    };

    if (repairedFields.length > 0) {
      console.warn(
        `🛡️ [ConfigLock] Repaired ${repairedFields.length} locked config field(s) after upgrade (${previousVersion || 'initial'} -> ${currentVersion}): ${repairedFields.slice(0, 25).join(', ')}`
      );
    }

    // Persist strictly Zero-PHI upgrade summary to BOTH SystemKV and atomic dataDir file
    await writeKvRaw(client, APP_LAST_UPGRADE_REPORT_KV_KEY, report).catch(() => {});
    writeJsonFileAtomic(path.join(dataDir, UPGRADE_REPORT_FILENAME), report);

    await writeKvRaw(client, APP_LAST_BOOTED_VERSION_KV_KEY, currentVersion).catch(() => {});

    // Refresh/seed v2 snapshot after upgrade check so the next upgrade has an up-to-date baseline.
    await captureConfigLockSnapshot(client, dataDir).catch(() => {});

    return {
      checked: true,
      repaired: repairedFields.length > 0,
      repairedFields,
      currentVersion,
      previousVersion,
      staleSnapshotWarning,
    };
  } catch (err: any) {
    console.warn('[ConfigLock] Upgrade verification notice:', err?.message || err);
    return baseResult;
  }
}

export const verifyOrRepairConfigLockOnBoot = verifyConfigLockAfterUpgrade;
