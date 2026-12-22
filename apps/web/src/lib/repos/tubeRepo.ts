import { PrismaClient } from '@prisma/client';
import {
  TUBE_DEFINITIONS,
  formatTubeBarcode,
  normalizeExplicitTubeType,
  parseTubeBarcode,
  partitionSampleTestsToTubes,
  resolveTubeClassificationOptionsFromSettings,
  type BarcodeFormatMode,
  type ClassifiableTestInput,
  type TubeCode,
  type TubeSettingsLike,
  type TubeStatus,
} from '@lab-manager/domain';
import { withSqliteRetry, SQLITE_TX_OPTIONS } from '../sqliteLock';
import { getAuditActor } from '../auditContext';
import { recordAuditLogInTx } from './auditRepo';
import { listCatalogTestsSql } from './catalogRepo';
import { ensureDbReady, ensureReadOnlyDbReady, parseJsonSafe, toIsoString } from './dbMode';
import { getSettingsSql } from './settingsLicenseRepo';

export interface SampleTubeTestRef {
  sampleTestId?: string;
  testId?: string;
  code: string;
  name: string;
}

export interface SampleTubeDto {
  id: string;
  sampleId: string;
  sampleNumber?: number;
  tubeSequence: number;
  barcode: string;
  printBarcode: string;
  tubeCode: TubeCode;
  tubeLabel: string;
  capColorAr: string;
  capColorEn: string;
  shortTagAr: string;
  shortTagEn: string;
  departmentName: string;
  colorHex: string;
  bgTint: string;
  isContainer: boolean;
  handlingNoteAr?: string;
  tests: SampleTubeTestRef[];
  status: TubeStatus;
  collectedAt: string | null;
  collectedBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  isRecollection: boolean;
  parentTubeId: string | null;
  printCount: number;
  lastPrintedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

function getEffectiveDbBarcodeFormat(format?: string | null): Exclude<BarcodeFormatMode, 'SAMPLE_ONLY'> {
  if (format === 'NUMERIC_COMPACT' || format === 'PREFIXED') {
    return format;
  }
  return 'SHORT_DASH';
}

export function resolveTubePrintBarcode(
  tubeBarcode: string,
  sampleNumber: number | string,
  format?: string | null
): string {
  if (format === 'SAMPLE_ONLY') {
    return formatTubeBarcode(sampleNumber, 1, 'SAMPLE_ONLY');
  }
  return tubeBarcode;
}

function formatTubeRow(
  row: any,
  sampleNumber?: number,
  barcodeFormat?: string | null
): SampleTubeDto {
  const code = (normalizeExplicitTubeType(row.tubeCode) || 'SST') as TubeCode;
  const def = TUBE_DEFINITIONS[code] || TUBE_DEFINITIONS.SST;
  const parsedTests = parseJsonSafe<SampleTubeTestRef[]>(row.testIdsJson, []);
  const tests = Array.isArray(parsedTests) ? parsedTests : [];
  const rawBarcode = String(row.barcode || '');
  const resolvedSampleNum = sampleNumber ?? row.sample?.sampleNumber;

  return {
    id: String(row.id),
    sampleId: String(row.sampleId),
    ...(resolvedSampleNum !== undefined ? { sampleNumber: Number(resolvedSampleNum) } : {}),
    tubeSequence: Number(row.tubeSequence || 1),
    barcode: rawBarcode,
    printBarcode:
      resolvedSampleNum !== undefined
        ? resolveTubePrintBarcode(rawBarcode, resolvedSampleNum, barcodeFormat)
        : rawBarcode,
    tubeCode: def.code,
    tubeLabel: String(row.tubeLabel || def.labelAr),
    capColorAr: def.capColorAr,
    capColorEn: def.capColorEn,
    shortTagAr: def.shortTagAr,
    shortTagEn: def.shortTagEn,
    departmentName: String(row.departmentName || def.departmentName),
    colorHex: String(row.colorHex || def.colorHex),
    bgTint: def.bgTint,
    isContainer: def.isContainer,
    handlingNoteAr: def.handlingNoteAr,
    tests,
    status: (String(row.status || 'PENDING_DRAW') as TubeStatus),
    collectedAt: toIsoString(row.collectedAt) ?? null,
    collectedBy: row.collectedBy ?? null,
    receivedAt: toIsoString(row.receivedAt) ?? null,
    receivedBy: row.receivedBy ?? null,
    rejectedAt: toIsoString(row.rejectedAt) ?? null,
    rejectedBy: row.rejectedBy ?? null,
    rejectionReason: row.rejectionReason ?? null,
    isRecollection: Boolean(row.isRecollection),
    parentTubeId: row.parentTubeId ?? null,
    printCount: Number(row.printCount || 0),
    lastPrintedAt: toIsoString(row.lastPrintedAt) ?? null,
    notes: row.notes ?? null,
    createdAt: toIsoString(row.createdAt) || new Date().toISOString(),
    updatedAt: toIsoString(row.updatedAt) || new Date().toISOString(),
  };
}

async function resolveSampleWithTests(
  client: PrismaClient,
  sampleIdOrNumber: string
): Promise<any | null> {
  const key = String(sampleIdOrNumber || '').trim();
  if (!key) return null;

  const byId = await withSqliteRetry(
    () =>
      client.sample.findFirst({
        where: { id: key, isDeleted: false },
        include: {
          patient: true,
          tests: { include: { test: true } },
          tubes: { orderBy: { tubeSequence: 'asc' } },
        },
      }),
    'tube-find-sample-by-id'
  );
  if (byId) return byId;

  const numericMatch = key.replace(/^#/, '').replace(/^S/i, '');
  const asNum = Number(numericMatch);
  if (Number.isSafeInteger(asNum) && asNum > 0) {
    return withSqliteRetry(
      () =>
        client.sample.findFirst({
          where: { sampleNumber: asNum, isDeleted: false },
          include: {
            patient: true,
            tests: { include: { test: true } },
            tubes: { orderBy: { tubeSequence: 'asc' } },
          },
        }),
      'tube-find-sample-by-num'
    );
  }

  return null;
}

function buildClassifiableInputs(sampleTests: any[], catalogById: Map<string, any>): ClassifiableTestInput[] {
  return (Array.isArray(sampleTests) ? sampleTests : []).map((st: any) => {
    const testId = String(st.testId || st.test?.id || '');
    const cat = catalogById.get(testId) || st.test || {};
    return {
      sampleTestId: st.id ? String(st.id) : undefined,
      testId: testId || undefined,
      code: cat.code || st.test?.code || st.code || cat.name || testId,
      name: cat.name || st.test?.name || st.name || cat.code || testId,
      category: cat.category || st.test?.category || '',
      sampleType: cat.sampleType || st.test?.sampleType || '',
      tubeType: cat.tubeType || st.test?.tubeType || null,
      categoryUserEdited: Boolean(cat.categoryUserEdited || st.test?.categoryUserEdited),
    };
  });
}

async function allocateUniqueBarcodeInTx(
  tx: any,
  sampleNumber: number,
  startSeq: number,
  format: Exclude<BarcodeFormatMode, 'SAMPLE_ONLY'>
): Promise<{ seq: number; barcode: string }> {
  let seq = Math.max(1, startSeq);
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = formatTubeBarcode(sampleNumber, seq, format);
    const exists = await tx.sampleTube.findUnique({
      where: { barcode: candidate },
      select: { id: true },
    });
    if (!exists) {
      return { seq, barcode: candidate };
    }
    seq++;
  }
  return {
    seq,
    barcode: `${formatTubeBarcode(sampleNumber, seq, format)}-${Date.now().toString(36).slice(-3).toUpperCase()}`,
  };
}

/**
 * Materializes the initial CLSI-ordered SampleTube rows inside an existing Prisma transaction
 * (called atomically during `createSampleSql` so `GET /api/tubes/queue` never performs N+1 writes: AUD-77, AUD-98).
 */
export async function materializeInitialSampleTubesInTx(
  tx: any,
  params: {
    sampleId: string;
    sampleNumber: number;
    sampleTests: any[];
    catalogById: Map<string, any>;
    settings?: (TubeSettingsLike & {
      barcodeFormat?: string;
    }) | null;
  }
): Promise<SampleTubeDto[]> {
  const existing = await tx.sampleTube.findMany({
    where: { sampleId: params.sampleId },
    orderBy: { tubeSequence: 'asc' },
  });
  const barcodeFormat = params.settings?.barcodeFormat;
  if (existing.length > 0) {
    return existing.map((r: any) => formatTubeRow(r, params.sampleNumber, barcodeFormat));
  }

  const inputs = buildClassifiableInputs(params.sampleTests || [], params.catalogById);
  const tubeOpts = resolveTubeClassificationOptionsFromSettings(params.settings);
  const planned = partitionSampleTestsToTubes(inputs, tubeOpts);
  if (planned.length === 0) return [];

  const dbFormat = getEffectiveDbBarcodeFormat(barcodeFormat);
  const out: any[] = [];
  let nextSeq = 1;
  for (const plan of planned) {
    const alloc = await allocateUniqueBarcodeInTx(tx, params.sampleNumber, nextSeq, dbFormat);
    nextSeq = alloc.seq + 1;
    const row = await tx.sampleTube.create({
      data: {
        sampleId: params.sampleId,
        tubeSequence: alloc.seq,
        barcode: alloc.barcode,
        tubeCode: plan.tubeCode,
        tubeLabel: plan.tubeLabel,
        departmentName: plan.departmentName,
        colorHex: plan.colorHex,
        testIdsJson: JSON.stringify(plan.tests),
        status: 'PENDING_DRAW',
        isRecollection: false,
        printCount: 0,
      },
    });
    out.push(row);
  }
  return out.map((r: any) => formatTubeRow(r, params.sampleNumber, barcodeFormat));
}

/**
 * AUD-98: Synchronizes SampleTube rows for newly-added or removed SampleTests INSIDE an active
 * Prisma transaction (called atomically from `addSampleTestsSql` and `removeSampleTestSql`).
 */
export async function syncSampleTubesInTx(
  tx: any,
  params: {
    sampleId: string;
    sampleNumber: number;
    sampleTests: any[];
    catalogById: Map<string, any>;
    settings?: (TubeSettingsLike & {
      barcodeFormat?: string;
    }) | null;
  }
): Promise<SampleTubeDto[]> {
  const tubeOpts = resolveTubeClassificationOptionsFromSettings(params.settings);
  const maxTestsPerTube = Number(tubeOpts.maxTestsPerTube ?? 0);
  const barcodeFormat = params.settings?.barcodeFormat;
  const dbFormat = getEffectiveDbBarcodeFormat(barcodeFormat);

  const activeTests = (params.sampleTests || []).filter(
    (st: any) => String(st?.status || '').toUpperCase() !== 'CANCELLED'
  );
  const currentRows = await tx.sampleTube.findMany({
    where: { sampleId: params.sampleId },
    orderBy: { tubeSequence: 'asc' },
  });

  if (currentRows.length === 0) {
    return materializeInitialSampleTubesInTx(tx, {
      ...params,
      sampleTests: activeTests,
    });
  }

  // 1. Prune removed/cancelled tests from uncollected (PENDING_DRAW) tubes
  const activeSampleTestIds = new Set(activeTests.map((st: any) => String(st.id || '')).filter(Boolean));
  const activeTestIds = new Set(
    activeTests.map((st: any) => String(st.testId || st.test?.id || '')).filter(Boolean)
  );
  for (let i = 0; i < currentRows.length; i++) {
    const tb = currentRows[i];
    if (tb.status !== 'PENDING_DRAW') continue;
    const refs = parseJsonSafe<SampleTubeTestRef[]>(tb.testIdsJson, []);
    if (!Array.isArray(refs) || refs.length === 0) continue;
    const kept = refs.filter((ref) => {
      if (ref.sampleTestId && activeSampleTestIds.has(String(ref.sampleTestId))) return true;
      if (!ref.sampleTestId && ref.testId && activeTestIds.has(String(ref.testId))) return true;
      return false;
    });
    if (kept.length !== refs.length) {
      const updated = await tx.sampleTube.update({
        where: { id: tb.id },
        data: { testIdsJson: JSON.stringify(kept) },
      });
      currentRows[i] = updated;
    }
  }

  // 2. Append any newly-added uncovered tests into compatible PENDING_DRAW tubes or new tubes
  const coveredTestIds = new Set<string>();
  const coveredSampleTestIds = new Set<string>();
  for (const tb of currentRows) {
    if (tb.status === 'REJECTED') continue;
    const refs = parseJsonSafe<SampleTubeTestRef[]>(tb.testIdsJson, []);
    if (Array.isArray(refs)) {
      for (const ref of refs) {
        if (ref.sampleTestId) coveredSampleTestIds.add(String(ref.sampleTestId));
        if (ref.testId) coveredTestIds.add(String(ref.testId));
      }
    }
  }

  const uncovered = activeTests.filter((st: any) => {
    const stId = String(st.id || '');
    const tId = String(st.testId || st.test?.id || '');
    return !coveredSampleTestIds.has(stId) && !coveredTestIds.has(tId);
  });

  if (uncovered.length > 0) {
    const inputs = buildClassifiableInputs(uncovered, params.catalogById);
    const plannedDelta = partitionSampleTestsToTubes(inputs, tubeOpts);
    let maxSeq = currentRows.reduce(
      (acc: number, r: any) => Math.max(acc, Number(r.tubeSequence || 0)),
      0
    );

    for (const plan of plannedDelta) {
      const mergeTarget = currentRows.find((r: any) => {
        if (r.status !== 'PENDING_DRAW' || r.isRecollection) {
          return false;
        }
        const compatibleCode =
          r.tubeCode === plan.tubeCode ||
          (!tubeOpts.splitHormonesTube &&
            ((r.tubeCode === 'SST_HORMONES' && plan.tubeCode === 'SST') ||
              (r.tubeCode === 'SST' && plan.tubeCode === 'SST_HORMONES')));
        if (!compatibleCode) return false;
        if (maxTestsPerTube <= 0) return true;
        const refs = parseJsonSafe<SampleTubeTestRef[]>(r.testIdsJson, []);
        return Array.isArray(refs) && refs.length + plan.tests.length <= maxTestsPerTube;
      });

      if (mergeTarget) {
        const prevRefs = parseJsonSafe<SampleTubeTestRef[]>(mergeTarget.testIdsJson, []);
        const merged = [...(Array.isArray(prevRefs) ? prevRefs : []), ...plan.tests];
        const updated = await tx.sampleTube.update({
          where: { id: mergeTarget.id },
          data: { testIdsJson: JSON.stringify(merged) },
        });
        const idx = currentRows.findIndex((r: any) => r.id === mergeTarget.id);
        if (idx >= 0) currentRows[idx] = updated;
      } else {
        const alloc = await allocateUniqueBarcodeInTx(tx, params.sampleNumber, maxSeq + 1, dbFormat);
        maxSeq = alloc.seq;
        const created = await tx.sampleTube.create({
          data: {
            sampleId: params.sampleId,
            tubeSequence: alloc.seq,
            barcode: alloc.barcode,
            tubeCode: plan.tubeCode,
            tubeLabel: plan.tubeLabel,
            departmentName: plan.departmentName,
            colorHex: plan.colorHex,
            testIdsJson: JSON.stringify(plan.tests),
            status: 'PENDING_DRAW',
            isRecollection: false,
            printCount: 0,
          },
        });
        currentRows.push(created);
      }
    }
  }

  const refreshed = await tx.sampleTube.findMany({
    where: { sampleId: params.sampleId },
    orderBy: { tubeSequence: 'asc' },
  });
  return refreshed.map((r: any) => formatTubeRow(r, params.sampleNumber, barcodeFormat));
}

/**
 * Ensures persistent SampleTube records exist for a sample and optionally syncs newly-added SampleTests.
 */
export async function ensureSampleTubesSql(
  sampleIdOrNumber: string,
  options: { syncNewTests?: boolean } = {}
): Promise<{ sample: any; tubes: SampleTubeDto[] } | null> {
  const client = await ensureDbReady();
  const sample = await resolveSampleWithTests(client, sampleIdOrNumber);
  if (!sample) return null;

  const [settings, catalogTests] = await Promise.all([getSettingsSql(), listCatalogTestsSql()]);
  const catalogById = new Map<string, any>();
  for (const t of catalogTests || []) {
    if (t?.id) catalogById.set(String(t.id), t);
  }

  const tubeOpts = resolveTubeClassificationOptionsFromSettings(settings);
  const maxTestsPerTube = Number(tubeOpts.maxTestsPerTube ?? 0);
  const dbFormat = getEffectiveDbBarcodeFormat(settings.barcodeFormat);

  const existingTubes: any[] = Array.isArray(sample.tubes) ? sample.tubes : [];
  const sampleTests: any[] = Array.isArray(sample.tests) ? sample.tests : [];

  // Case 1: No tubes yet -> generate full CLSI-ordered set atomically
  if (existingTubes.length === 0) {
    const inputs = buildClassifiableInputs(sampleTests, catalogById);
    const planned = partitionSampleTestsToTubes(inputs, tubeOpts);

    const createdRows = await withSqliteRetry(
      () =>
        client.$transaction(async (tx: any) => {
          // Double-check inside transaction to avoid race condition
          const already = await tx.sampleTube.findMany({
            where: { sampleId: sample.id },
            orderBy: { tubeSequence: 'asc' },
          });
          if (already.length > 0) return already;

          const out: any[] = [];
          let nextSeq = 1;
          for (const plan of planned) {
            const alloc = await allocateUniqueBarcodeInTx(tx, sample.sampleNumber, nextSeq, dbFormat);
            nextSeq = alloc.seq + 1;
            const row = await tx.sampleTube.create({
              data: {
                sampleId: sample.id,
                tubeSequence: alloc.seq,
                barcode: alloc.barcode,
                tubeCode: plan.tubeCode,
                tubeLabel: plan.tubeLabel,
                departmentName: plan.departmentName,
                colorHex: plan.colorHex,
                testIdsJson: JSON.stringify(plan.tests),
                status: 'PENDING_DRAW',
                isRecollection: false,
                printCount: 0,
              },
            });
            out.push(row);
          }
          return out;
        }, SQLITE_TX_OPTIONS),
      'tube-generate-initial'
    );

    return {
      sample,
      tubes: createdRows.map((r: any) => formatTubeRow(r, sample.sampleNumber, settings.barcodeFormat)),
    };
  }

  // Case 2: Optional incremental sync when tests were added to an existing sample
  if (options.syncNewTests !== false && sampleTests.length > 0) {
    const coveredTestIds = new Set<string>();
    const coveredSampleTestIds = new Set<string>();
    for (const tb of existingTubes) {
      if (tb.status === 'REJECTED') continue;
      const refs = parseJsonSafe<SampleTubeTestRef[]>(tb.testIdsJson, []);
      if (Array.isArray(refs)) {
        for (const ref of refs) {
          if (ref.sampleTestId) coveredSampleTestIds.add(String(ref.sampleTestId));
          if (ref.testId) coveredTestIds.add(String(ref.testId));
        }
      }
    }

    const uncoveredSampleTests = sampleTests.filter((st: any) => {
      const stId = String(st.id || '');
      const tId = String(st.testId || st.test?.id || '');
      return !coveredSampleTestIds.has(stId) && !coveredTestIds.has(tId);
    });

    if (uncoveredSampleTests.length > 0) {
      const inputs = buildClassifiableInputs(uncoveredSampleTests, catalogById);
      const plannedDelta = partitionSampleTestsToTubes(inputs, tubeOpts);

      const syncedRows = await withSqliteRetry(
        () =>
          client.$transaction(async (tx: any) => {
            const currentRows = await tx.sampleTube.findMany({
              where: { sampleId: sample.id },
              orderBy: { tubeSequence: 'asc' },
            });
            let maxSeq = currentRows.reduce(
              (acc: number, r: any) => Math.max(acc, Number(r.tubeSequence || 0)),
              0
            );

            for (const plan of plannedDelta) {
              // If an uncollected tube of the same type already exists with room, append tests to it
              const mergeTarget = currentRows.find((r: any) => {
                if (r.status !== 'PENDING_DRAW' || r.isRecollection) {
                  return false;
                }
                const compatibleCode =
                  r.tubeCode === plan.tubeCode ||
                  (!tubeOpts.splitHormonesTube &&
                    ((r.tubeCode === 'SST_HORMONES' && plan.tubeCode === 'SST') ||
                      (r.tubeCode === 'SST' && plan.tubeCode === 'SST_HORMONES')));
                if (!compatibleCode) return false;
                if (maxTestsPerTube <= 0) return true;
                const refs = parseJsonSafe<SampleTubeTestRef[]>(r.testIdsJson, []);
                return Array.isArray(refs) && refs.length + plan.tests.length <= maxTestsPerTube;
              });

              if (mergeTarget) {
                const prevRefs = parseJsonSafe<SampleTubeTestRef[]>(mergeTarget.testIdsJson, []);
                const merged = [...(Array.isArray(prevRefs) ? prevRefs : []), ...plan.tests];
                const updated = await tx.sampleTube.update({
                  where: { id: mergeTarget.id },
                  data: { testIdsJson: JSON.stringify(merged) },
                });
                const idx = currentRows.findIndex((r: any) => r.id === mergeTarget.id);
                if (idx >= 0) currentRows[idx] = updated;
              } else {
                const alloc = await allocateUniqueBarcodeInTx(tx, sample.sampleNumber, maxSeq + 1, dbFormat);
                maxSeq = alloc.seq;
                const created = await tx.sampleTube.create({
                  data: {
                    sampleId: sample.id,
                    tubeSequence: alloc.seq,
                    barcode: alloc.barcode,
                    tubeCode: plan.tubeCode,
                    tubeLabel: plan.tubeLabel,
                    departmentName: plan.departmentName,
                    colorHex: plan.colorHex,
                    testIdsJson: JSON.stringify(plan.tests),
                    status: 'PENDING_DRAW',
                    isRecollection: false,
                    printCount: 0,
                  },
                });
                currentRows.push(created);
              }
            }

            return tx.sampleTube.findMany({
              where: { sampleId: sample.id },
              orderBy: { tubeSequence: 'asc' },
            });
          }, SQLITE_TX_OPTIONS),
        'tube-sync-new-tests'
      );

      return {
        sample,
        tubes: syncedRows.map((r: any) => formatTubeRow(r, sample.sampleNumber, settings.barcodeFormat)),
      };
    }
  }

  return {
    sample,
    tubes: existingTubes.map((r: any) => formatTubeRow(r, sample.sampleNumber, settings.barcodeFormat)),
  };
}

export async function createAliquotTubeSql(
  sampleIdOrNumber: string,
  input: {
    tubeCode?: string;
    departmentName?: string;
    notes?: string;
    parentTubeId?: string;
    tests?: SampleTubeTestRef[];
  } = {}
): Promise<SampleTubeDto | null> {
  const ensured = await ensureSampleTubesSql(sampleIdOrNumber, { syncNewTests: true });
  if (!ensured) return null;

  const client = await ensureDbReady();
  const settings = await getSettingsSql();
  const dbFormat = getEffectiveDbBarcodeFormat(settings.barcodeFormat);
  const actor = getAuditActor();

  const resolvedCode = (normalizeExplicitTubeType(input.tubeCode) || 'ALIQUOT') as TubeCode;
  const def = TUBE_DEFINITIONS[resolvedCode] || TUBE_DEFINITIONS.ALIQUOT;
  const parentTube = input.parentTubeId
    ? ensured.tubes.find((t) => t.id === input.parentTubeId)
    : undefined;
  const testsToAttach =
    Array.isArray(input.tests) && input.tests.length > 0
      ? input.tests
      : parentTube?.tests && parentTube.tests.length > 0
        ? parentTube.tests
        : [{ code: 'ALIQUOT', name: 'Extra / Aliquot Tube' }];

  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
        const existing = await tx.sampleTube.findMany({
          where: { sampleId: ensured.sample.id },
          select: { tubeSequence: true },
        });
        const maxSeq = existing.reduce((acc: number, r: any) => Math.max(acc, Number(r.tubeSequence || 0)), 0);
        const alloc = await allocateUniqueBarcodeInTx(tx, ensured.sample.sampleNumber, maxSeq + 1, dbFormat);

        const row = await tx.sampleTube.create({
          data: {
            sampleId: ensured.sample.id,
            tubeSequence: alloc.seq,
            barcode: alloc.barcode,
            tubeCode: def.code,
            tubeLabel: def.labelAr,
            departmentName: input.departmentName?.trim() || parentTube?.departmentName || def.departmentName,
            colorHex: def.colorHex,
            testIdsJson: JSON.stringify(testsToAttach),
            status: 'PENDING_DRAW',
            isRecollection: false,
            parentTubeId: parentTube?.id ?? null,
            notes: input.notes?.trim() || null,
            printCount: 0,
          },
        });

        await recordAuditLogInTx(tx, {
          action: 'TUBE_ALIQUOT_CREATE',
          entity: 'SAMPLE',
          entityId: ensured.sample.id,
          details: JSON.stringify({
            tubeId: row.id,
            barcode: row.barcode,
            tubeCode: row.tubeCode,
            parentTubeId: row.parentTubeId,
          }),
          userId: actor.userId,
          userName: actor.userName,
          ipAddress: actor.ipAddress,
        });

        return row;
      }, SQLITE_TX_OPTIONS),
    'tube-create-aliquot'
  );

  return formatTubeRow(created, ensured.sample.sampleNumber, settings.barcodeFormat);
}

export async function updateTubeStatusSql(
  tubeId: string,
  input: {
    action: 'COLLECT' | 'RECEIVE' | 'IN_ANALYSIS' | 'REJECT' | 'RESET' | 'NOTE';
    actorName?: string;
    rejectionReason?: string;
    notes?: string;
    createRecollection?: boolean;
  }
): Promise<{ tube: SampleTubeDto; recollectionTube?: SampleTubeDto | null } | null> {
  const client = await ensureDbReady();
  const settings = await getSettingsSql();
  const dbFormat = getEffectiveDbBarcodeFormat(settings.barcodeFormat);
  const auditActor = getAuditActor();
  const actorLabel = String(input.actorName || auditActor.userName || 'المختبر').trim();

  const existing = await withSqliteRetry(
    () =>
      client.sampleTube.findUnique({
        where: { id: tubeId },
        include: { sample: { select: { id: true, sampleNumber: true } } },
      }),
    'tube-find-by-id'
  );
  if (!existing) return null;

  const now = new Date();

  const result = await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
        const updateData: Record<string, any> = {};
        if (input.notes !== undefined) {
          updateData.notes = input.notes ? String(input.notes).trim() : null;
        }

        let recollectionRow: any = null;

        switch (input.action) {
          case 'COLLECT':
            updateData.status = 'COLLECTED';
            updateData.collectedAt = now;
            updateData.collectedBy = actorLabel;
            break;
          case 'RECEIVE':
            updateData.status = 'RECEIVED';
            if (!existing.collectedAt) {
              updateData.collectedAt = now;
              updateData.collectedBy = actorLabel;
            }
            updateData.receivedAt = now;
            updateData.receivedBy = actorLabel;
            break;
          case 'IN_ANALYSIS':
            updateData.status = 'IN_ANALYSIS';
            if (!existing.receivedAt) {
              updateData.receivedAt = now;
              updateData.receivedBy = actorLabel;
            }
            break;
          case 'REJECT': {
            // Re-read inside transaction to enforce strict idempotency under retries/double-clicks
            const freshTube = await tx.sampleTube.findUnique({ where: { id: tubeId } });
            if (freshTube && freshTube.status === 'REJECTED') {
              const existingRecoll = await tx.sampleTube.findFirst({
                where: { parentTubeId: freshTube.id },
                orderBy: { tubeSequence: 'desc' },
              });
              return { updatedRow: freshTube, recollectionRow: existingRecoll || null };
            }
            updateData.status = 'REJECTED';
            updateData.rejectedAt = now;
            updateData.rejectedBy = actorLabel;
            updateData.rejectionReason = String(input.rejectionReason || 'OTHER').trim();
            if (input.createRecollection !== false) {
              const alreadyRecoll = await tx.sampleTube.findFirst({
                where: { parentTubeId: existing.id, status: { not: 'REJECTED' } },
                orderBy: { tubeSequence: 'desc' },
              });
              if (alreadyRecoll) {
                recollectionRow = alreadyRecoll;
              } else {
                const allTubes = await tx.sampleTube.findMany({
                  where: { sampleId: existing.sampleId },
                  select: { tubeSequence: true },
                });
                const maxSeq = allTubes.reduce(
                  (acc: number, r: any) => Math.max(acc, Number(r.tubeSequence || 0)),
                  0
                );
                const alloc = await allocateUniqueBarcodeInTx(
                  tx,
                  existing.sample.sampleNumber,
                  maxSeq + 1,
                  dbFormat
                );
                recollectionRow = await tx.sampleTube.create({
                  data: {
                    sampleId: existing.sampleId,
                    tubeSequence: alloc.seq,
                    barcode: alloc.barcode,
                    tubeCode: existing.tubeCode,
                    tubeLabel: existing.tubeLabel,
                    departmentName: existing.departmentName,
                    colorHex: existing.colorHex,
                    testIdsJson: existing.testIdsJson,
                    status: 'PENDING_DRAW',
                    isRecollection: true,
                    parentTubeId: existing.id,
                    notes: `إعادة سحب بديلة للأنبوب ${existing.barcode} (${updateData.rejectionReason})`,
                    printCount: 0,
                  },
                });
              }
            }
            break;
          }
          case 'RESET':
            updateData.status = 'PENDING_DRAW';
            updateData.collectedAt = null;
            updateData.collectedBy = null;
            updateData.receivedAt = null;
            updateData.receivedBy = null;
            updateData.rejectedAt = null;
            updateData.rejectedBy = null;
            updateData.rejectionReason = null;
            break;
          case 'NOTE':
            break;
        }

        const updatedRow = await tx.sampleTube.update({
          where: { id: tubeId },
          data: updateData,
        });

        await recordAuditLogInTx(tx, {
          action: `TUBE_${input.action}`,
          entity: 'SAMPLE',
          entityId: existing.sampleId,
          details: JSON.stringify({
            tubeId: updatedRow.id,
            barcode: updatedRow.barcode,
            status: updatedRow.status,
            rejectionReason: updatedRow.rejectionReason,
            recollectionTubeId: recollectionRow?.id ?? null,
            recollectionBarcode: recollectionRow?.barcode ?? null,
          }),
          userId: auditActor.userId,
          userName: auditActor.userName,
          ipAddress: auditActor.ipAddress,
        });

        return { updatedRow, recollectionRow };
      }, SQLITE_TX_OPTIONS),
    'tube-update-status'
  );

  return {
    tube: formatTubeRow(result.updatedRow, existing.sample.sampleNumber, settings.barcodeFormat),
    recollectionTube: result.recollectionRow
      ? formatTubeRow(result.recollectionRow, existing.sample.sampleNumber, settings.barcodeFormat)
      : null,
  };
}

export async function collectAllSampleTubesSql(
  sampleIdOrNumber: string,
  actorName?: string
): Promise<SampleTubeDto[] | null> {
  const ensured = await ensureSampleTubesSql(sampleIdOrNumber, { syncNewTests: true });
  if (!ensured) return null;

  const client = await ensureDbReady();
  const settings = await getSettingsSql();
  const auditActor = getAuditActor();
  const actorLabel = String(actorName || auditActor.userName || 'فني السحب').trim();
  const now = new Date();

  const updatedRows = await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
        await tx.sampleTube.updateMany({
          where: {
            sampleId: ensured.sample.id,
            status: 'PENDING_DRAW',
          },
          data: {
            status: 'COLLECTED',
            collectedAt: now,
            collectedBy: actorLabel,
          },
        });

        await tx.sample.update({
          where: { id: ensured.sample.id },
          data: { collectionTime: now },
        });

        await recordAuditLogInTx(tx, {
          action: 'TUBE_COLLECT_ALL',
          entity: 'SAMPLE',
          entityId: ensured.sample.id,
          details: JSON.stringify({
            sampleNumber: ensured.sample.sampleNumber,
            collectedBy: actorLabel,
          }),
          userId: auditActor.userId,
          userName: auditActor.userName,
          ipAddress: auditActor.ipAddress,
        });

        return tx.sampleTube.findMany({
          where: { sampleId: ensured.sample.id },
          orderBy: { tubeSequence: 'asc' },
        });
      }, SQLITE_TX_OPTIONS),
    'tube-collect-all'
  );

  return updatedRows.map((r: any) =>
    formatTubeRow(r, ensured.sample.sampleNumber, settings.barcodeFormat)
  );
}

export async function markTubesPrintedSql(tubeIds: string[]): Promise<void> {
  const cleanIds = Array.from(new Set((tubeIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  if (cleanIds.length === 0) return;

  const client = await ensureDbReady();
  const now = new Date();

  await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
        await tx.sampleTube.updateMany({
          where: { id: { in: cleanIds } },
          data: {
            printCount: { increment: 1 },
            lastPrintedAt: now,
          },
        });
      }, SQLITE_TX_OPTIONS),
    'tube-mark-printed'
  );
}

export async function lookupTubeByBarcodeSql(rawBarcode: string): Promise<{
  matchedBy: 'EXACT_TUBE_BARCODE' | 'SAMPLE_NUMBER_FALLBACK';
  tube: SampleTubeDto | null;
  sample: any;
  allTubes: SampleTubeDto[];
} | null> {
  const parsed = parseTubeBarcode(rawBarcode);
  if (!parsed.normalized) return null;

  const client = await ensureDbReady();
  const settings = await getSettingsSql();

  // 1. Direct exact barcode match (with common prefix variants)
  const candidates = Array.from(
    new Set(
      [
        parsed.raw,
        parsed.normalized,
        parsed.sampleNumber && parsed.tubeSequence
          ? `${parsed.sampleNumber}-${parsed.tubeSequence}`
          : '',
        parsed.sampleNumber && parsed.tubeSequence
          ? `S${parsed.sampleNumber}-${parsed.tubeSequence}`
          : '',
        parsed.sampleNumber && parsed.tubeSequence
          ? `${parsed.sampleNumber}${String(parsed.tubeSequence).padStart(2, '0')}`
          : '',
      ].filter(Boolean)
    )
  );

  const directTube = await withSqliteRetry(
    () =>
      client.sampleTube.findFirst({
        where: { barcode: { in: candidates } },
        include: {
          sample: {
            include: {
              patient: true,
              tests: { include: { test: true } },
              tubes: { orderBy: { tubeSequence: 'asc' } },
            },
          },
        },
      }),
    'tube-lookup-direct'
  );

  if (directTube && directTube.sample && !directTube.sample.isDeleted) {
    const allTubes = (directTube.sample.tubes || []).map((t: any) =>
      formatTubeRow(t, directTube.sample.sampleNumber, settings.barcodeFormat)
    );
    return {
      matchedBy: 'EXACT_TUBE_BARCODE',
      tube: formatTubeRow(directTube, directTube.sample.sampleNumber, settings.barcodeFormat),
      sample: directTube.sample,
      allTubes,
    };
  }

  // 2. Fallback: sampleNumber extraction (handles legacy barcodes or compact numeric `104201`)
  let targetSampleNumber = parsed.sampleNumber;
  let targetSeq = parsed.tubeSequence;

  // Compact numeric fallback: e.g. `104201` -> try sample `1042` seq `1` if exact sample `104201` does not exist
  if (targetSampleNumber && !targetSeq && parsed.normalized.length >= 4 && /^\d+$/.test(parsed.normalized)) {
    const exactSample = await withSqliteRetry(
      () =>
        client.sample.findFirst({
          where: { sampleNumber: targetSampleNumber!, isDeleted: false },
          select: { id: true },
        }),
      'tube-lookup-check-sample'
    );
    if (!exactSample) {
      const possibleSampleNum = Number(parsed.normalized.slice(0, -2));
      const possibleSeq = Number(parsed.normalized.slice(-2));
      if (possibleSampleNum > 0 && possibleSeq >= 1 && possibleSeq <= 30) {
        targetSampleNumber = possibleSampleNum;
        targetSeq = possibleSeq;
      }
    }
  }

  if (!targetSampleNumber) return null;

  const ensured = await ensureSampleTubesSql(String(targetSampleNumber), { syncNewTests: true });
  if (!ensured) return null;

  const matchedTube =
    (targetSeq ? ensured.tubes.find((t) => t.tubeSequence === targetSeq) : null) ||
    ensured.tubes[0] ||
    null;

  return {
    matchedBy: 'SAMPLE_NUMBER_FALLBACK',
    tube: matchedTube,
    sample: ensured.sample,
    allTubes: ensured.tubes,
  };
}

export async function listPhlebotomyQueueSql(options: {
  dateFilter?: 'today' | 'week' | 'all';
  status?: 'PENDING' | 'COLLECTED' | 'ALL';
  query?: string;
  limit?: number;
} = {}): Promise<{
  items: Array<{
    sampleId: string;
    sampleNumber: number;
    createdAt: string;
    isUrgent: boolean;
    sampleStatus: string;
    patient: {
      id: string;
      name: string;
      age: number | null;
      ageMonths?: number | null;
      ageDays?: number | null;
      gender: string | null;
      phone: string | null;
    };
    tubes: SampleTubeDto[];
    pendingCount: number;
    collectedCount: number;
    receivedCount: number;
    rejectedCount: number;
  }>;
  stats: {
    totalSamples: number;
    pendingSamples: number;
    collectedSamples: number;
    totalPendingTubes: number;
    urgentPendingSamples: number;
  };
}> {
  const client = await ensureReadOnlyDbReady();
  const limit = Math.max(10, Math.min(200, Math.trunc(options.limit || 80)));
  const dateFilter = options.dateFilter || 'today';
  const statusFilter = options.status || 'ALL';
  const qRaw = String(options.query || '').trim();
  const q = qRaw.toLowerCase();

  let dateStart: Date | null = null;
  if (dateFilter === 'today') {
    dateStart = new Date();
    dateStart.setHours(0, 0, 0, 0);
  } else if (dateFilter === 'week') {
    dateStart = new Date();
    dateStart.setDate(dateStart.getDate() - 7);
    dateStart.setHours(0, 0, 0, 0);
  }

  // AUD-77: Push BOTH statusFilter and query INTO SQL before LIMIT, and NEVER write inside GET.
  const andClauses: any[] = [{ isDeleted: false }];
  if (dateStart) {
    andClauses.push({ createdAt: { gte: dateStart } });
  }
  if (statusFilter === 'PENDING') {
    const tubelessClause = dateStart
      ? { tubes: { none: {} } }
      : { tubes: { none: {} }, status: { in: ['RECEIVED', 'IN_PROGRESS', 'PENDING'] } };
    andClauses.push({
      OR: [{ tubes: { some: { status: 'PENDING_DRAW' } } }, tubelessClause],
    });
  } else if (statusFilter === 'COLLECTED') {
    andClauses.push({ tubes: { some: {} } });
    andClauses.push({ tubes: { none: { status: 'PENDING_DRAW' } } });
  }
  if (qRaw) {
    const numQ = /^\d+$/.test(qRaw) ? parseInt(qRaw, 10) : null;
    andClauses.push({
      OR: [
        { patient: { name: { contains: qRaw } } },
        { patient: { phone: { contains: qRaw } } },
        { tubes: { some: { barcode: { contains: qRaw } } } },
        ...(numQ !== null ? [{ sampleNumber: numQ }] : []),
      ],
    });
  }

  const statsDateClauseS = dateStart ? 'AND s."createdAt" >= ?' : '';
  const statsDateClausePs = dateStart ? 'AND ps."createdAt" >= ?' : '';
  const statsDateParams = dateStart ? [dateStart.getTime(), dateStart.getTime()] : [];

  const fetchAllTimeFastQueueIds = async (): Promise<string[] | null> => {
    if (dateStart || qRaw || statusFilter !== 'PENDING') return null;
    try {
      const idRows = await client.$queryRawUnsafe<Array<{ id: string }>>(
        `WITH cand_ids AS (
           SELECT DISTINCT "sampleId" AS id FROM "SampleTube" WHERE "status" = 'PENDING_DRAW'
           UNION
           SELECT s."id" AS id
           FROM "Sample" s INDEXED BY "Sample_pending_queue_idx"
           WHERE s."isDeleted" = 0
             AND s."status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')
             AND NOT EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id")
         )
         SELECT s."id" AS id
         FROM cand_ids c
         JOIN "Sample" s ON s."id" = c.id
         WHERE s."isDeleted" = 0
         ORDER BY s."isUrgent" DESC, s."createdAt" DESC
         LIMIT ?;`,
        limit
      );
      return (idRows || []).map((r) => String(r.id));
    } catch {
      return null;
    }
  };

  const fetchStatsRows = async () => {
    if (!dateStart) {
      // Inverted O(pending) stats for dateFilter='all' (avoids 1.24M correlated EXISTS scans on multi-GB DBs)
      const fastRows = await client
        .$queryRawUnsafe<
          Array<{
            totalSamples: number | bigint;
            samplesWithTubes: number | bigint;
            pendingTubeSamples: number | bigint;
            urgentPendingTubeSamples: number | bigint;
            tubelessPendingSamples: number | bigint;
            urgentTubelessSamples: number | bigint;
            totalPendingTubes: number | bigint;
          }>
        >(
          `WITH deleted_samples AS MATERIALIZED (
             SELECT "id" FROM "Sample" WHERE "isDeleted" = 1
           ),
           pending_tube_sids AS MATERIALIZED (
             SELECT DISTINCT pt."sampleId" AS sampleId
             FROM "SampleTube" pt
             WHERE pt."status" = 'PENDING_DRAW'
               AND pt."sampleId" NOT IN (SELECT "id" FROM deleted_samples)
           ),
           tubeless_pending AS MATERIALIZED (
             SELECT s."id", s."isUrgent"
             FROM "Sample" s INDEXED BY "Sample_pending_queue_idx"
             WHERE s."isDeleted" = 0
               AND s."status" IN ('RECEIVED', 'IN_PROGRESS', 'PENDING')
               AND NOT EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id")
           )
           SELECT
             (SELECT COUNT(*) FROM "Sample" WHERE "isDeleted" = 0) AS totalSamples,
             (SELECT COUNT(DISTINCT t."sampleId") FROM "SampleTube" t WHERE t."sampleId" NOT IN (SELECT "id" FROM deleted_samples)) AS samplesWithTubes,
             (SELECT COUNT(*) FROM pending_tube_sids) AS pendingTubeSamples,
             (SELECT COUNT(*) FROM pending_tube_sids pts JOIN "Sample" s ON s."id" = pts.sampleId WHERE s."isUrgent" = 1) AS urgentPendingTubeSamples,
             (SELECT COUNT(*) FROM tubeless_pending) AS tubelessPendingSamples,
             (SELECT COALESCE(SUM(CASE WHEN "isUrgent" = 1 THEN 1 ELSE 0 END), 0) FROM tubeless_pending) AS urgentTubelessSamples,
             (SELECT COUNT(*) FROM "SampleTube" pt WHERE pt."status" = 'PENDING_DRAW' AND pt."sampleId" NOT IN (SELECT "id" FROM deleted_samples)) AS totalPendingTubes;`
        )
        .catch(() => null);

      if (fastRows && fastRows[0]) {
        const fr = fastRows[0];
        const samplesWithTubes = Number(fr.samplesWithTubes || 0);
        const pendingTubeSamples = Number(fr.pendingTubeSamples || 0);
        const tubelessPendingSamples = Number(fr.tubelessPendingSamples || 0);
        return [
          {
            totalSamples: Number(fr.totalSamples || 0),
            pendingSamples: pendingTubeSamples + tubelessPendingSamples,
            collectedSamples: Math.max(0, samplesWithTubes - pendingTubeSamples),
            urgentPendingSamples:
              Number(fr.urgentPendingTubeSamples || 0) + Number(fr.urgentTubelessSamples || 0),
            totalPendingTubes: Number(fr.totalPendingTubes || 0),
          },
        ];
      }
    }

    return client.$queryRawUnsafe<
      Array<{
        totalSamples: number | bigint;
        pendingSamples: number | bigint;
        collectedSamples: number | bigint;
        urgentPendingSamples: number | bigint;
        totalPendingTubes: number | bigint;
      }>
    >(
      `SELECT
         COUNT(*) AS totalSamples,
         COALESCE(SUM(CASE
           WHEN EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id" AND t."status" = 'PENDING_DRAW')
             OR NOT EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id")
           THEN 1 ELSE 0 END), 0) AS pendingSamples,
         COALESCE(SUM(CASE
           WHEN EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id")
             AND NOT EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id" AND t."status" = 'PENDING_DRAW')
           THEN 1 ELSE 0 END), 0) AS collectedSamples,
         COALESCE(SUM(CASE
           WHEN s."isUrgent" = 1 AND (
             EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id" AND t."status" = 'PENDING_DRAW')
             OR NOT EXISTS (SELECT 1 FROM "SampleTube" t WHERE t."sampleId" = s."id")
           )
           THEN 1 ELSE 0 END), 0) AS urgentPendingSamples,
         COALESCE((
           SELECT COUNT(*)
           FROM "SampleTube" pt
           JOIN "Sample" ps ON ps."id" = pt."sampleId"
           WHERE ps."isDeleted" = 0
             AND pt."status" = 'PENDING_DRAW'
             ${statsDateClausePs}
         ), 0) AS totalPendingTubes
       FROM "Sample" s
       WHERE s."isDeleted" = 0
         ${statsDateClauseS};`,
      ...statsDateParams
    );
  };

  const [samples, statsRows, settings] = await Promise.all([
    withSqliteRetry(async () => {
      const fastIds = await fetchAllTimeFastQueueIds();
      if (fastIds !== null) {
        if (fastIds.length === 0) return [];
        return client.sample.findMany({
          where: { id: { in: fastIds } },
          include: {
            patient: true,
            tests: { include: { test: true } },
            tubes: { orderBy: { tubeSequence: 'asc' } },
          },
          orderBy: [{ isUrgent: 'desc' }, { createdAt: 'desc' }],
        });
      }
      return client.sample.findMany({
        where: { AND: andClauses },
        include: {
          patient: true,
          tests: { include: { test: true } },
          tubes: { orderBy: { tubeSequence: 'asc' } },
        },
        orderBy: [{ isUrgent: 'desc' }, { createdAt: 'desc' }],
        take: limit,
      });
    }, 'phlebotomy-list-samples'),
    withSqliteRetry(() => fetchStatsRows(), 'phlebotomy-queue-stats'),
    getSettingsSql(),
  ]);

  const items: Array<any> = [];

  for (const s of samples) {
    let tubes: SampleTubeDto[];
    if (s.tubes && s.tubes.length > 0) {
      tubes = s.tubes.map((t: any) => formatTubeRow(t, s.sampleNumber, settings.barcodeFormat));
    } else {
      // Read-only virtual fallback for any legacy/raw-seeded sample missing SampleTube rows (zero writes on GET)
      const localCatalog = new Map<string, any>();
      for (const st of s.tests || []) {
        if (st?.test?.id) localCatalog.set(String(st.test.id), st.test);
      }
      const inputs = buildClassifiableInputs(s.tests || [], localCatalog);
      const planned = partitionSampleTestsToTubes(
        inputs,
        resolveTubeClassificationOptionsFromSettings(settings)
      );
      const dbFormat = getEffectiveDbBarcodeFormat(settings.barcodeFormat);
      tubes = planned.map((plan, idx) =>
        formatTubeRow(
          {
            id: `virtual-${s.id}-${idx + 1}`,
            sampleId: s.id,
            tubeSequence: idx + 1,
            barcode: formatTubeBarcode(s.sampleNumber, idx + 1, dbFormat),
            tubeCode: plan.tubeCode,
            tubeLabel: plan.tubeLabel,
            departmentName: plan.departmentName,
            colorHex: plan.colorHex,
            testIdsJson: JSON.stringify(plan.tests),
            status: 'PENDING_DRAW',
            isRecollection: false,
            printCount: 0,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          },
          s.sampleNumber,
          settings.barcodeFormat
        )
      );
    }

    const pendingCount = tubes.filter((t) => t.status === 'PENDING_DRAW').length;
    const collectedCount = tubes.filter((t) => t.status === 'COLLECTED').length;
    const receivedCount = tubes.filter((t) => t.status === 'RECEIVED' || t.status === 'IN_ANALYSIS').length;
    const rejectedCount = tubes.filter((t) => t.status === 'REJECTED').length;

    if (q) {
      const pName = String(s.patient?.name || '').toLowerCase();
      const pPhone = String(s.patient?.phone || '').toLowerCase();
      const sNum = String(s.sampleNumber || '');
      const hasBarcode = tubes.some((t) => t.barcode.toLowerCase().includes(q));
      if (!pName.includes(q) && !pPhone.includes(q) && !sNum.includes(q) && !hasBarcode) {
        continue;
      }
    }

    items.push({
      sampleId: String(s.id),
      sampleNumber: Number(s.sampleNumber),
      createdAt: toIsoString(s.createdAt) || new Date().toISOString(),
      isUrgent: Boolean(s.isUrgent),
      sampleStatus: String(s.status || 'RECEIVED'),
      patient: {
        id: String(s.patient?.id || s.patientId),
        name: String(s.patient?.name || 'مريض غير محدد'),
        age: s.patient?.age ?? null,
        ageMonths: s.patient?.ageMonths ?? null,
        ageDays: s.patient?.ageDays ?? null,
        gender: s.patient?.gender ?? null,
        phone: s.patient?.phone ?? null,
      },
      tubes,
      pendingCount,
      collectedCount,
      receivedCount,
      rejectedCount,
    });
  }

  const statRow = statsRows?.[0];
  const stats = statRow
    ? {
        totalSamples: Number(statRow.totalSamples || 0),
        pendingSamples: Number(statRow.pendingSamples || 0),
        collectedSamples: Number(statRow.collectedSamples || 0),
        totalPendingTubes: Number(statRow.totalPendingTubes || 0),
        urgentPendingSamples: Number(statRow.urgentPendingSamples || 0),
      }
    : {
        totalSamples: items.length,
        pendingSamples: items.filter((i) => i.pendingCount > 0).length,
        collectedSamples: items.filter((i) => i.pendingCount === 0 && i.tubes.length > 0).length,
        totalPendingTubes: items.reduce((acc, i) => acc + i.pendingCount, 0),
        urgentPendingSamples: items.filter((i) => i.isUrgent && i.pendingCount > 0).length,
      };

  const filteredItems = items.filter((item) => {
    if (statusFilter === 'PENDING') return item.pendingCount > 0;
    if (statusFilter === 'COLLECTED') return item.pendingCount === 0 && item.tubes.length > 0;
    return true;
  });

  // Prioritize urgent pending first, then newest
  filteredItems.sort((a, b) => {
    const aUrg = a.isUrgent && a.pendingCount > 0 ? 1 : 0;
    const bUrg = b.isUrgent && b.pendingCount > 0 ? 1 : 0;
    if (aUrg !== bUrg) return bUrg - aUrg;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return { items: filteredItems, stats };
}
