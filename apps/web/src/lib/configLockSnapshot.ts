import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const CONFIG_LOCK_SNAPSHOT_KV_KEY = 'config:lockSnapshot';
export const APP_LAST_BOOTED_VERSION_KV_KEY = 'app:lastBootedVersion';
export const CONFIG_LOCK_SNAPSHOT_FILENAME = 'config_lock_snapshot.json';

const CATALOG_CATEGORY_LOCKS_KV_KEY = 'catalog:userCategoryEditedIds';
const CATALOG_RANGE_LOCKS_KV_KEY = 'catalog:userRangeEditedIds';
const CATALOG_DELETED_LOCKS_KV_KEY = 'catalog:userDeletedIds';

export interface ConfigLockCatalogTestSnapshot {
  id: string;
  category: string | null;
  refRangeLow: number | null;
  refRangeHigh: number | null;
  normalMaleLow: number | null;
  normalMaleHigh: number | null;
  normalFemaleLow: number | null;
  normalFemaleHigh: number | null;
  criticalLow: number | null;
  criticalHigh: number | null;
  refRangeText: string | null;
}

export interface ConfigLockSnapshotPayload {
  settings: {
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
    fontFamily: string | null;
    fontSize: string | null;
    printRangeScope: string | null;
    groupingStyle: string | null;
    logoWidthMm: number | null;
    logoAlign: string | null;
    logoOffsetXMm: number | null;
    logoOffsetYMm: number | null;
    extended: Record<string, any>;
  } | null;
  catalogLocks: {
    userCategoryEditedIds: string[];
    userRangeEditedIds: string[];
    userDeletedIds: string[];
  };
  lockedTests: ConfigLockCatalogTestSnapshot[];
}

export interface ConfigLockSnapshotEnvelope {
  version: 1;
  capturedAt: string;
  appVersion: string;
  checksum: string;
  payload: ConfigLockSnapshotPayload;
}

export interface VerifyConfigLockResult {
  checked: boolean;
  repaired: boolean;
  repairedFields: string[];
  currentVersion: string;
  previousVersion: string | null;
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
  cachedPkgVersion = '2.5.1';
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
  if (raw.version !== 1 || typeof raw.checksum !== 'string' || !isPlainRecord(raw.payload)) {
    return null;
  }
  const payload = raw.payload as ConfigLockSnapshotPayload;
  const expected = computePayloadChecksum(payload);
  if (expected !== raw.checksum) {
    return null;
  }
  return {
    version: 1,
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

function writeSnapshotFileAtomic(dataDir: string, envelope: ConfigLockSnapshotEnvelope): void {
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const targetPath = path.join(dataDir, CONFIG_LOCK_SNAPSHOT_FILENAME);
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Best-effort atomic file write; DB SystemKV still holds the checksummed snapshot.
  }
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
 * Captures a SHA-256 checksummed snapshot of critical lab settings (including favoriteTestIds,
 * cbcConfig, printerPrefs) and catalog customization lock ledgers into both:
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

    const lockedIds = Array.from(new Set([...userCategoryEditedIds, ...userRangeEditedIds]));
    let lockedTests: ConfigLockCatalogTestSnapshot[] = [];
    if (lockedIds.length > 0 && client.testCatalog?.findMany) {
      try {
        const rows: any[] = await client.testCatalog.findMany({
          where: { id: { in: lockedIds.slice(0, 500) } },
          select: {
            id: true,
            category: true,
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
        });
        lockedTests = (rows || []).map((r) => ({
          id: String(r.id),
          category: r.category != null ? String(r.category) : null,
          refRangeLow: r.refRangeLow != null ? Number(r.refRangeLow) : null,
          refRangeHigh: r.refRangeHigh != null ? Number(r.refRangeHigh) : null,
          normalMaleLow: r.normalMaleLow != null ? Number(r.normalMaleLow) : null,
          normalMaleHigh: r.normalMaleHigh != null ? Number(r.normalMaleHigh) : null,
          normalFemaleLow: r.normalFemaleLow != null ? Number(r.normalFemaleLow) : null,
          normalFemaleHigh: r.normalFemaleHigh != null ? Number(r.normalFemaleHigh) : null,
          criticalLow: r.criticalLow != null ? Number(r.criticalLow) : null,
          criticalHigh: r.criticalHigh != null ? Number(r.criticalHigh) : null,
          refRangeText: r.refRangeText != null ? String(r.refRangeText) : null,
        }));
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
            fontFamily: settingsRow.fontFamily ?? null,
            fontSize: settingsRow.fontSize ?? null,
            printRangeScope: settingsRow.printRangeScope ?? null,
            groupingStyle: settingsRow.groupingStyle ?? null,
            logoWidthMm: settingsRow.logoWidthMm != null ? Number(settingsRow.logoWidthMm) : null,
            logoAlign: settingsRow.logoAlign ?? null,
            logoOffsetXMm: settingsRow.logoOffsetXMm != null ? Number(settingsRow.logoOffsetXMm) : null,
            logoOffsetYMm: settingsRow.logoOffsetYMm != null ? Number(settingsRow.logoOffsetYMm) : null,
            extended,
          }
        : null,
      catalogLocks: {
        userCategoryEditedIds,
        userRangeEditedIds,
        userDeletedIds,
      },
      lockedTests,
    };

    const envelope: ConfigLockSnapshotEnvelope = {
      version: 1,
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

/**
 * Runs on first boot of a new `LABRYO_APP_VERSION` (`SystemKV['app:lastBootedVersion']`).
 * Verifies Settings (`favoriteTestIds`, `cbcConfig`, `printerPrefs`, lab identity, logos)
 * and locked catalog overrides against `config_lock_snapshot.json` / `SystemKV['config:lockSnapshot']`.
 * If any locked field was unexpectedly nulled or reset across an update, restores it automatically
 * and records the boot version. Never throws to break app startup.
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

    if (snapshot) {
      // 1. Verify & repair Settings if previously configured and unexpectedly nulled/reset
      const snapSettings = snapshot.payload.settings;
      if (snapSettings && client.settings?.findUnique && client.settings?.update) {
        try {
          const liveRow = await client.settings.findUnique({ where: { id: 'singleton' } });
          const snapExt = isPlainRecord(snapSettings.extended) ? snapSettings.extended : {};
          const snapWasConfigured =
            Boolean(snapExt.isConfigured) || hasNonEmptyString(snapSettings.labName);

          if (liveRow && snapWasConfigured) {
            const liveExt = parseJsonObjectSafe(liveRow.extendedJson);
            const columnPatch: Record<string, any> = {};
            const extPatch: Record<string, any> = { ...liveExt };
            let extModified = false;

            const stringCols = [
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

            for (const col of stringCols) {
              const snapVal = snapSettings[col];
              const liveVal = liveRow[col];
              if (hasNonEmptyString(snapVal) && !hasNonEmptyString(liveVal)) {
                columnPatch[col] = snapVal;
                if (!hasNonEmptyString(extPatch[col])) {
                  extPatch[col] = snapVal;
                  extModified = true;
                }
                repairedFields.push(`Settings.${col}`);
              }
            }

            if (snapExt.isConfigured === true && liveExt.isConfigured !== true && hasNonEmptyString(columnPatch.labName || liveRow.labName)) {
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

            if (hasNonEmptyRecord(snapExt.printerPrefs) && !hasNonEmptyRecord(liveExt.printerPrefs)) {
              extPatch.printerPrefs = snapExt.printerPrefs;
              extModified = true;
              repairedFields.push('Settings.extendedJson.printerPrefs');
            }

            if (Array.isArray(snapExt.supervisors) && snapExt.supervisors.length > 0 && (!Array.isArray(liveExt.supervisors) || liveExt.supervisors.length === 0)) {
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

      // 2. Verify & restore SystemKV catalog customization lock ledgers (union, never lose locks)
      const lockMappings: Array<{ key: string; snapIds: string[]; label: string }> = [
        {
          key: CATALOG_CATEGORY_LOCKS_KV_KEY,
          snapIds: parseStringArraySafe(snapshot.payload.catalogLocks?.userCategoryEditedIds),
          label: 'catalog:userCategoryEditedIds',
        },
        {
          key: CATALOG_RANGE_LOCKS_KV_KEY,
          snapIds: parseStringArraySafe(snapshot.payload.catalogLocks?.userRangeEditedIds),
          label: 'catalog:userRangeEditedIds',
        },
        {
          key: CATALOG_DELETED_LOCKS_KV_KEY,
          snapIds: parseStringArraySafe(snapshot.payload.catalogLocks?.userDeletedIds),
          label: 'catalog:userDeletedIds',
        },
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

      // 3. Verify locked tests' category / scalar ranges weren't wiped to null
      const lockedTests = Array.isArray(snapshot.payload.lockedTests)
        ? snapshot.payload.lockedTests
        : [];
      if (lockedTests.length > 0 && client.testCatalog?.findUnique && client.testCatalog?.update) {
        const rangeLockSet = new Set(parseStringArraySafe(snapshot.payload.catalogLocks?.userRangeEditedIds));
        const catLockSet = new Set(parseStringArraySafe(snapshot.payload.catalogLocks?.userCategoryEditedIds));
        for (const snapTest of lockedTests) {
          try {
            const liveTest = await client.testCatalog.findUnique({ where: { id: snapTest.id } });
            if (!liveTest) continue;
            const patch: Record<string, any> = {};
            if (catLockSet.has(snapTest.id) && hasNonEmptyString(snapTest.category) && !hasNonEmptyString(liveTest.category)) {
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
            if (Object.keys(patch).length > 0) {
              await client.testCatalog.update({ where: { id: snapTest.id }, data: patch });
              repairedFields.push(`TestCatalog.${snapTest.id}`);
            }
          } catch {
            // Continue verifying remaining locked tests
          }
        }
      }
    }

    if (repairedFields.length > 0) {
      console.warn(
        `🛡️ [ConfigLock] Repaired ${repairedFields.length} locked config field(s) after upgrade (${previousVersion || 'initial'} -> ${currentVersion}): ${repairedFields.join(', ')}`
      );
    }

    await writeKvRaw(client, APP_LAST_BOOTED_VERSION_KV_KEY, currentVersion).catch(() => {});

    // Refresh/seed snapshot after upgrade check so the next upgrade has an up-to-date baseline.
    await captureConfigLockSnapshot(client, dataDir).catch(() => {});

    return {
      checked: true,
      repaired: repairedFields.length > 0,
      repairedFields,
      currentVersion,
      previousVersion,
    };
  } catch (err: any) {
    console.warn('[ConfigLock] Upgrade verification notice:', err?.message || err);
    return baseResult;
  }
}

export const verifyOrRepairConfigLockOnBoot = verifyConfigLockAfterUpgrade;
