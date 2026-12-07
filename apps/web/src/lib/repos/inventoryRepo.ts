import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import {
  recomputeDailyFinancialSummariesInTx,
  SYSTEM_KV_KEYS,
  toLocalDayString,
} from '../dbMigration';
import { getAuditActor } from '../auditContext';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import { recordAuditLogInTx } from './auditRepo';
import {
  bumpFinancialCacheVersion,
  clampLimit,
  clampPage,
  ensureDbReady,
  ensureReadOnlyDbReady,
  parseJsonSafe,
  toIsoString,
} from './dbMode';

export type InventoryAlertSeverity =
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'NEEDS_OPEN_PACK'
  | 'EXPIRED_OPEN_VIAL'
  | 'AUTO_OPENED_PACK';

export interface ReagentDeductionAlert {
  itemId: string;
  name: string;
  remainingQuantity: number;
  minStockLevel: number;
  unit: string;
  severity?: InventoryAlertSeverity;
  message?: string;
  openBalance?: number;
  sealedPacks?: number;
  consumptionUnit?: string;
}

export interface InventoryAlertsSummary {
  summary: {
    lowStockCount: number;
    expiredCount: number;
    expiringSoonCount: number;
    openVialExpiredCount: number;
    needsOpenPackCount: number;
    totalAlertsCount: number;
  };
  lowStock: any[];
  expired: any[];
  expiringSoon: any[];
  openVialExpired: any[];
  needsOpenPack: any[];
}

export type InventoryFinanceMode = 'NONE' | 'EXPENSE' | 'SUPPLIER_DEBT';

export type InventoryDispenseReason =
  | 'MANUAL_OUT'
  | 'QC'
  | 'CALIBRATION'
  | 'WASTE'
  | 'REPEAT_TEST'
  | 'EXPIRED_DISPOSAL'
  | 'ADJUSTMENT';

function roundQty(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 1000) / 1000;
}

function roundMoney(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function parseOptionalDate(v: unknown): Date | null {
  if (v === undefined || v === null || v === '') return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v : null;
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function currentActorLabel(): string {
  const actor = getAuditActor();
  return String(actor?.userName || actor?.userId || 'المختبر');
}

function defaultLotCode(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `LOT-${y}${m}${day}`;
}

async function allocateVoucherForInventoryInTx(tx: Prisma.TransactionClient): Promise<number> {
  const kvRows = await tx.$queryRawUnsafe<Array<{ valueJson: string }>>(
    'SELECT "valueJson" FROM "SystemKV" WHERE "key" = ? LIMIT 1;',
    SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER
  );
  const hasKv = Array.isArray(kvRows) && kvRows.length > 0 && kvRows[0]?.valueJson != null;
  const kvVal = hasKv ? Number(parseJsonSafe<number>(kvRows[0].valueJson, 0)) : NaN;

  let baseVoucher: number;
  if (hasKv && Number.isFinite(kvVal) && kvVal >= 1000) {
    baseVoucher = Math.trunc(kvVal);
  } else {
    const maxRows = await tx.$queryRawUnsafe<Array<{ maxV: number | bigint | null }>>(`
      SELECT MAX(v) AS maxV FROM (
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "FinancialTransaction"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "DebtRecord"
        UNION ALL
        SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "Expense"
      );
    `);
    const dbMax = Number(maxRows?.[0]?.maxV || 0);
    baseVoucher = Math.max(1000, dbMax, Number.isFinite(kvVal) ? Math.trunc(kvVal) : 0);
  }

  const nextVoucher = baseVoucher + 1;
  await tx.$executeRawUnsafe(
    `INSERT INTO "SystemKV" ("key", "valueJson", "updatedAt") VALUES (?, ?, ?)
     ON CONFLICT("key") DO UPDATE SET "valueJson" = excluded."valueJson", "updatedAt" = excluded."updatedAt";`,
    SYSTEM_KV_KEYS.COUNTER_LAST_VOUCHER_NUMBER,
    JSON.stringify(nextVoucher),
    Date.now()
  );
  return nextVoucher;
}

function sortLotsFefo<T extends { expiryDate?: Date | string | null; receivedDate?: Date | string | null }>(
  lots: T[]
): T[] {
  return [...lots].sort((a, b) => {
    const aExp = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.POSITIVE_INFINITY;
    const bExp = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.POSITIVE_INFINITY;
    if (aExp !== bExp) return aExp - bExp;
    const aRec = a.receivedDate ? new Date(a.receivedDate).getTime() : 0;
    const bRec = b.receivedDate ? new Date(b.receivedDate).getTime() : 0;
    return aRec - bRec;
  });
}

function isDateExpired(d: Date | string | null | undefined, nowMs = Date.now()): boolean {
  if (!d) return false;
  const ms = d instanceof Date ? d.getTime() : Date.parse(String(d));
  return Number.isFinite(ms) && ms <= nowMs;
}

function formatLotRow(l: any, nowMs = Date.now()): any {
  const expiryIso = toIsoString(l.expiryDate);
  const expired = isDateExpired(l.expiryDate, nowMs);
  const remainingPacks = roundQty(Number(l.remainingPacks ?? 0));
  const rawStatus = String(l.status || 'ACTIVE');
  const effectiveStatus =
    rawStatus === 'DISPOSED'
      ? 'DISPOSED'
      : remainingPacks <= 0
      ? 'DEPLETED'
      : expired
      ? 'EXPIRED'
      : 'ACTIVE';

  return {
    id: String(l.id),
    itemId: String(l.itemId),
    lotNumber: String(l.lotNumber || 'LOT'),
    expiryDate: expiryIso,
    receivedDate: toIsoString(l.receivedDate),
    initialPacks: roundQty(Number(l.initialPacks ?? 0)),
    remainingPacks,
    costPerPack: roundMoney(Number(l.costPerPack ?? 0)),
    supplier: l.supplier ?? null,
    status: effectiveStatus,
    rawStatus,
    isExpired: expired,
    notes: l.notes ?? null,
    createdAt: toIsoString(l.createdAt),
    ...(l.item
      ? {
          itemName: String(l.item.name || ''),
          itemUnit: String(l.item.unit || 'عبوة'),
          itemCategory: String(l.item.category || 'REAGENT'),
          testsPerPack: Number(l.item.testsPerPack ?? 1),
          consumptionUnit: String(l.item.consumptionUnit || 'فحص'),
          alertThresholdDays: Number(l.item.alertThresholdDays ?? 30),
        }
      : {}),
  };
}

function formatRecipeRow(r: any): any {
  const item = r.inventoryItem;
  const testsPerPack = Math.max(0.0001, Number(item?.testsPerPack ?? 1));
  const costPerUnit = Number(item?.costPerUnit ?? 0);
  const costPerConsumptionUnit = costPerUnit / testsPerPack;
  const quantityPerTest = Number(r.quantityPerTest ?? 1);
  return {
    id: String(r.id),
    testId: String(r.testId),
    inventoryItemId: String(r.inventoryItemId),
    quantityPerTest: roundQty(quantityPerTest),
    isOptional: Boolean(r.isOptional),
    notes: r.notes ?? null,
    createdAt: toIsoString(r.createdAt),
    lineCost: roundMoney(costPerConsumptionUnit * quantityPerTest),
    test: r.test
      ? {
          id: String(r.test.id),
          code: r.test.code ?? null,
          name: String(r.test.name || ''),
          arabicName: r.test.arabicName ?? null,
          category: String(r.test.category || 'General'),
          price: Number(r.test.price ?? 0),
          costEstimate: Number(r.test.costEstimate ?? 0),
        }
      : undefined,
    inventoryItem: item
      ? {
          id: String(item.id),
          name: String(item.name || ''),
          category: String(item.category || 'REAGENT'),
          unit: String(item.unit || 'عبوة'),
          consumptionUnit: String(item.consumptionUnit || 'فحص'),
          testsPerPack: roundQty(testsPerPack),
          quantity: roundQty(Number(item.quantity ?? 0)),
          openBalance: roundQty(Number(item.openBalance ?? 0)),
          costPerUnit: roundMoney(costPerUnit),
          costPerTest: roundMoney(costPerConsumptionUnit),
        }
      : undefined,
  };
}

function formatTransactionRow(t: any): any {
  return {
    id: String(t.id),
    itemId: String(t.itemId),
    type: String(t.type),
    reason: t.reason ?? null,
    quantity: roundQty(Number(t.quantity ?? 0)),
    unitCost: roundMoney(Number(t.unitCost ?? 0)),
    totalCost: roundMoney(Number(t.quantity ?? 0) * Number(t.unitCost ?? 0)),
    notes: t.notes ?? null,
    lotId: t.lotId ?? null,
    performedBy: t.performedBy ?? null,
    sampleId: t.sampleId ?? null,
    relatedSampleTestId: t.relatedSampleTestId ?? null,
    date: toIsoString(t.date ?? t.createdAt),
    ...(t.item
      ? {
          itemName: String(t.item.name || ''),
          itemUnit: String(t.item.unit || 'عبوة'),
          consumptionUnit: String(t.item.consumptionUnit || 'فحص'),
          itemCategory: String(t.item.category || 'REAGENT'),
        }
      : {}),
  };
}

function formatInventoryItem(row: any, nowMs = Date.now()): any {
  const minStockLevel = Number(row.reorderThreshold ?? row.minStockLevel ?? 5);
  const openVialDays = row.openVialDays != null ? Number(row.openVialDays) : null;
  const supplierName = row.supplier ?? row.supplierName ?? null;
  const testsPerPack = Math.max(0.0001, Number(row.testsPerPack ?? 1));
  const consumptionUnit = String(row.consumptionUnit || (testsPerPack > 1 ? 'فحص' : row.unit || 'فحص'));
  const quantity = roundQty(Number(row.quantity ?? 0));
  const openBalance = roundQty(Math.max(0, Number(row.openBalance ?? 0)));
  const costPerUnit = roundMoney(Number(row.costPerUnit ?? 0));
  const costPerTest = roundMoney(costPerUnit / testsPerPack);
  const alertThresholdDays = Math.max(1, Number(row.alertThresholdDays ?? 30));
  const thresholdMs = alertThresholdDays * 86_400_000;

  const formattedLots = Array.isArray(row.lots)
    ? sortLotsFefo(row.lots).map((l: any) => formatLotRow(l, nowMs))
    : [];

  const lotsWithStock = formattedLots.filter(
    (l: any) => l.rawStatus !== 'DISPOSED' && l.remainingPacks > 0
  );
  const validLots = lotsWithStock.filter((l: any) => !l.isExpired);
  const expiredLots = lotsWithStock.filter((l: any) => l.isExpired);
  const expiringSoonLots = validLots.filter((l: any) => {
    if (!l.expiryDate) return false;
    const ms = Date.parse(l.expiryDate);
    return Number.isFinite(ms) && ms > nowMs && ms <= nowMs + thresholdMs;
  });

  const nearestLotWithExpiry =
    validLots.find((l: any) => l.expiryDate) ||
    lotsWithStock.find((l: any) => l.expiryDate) ||
    null;
  const effectiveExpiryIso = nearestLotWithExpiry?.expiryDate || toIsoString(row.expiryDate);
  const effectiveLotNumber =
    nearestLotWithExpiry?.lotNumber || row.lotNumber || null;

  const isExpired =
    expiredLots.length > 0 ||
    (lotsWithStock.length === 0 &&
      quantity > 0 &&
      isDateExpired(row.expiryDate, nowMs));

  const isExpiringSoon =
    expiringSoonLots.length > 0 ||
    (!isExpired &&
      Boolean(effectiveExpiryIso) &&
      Date.parse(effectiveExpiryIso!) > nowMs &&
      Date.parse(effectiveExpiryIso!) <= nowMs + thresholdMs);

  const stabilityExpiryIso = toIsoString(row.calculatedStabilityExpiry);
  const isOpenVialExpired = Boolean(
    openBalance > 0 && stabilityExpiryIso && Date.parse(stabilityExpiryIso) <= nowMs
  );
  const isLowStock = quantity <= minStockLevel;
  const isOpenPackEmpty = testsPerPack > 1 && openBalance <= 0 && quantity > 0;
  const totalAvailableUnits = roundQty(quantity * testsPerPack + openBalance);

  const linkedRecipes = Array.isArray(row.recipes)
    ? row.recipes.map((r: any) => ({
        id: String(r.id),
        testId: String(r.testId),
        testCode: r.test?.code ?? null,
        testName: r.test?.name ?? '',
        quantityPerTest: roundQty(Number(r.quantityPerTest ?? 1)),
        isOptional: Boolean(r.isOptional),
      }))
    : [];

  return {
    id: String(row.id),
    catalogCode: row.catalogCode ?? null,
    code: row.catalogCode ?? row.code ?? null,
    name: String(row.name || ''),
    category: String(row.category || 'REAGENT'),
    unit: String(row.unit || 'عبوة'),
    consumptionUnit,
    testsPerPack: roundQty(testsPerPack),
    quantity,
    sealedPacks: quantity,
    openBalance,
    totalAvailableUnits,
    activeLotNumber: row.activeLotNumber ?? null,
    autoOpenPack: Boolean(row.autoOpenPack),
    reorderThreshold: minStockLevel,
    minStockLevel,
    expiryDate: effectiveExpiryIso,
    nearestExpiryDate: effectiveExpiryIso,
    receivedDate: toIsoString(row.receivedDate),
    createdAt: toIsoString(row.receivedDate ?? row.createdAt) || new Date().toISOString(),
    openVialDays,
    onBoardStabilityDays: openVialDays,
    openedAt: toIsoString(row.openedAt),
    alertThresholdDays,
    storageCondition: row.storageCondition ?? '2-8°C',
    supplier: supplierName,
    supplierName,
    costPerUnit,
    costPerTest,
    lotNumber: effectiveLotNumber,
    isActive: row.isActive !== false,
    calculatedStabilityExpiry: stabilityExpiryIso,
    isLowStock,
    isExpired,
    isExpiringSoon,
    isOpenVialExpired,
    isOpenPackEmpty,
    activeLotsCount: validLots.length,
    expiredLotsCount: expiredLots.length,
    expiringSoonLotsCount: expiringSoonLots.length,
    lots: formattedLots,
    recipesCount: linkedRecipes.length,
    linkedTests: linkedRecipes,
    transactions: Array.isArray(row.transactions)
      ? row.transactions.map(formatTransactionRow)
      : [],
  };
}

/**
 * Recomputes InventoryItem.quantity, nearest expiryDate, and lotNumber from active non-disposed lots.
 */
async function syncItemSummaryFromLotsInTx(
  tx: Prisma.TransactionClient,
  itemId: string
): Promise<{ totalPacks: number; nearestExpiry: Date | null; nearestLotNumber: string | null }> {
  const lots = await tx.inventoryLot.findMany({
    where: {
      itemId,
      status: { not: 'DISPOSED' },
    },
  });

  const nowMs = Date.now();
  let totalPacks = 0;
  const activeWithStock: typeof lots = [];

  for (const lot of lots) {
    const rem = roundQty(Math.max(0, Number(lot.remainingPacks || 0)));
    if (rem <= 0) {
      if (lot.status === 'ACTIVE') {
        await tx.inventoryLot.update({
          where: { id: lot.id },
          data: { status: 'DEPLETED', remainingPacks: 0 },
        });
      }
      continue;
    }
    const expired = isDateExpired(lot.expiryDate, nowMs);
    if (!expired) {
      totalPacks += rem;
    }
    activeWithStock.push(lot);
  }

  const sorted = sortLotsFefo(activeWithStock);
  const validNearest = sorted.find((l) => !isDateExpired(l.expiryDate, nowMs)) || sorted[0] || null;
  const nearestExpiry = validNearest?.expiryDate ?? null;
  const nearestLotNumber = validNearest?.lotNumber ?? null;

  await tx.inventoryItem.update({
    where: { id: itemId },
    data: {
      quantity: roundQty(totalPacks),
      ...(nearestExpiry !== null || lots.length > 0 ? { expiryDate: nearestExpiry } : {}),
      ...(nearestLotNumber !== null ? { lotNumber: nearestLotNumber } : {}),
    },
  });

  return { totalPacks: roundQty(totalPacks), nearestExpiry, nearestLotNumber };
}

async function postPurchaseFinanceInTx(
  tx: Prisma.TransactionClient,
  params: {
    financeMode: InventoryFinanceMode;
    amount: number;
    itemName: string;
    packs: number;
    unit: string;
    lotNumber: string;
    supplier?: string | null;
    paymentMethod?: string;
    dateObj: Date;
  }
): Promise<{ touchedDay?: string; voucherNumber?: number }> {
  if (params.financeMode === 'NONE' || !Number.isFinite(params.amount) || params.amount <= 0) {
    return {};
  }

  const voucherNumber = await allocateVoucherForInventoryInTx(tx);
  const paymentMethod = String(params.paymentMethod || 'نقداً');
  const desc = `شراء كاشف/مستلزم: ${params.itemName} (${params.packs} ${params.unit} - دفعة ${params.lotNumber})`;

  if (params.financeMode === 'EXPENSE') {
    const expId = `exp-inv-${crypto.randomUUID()}`;
    await tx.expense.create({
      data: {
        id: expId,
        voucherNumber,
        description: desc,
        amount: roundMoney(params.amount),
        category: 'كواشف ومواد',
        paymentMethod,
        staffName: currentActorLabel(),
        date: params.dateObj,
        createdAt: params.dateObj,
      },
    });
    await tx.financialTransaction.create({
      data: {
        id: `ft-exp-${expId}`,
        voucherNumber,
        type: 'EXPENSE',
        category: 'كواشف ومواد',
        amount: roundMoney(params.amount),
        paymentMethod,
        description: desc,
        notes: `سند صرف كواشف #${voucherNumber}`,
        createdAt: params.dateObj,
      },
    });
    return { touchedDay: toLocalDayString(params.dateObj), voucherNumber };
  }

  if (params.financeMode === 'SUPPLIER_DEBT') {
    const supplierName = String(params.supplier || '').trim() || 'مورد كواشف ومستلزمات';
    let debtor = await tx.debtor.findFirst({
      where: {
        type: 'SUPPLIER',
        name: supplierName,
      },
    });
    if (!debtor) {
      debtor = await tx.debtor.create({
        data: {
          id: `debtor-sup-${crypto.randomUUID()}`,
          name: supplierName,
          type: 'SUPPLIER',
          notes: 'مورد كواشف ومستلزمات مخبرية',
        },
      });
    }
    await tx.debtRecord.create({
      data: {
        debtorId: debtor.id,
        type: 'DEBT',
        amount: roundMoney(params.amount),
        paymentMethod: 'آجل',
        voucherNumber,
        notes: desc,
        createdAt: params.dateObj,
      },
    });
    return { voucherNumber };
  }

  return {};
}

async function fetchHydratedInventoryItemInTx(tx: Prisma.TransactionClient, id: string) {
  return tx.inventoryItem.findUniqueOrThrow({
    where: { id },
    include: {
      lots: { orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }] },
      recipes: {
        include: {
          test: { select: { id: true, code: true, name: true, arabicName: true, category: true, price: true } },
        },
      },
      transactions: { orderBy: { date: 'desc' }, take: 25 },
    },
  });
}

export async function listInventoryItemsSql(
  options: { includeInactive?: boolean } = {}
): Promise<any[]> {
  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.inventoryItem.findMany({
        ...(options.includeInactive ? {} : { where: { isActive: true } }),
        include: {
          lots: { orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }] },
          recipes: {
            include: {
              test: { select: { id: true, code: true, name: true, arabicName: true, category: true, price: true } },
            },
          },
          transactions: {
            orderBy: { date: 'desc' },
            take: 25,
          },
        },
        orderBy: [{ name: 'asc' }],
      }),
    'inventory-list'
  );

  const nowMs = Date.now();
  return rows.map((r) => formatInventoryItem(r, nowMs));
}

export async function getInventoryAlertsSql(): Promise<InventoryAlertsSummary> {
  // AUD-76: Lightweight read-only alerts query decoupled from listInventoryItemsSql
  // (loads ONLY active InventoryItems + active non-disposed lots with stock; skips 25 transactions & recipes per item).
  const client = await ensureReadOnlyDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.inventoryItem.findMany({
        where: { isActive: true },
        include: {
          lots: {
            where: {
              status: { not: 'DISPOSED' },
              remainingPacks: { gt: 0 },
            },
            orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
          },
        },
        orderBy: [{ name: 'asc' }],
      }),
    'inventory-alerts-light'
  );

  const nowMs = Date.now();
  const items = rows.map((r) => formatInventoryItem(r, nowMs));
  const lowStock: any[] = [];
  const expired: any[] = [];
  const expiringSoon: any[] = [];
  const openVialExpired: any[] = [];
  const needsOpenPack: any[] = [];

  for (const item of items) {
    if (item.isActive === false) continue;
    if (item.isLowStock) lowStock.push(item);
    if (item.isExpired) expired.push(item);
    if (item.isExpiringSoon) expiringSoon.push(item);
    if (item.isOpenVialExpired) openVialExpired.push(item);
    if (item.isOpenPackEmpty) needsOpenPack.push(item);
  }

  const distinctIds = new Set([
    ...lowStock.map((i) => i.id),
    ...expired.map((i) => i.id),
    ...expiringSoon.map((i) => i.id),
    ...openVialExpired.map((i) => i.id),
    ...needsOpenPack.map((i) => i.id),
  ]);

  return {
    summary: {
      lowStockCount: lowStock.length,
      expiredCount: expired.length,
      expiringSoonCount: expiringSoon.length,
      openVialExpiredCount: openVialExpired.length,
      needsOpenPackCount: needsOpenPack.length,
      totalAlertsCount: distinctIds.size,
    },
    lowStock,
    expired,
    expiringSoon,
    openVialExpired,
    needsOpenPack,
  };
}

export async function addInventoryItemSql(data: Record<string, any>): Promise<any> {
  const name = String(data?.name || '').trim();
  if (!name) throw new Error('اسم المادة أو الكاشف مطلوب');

  const category = String(data.category || 'REAGENT').trim().toUpperCase();
  const unit = String(data.unit || (category === 'CONSUMABLE' ? 'قطعة' : 'عبوة')).trim() || 'عبوة';
  const rawTestsPerPack = Number(data.testsPerPack ?? 1);
  const testsPerPack = Number.isFinite(rawTestsPerPack) && rawTestsPerPack > 0 ? roundQty(rawTestsPerPack) : 1;
  const consumptionUnit =
    String(data.consumptionUnit || (testsPerPack > 1 ? 'فحص' : unit)).trim() || 'فحص';
  const initialQuantity = Math.max(0, roundQty(Number(data.quantity ?? 0)));
  const initialOpenBalance = Math.max(0, roundQty(Number(data.openBalance ?? 0)));
  const reorderThreshold = Math.max(0, roundQty(Number(data.reorderThreshold ?? data.minStockLevel ?? 5)));
  const costPerUnit = Math.max(0, roundMoney(Number(data.costPerUnit ?? 0)));
  const openVialDays =
    data.openVialDays != null && data.openVialDays !== ''
      ? Math.max(1, Math.trunc(Number(data.openVialDays)))
      : data.onBoardStabilityDays != null && data.onBoardStabilityDays !== ''
      ? Math.max(1, Math.trunc(Number(data.onBoardStabilityDays)))
      : null;
  const alertThresholdDays = Math.max(1, Math.trunc(Number(data.alertThresholdDays ?? 30)));
  const expiryDate = parseOptionalDate(data.expiryDate);
  const receivedDate = parseOptionalDate(data.receivedDate) ?? new Date();
  const lotNumber = String(data.lotNumber || '').trim() || defaultLotCode();
  const supplier = data.supplier ?? data.supplierName ?? null;
  const catalogCode = data.catalogCode ?? data.code ?? null;
  const financeMode: InventoryFinanceMode =
    data.financeMode === 'EXPENSE' || data.financeMode === 'SUPPLIER_DEBT' ? data.financeMode : 'NONE';
  const autoOpenPack = Boolean(data.autoOpenPack);
  const openFirstPack = Boolean(data.openFirstPack) && initialQuantity >= 1 && testsPerPack > 1;

  const client = await ensureDbReady();
  let touchedFinancialDay: string | undefined;

  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const itemId = data.id ? String(data.id) : `inv-${crypto.randomUUID()}`;
        const now = new Date();
        const item = await tx.inventoryItem.create({
          data: {
            id: itemId,
            catalogCode: catalogCode ? String(catalogCode).trim() : null,
            name,
            category,
            unit,
            consumptionUnit,
            testsPerPack,
            quantity: initialQuantity,
            openBalance: initialOpenBalance,
            activeLotNumber: initialOpenBalance > 0 ? lotNumber : null,
            autoOpenPack,
            reorderThreshold,
            expiryDate,
            receivedDate,
            openVialDays,
            openedAt: parseOptionalDate(data.openedAt),
            alertThresholdDays,
            storageCondition: data.storageCondition ?? '2-8°C',
            supplier: supplier ? String(supplier).trim() : null,
            costPerUnit,
            lotNumber,
            isActive: data.isActive !== false,
            calculatedStabilityExpiry: parseOptionalDate(data.calculatedStabilityExpiry),
          },
        });

        let createdLotId: string | null = null;
        if (initialQuantity > 0) {
          const lot = await tx.inventoryLot.create({
            data: {
              id: `lot-${crypto.randomUUID()}`,
              itemId: item.id,
              lotNumber,
              expiryDate,
              receivedDate,
              initialPacks: initialQuantity,
              remainingPacks: initialQuantity,
              costPerPack: costPerUnit,
              supplier: supplier ? String(supplier).trim() : null,
              status: isDateExpired(expiryDate, now.getTime()) ? 'EXPIRED' : 'ACTIVE',
              notes: 'رصيد افتتاحي',
            },
          });
          createdLotId = lot.id;

          await tx.inventoryTransaction.create({
            data: {
              itemId: item.id,
              lotId: lot.id,
              type: 'IN',
              reason: 'PURCHASE',
              quantity: initialQuantity,
              unitCost: costPerUnit,
              performedBy: currentActorLabel(),
              notes: `إدخال رصيد افتتاحي (${initialQuantity} ${unit} - دفعة ${lotNumber})`,
              date: receivedDate,
            },
          });

          const finRes = await postPurchaseFinanceInTx(tx, {
            financeMode,
            amount: initialQuantity * costPerUnit,
            itemName: name,
            packs: initialQuantity,
            unit,
            lotNumber,
            supplier,
            paymentMethod: data.paymentMethod,
            dateObj: receivedDate,
          });
          if (finRes.touchedDay) touchedFinancialDay = finRes.touchedDay;

          if (openFirstPack && !isDateExpired(expiryDate, now.getTime())) {
            const remPacks = roundQty(initialQuantity - 1);
            await tx.inventoryLot.update({
              where: { id: lot.id },
              data: {
                remainingPacks: remPacks,
                status: remPacks <= 0 ? 'DEPLETED' : 'ACTIVE',
              },
            });
            const stabExpiry =
              openVialDays && openVialDays > 0
                ? new Date(now.getTime() + openVialDays * 86_400_000)
                : null;
            await tx.inventoryItem.update({
              where: { id: item.id },
              data: {
                quantity: remPacks,
                openBalance: roundQty(initialOpenBalance + testsPerPack),
                openedAt: now,
                activeLotNumber: lotNumber,
                calculatedStabilityExpiry: stabExpiry,
              },
            });
            await tx.inventoryTransaction.create({
              data: {
                itemId: item.id,
                lotId: lot.id,
                type: 'OPEN_PACK',
                reason: 'OPEN_PACK',
                quantity: testsPerPack,
                unitCost: roundMoney(costPerUnit / testsPerPack),
                performedBy: currentActorLabel(),
                notes: `فتح عبوة أولى تلقائياً (${testsPerPack} ${consumptionUnit} - دفعة ${lotNumber})`,
                date: now,
              },
            });
          } else {
            await syncItemSummaryFromLotsInTx(tx, item.id);
          }
        }

        // Link explicitly selected tests OR auto-link by catalogCode if matching a TestCatalog entry
        const linkedTestsInput: Array<{ testId: string; quantityPerTest?: number; isOptional?: boolean }> =
          Array.isArray(data.linkedTests) ? data.linkedTests : [];
        if (linkedTestsInput.length > 0) {
          for (const lt of linkedTestsInput) {
            if (!lt?.testId) continue;
            const qty = Number(lt.quantityPerTest ?? 1);
            await tx.testReagentRecipe.upsert({
              where: { testId_inventoryItemId: { testId: String(lt.testId), inventoryItemId: item.id } },
              create: {
                id: `rec-${crypto.randomUUID()}`,
                testId: String(lt.testId),
                inventoryItemId: item.id,
                quantityPerTest: Number.isFinite(qty) && qty > 0 ? roundQty(qty) : 1,
                isOptional: Boolean(lt.isOptional),
              },
              update: {
                quantityPerTest: Number.isFinite(qty) && qty > 0 ? roundQty(qty) : 1,
                isOptional: Boolean(lt.isOptional),
              },
            });
          }
        } else if (catalogCode && data.autoLinkByCode !== false) {
          const cleanCode = String(catalogCode).trim().toUpperCase();
          if (cleanCode) {
            const matchedTests = await tx.testCatalog.findMany({
              where: { active: true, code: { not: null } },
              select: { id: true, code: true },
            });
            const exact = matchedTests.find(
              (t) => String(t.code || '').trim().toUpperCase() === cleanCode
            );
            if (exact) {
              await tx.testReagentRecipe.upsert({
                where: { testId_inventoryItemId: { testId: exact.id, inventoryItemId: item.id } },
                create: {
                  id: `rec-${crypto.randomUUID()}`,
                  testId: exact.id,
                  inventoryItemId: item.id,
                  quantityPerTest: 1,
                },
                update: {},
              });
            }
          }
        }

        if (touchedFinancialDay) {
          await recomputeDailyFinancialSummariesInTx(tx, [touchedFinancialDay]);
        }

        await recordAuditLogInTx(tx, {
          action: 'CREATE',
          entity: 'INVENTORY',
          entityId: item.id,
          details: `إضافة صنف مخزني: ${name} (${initialQuantity} ${unit} × ${testsPerPack} ${consumptionUnit}${createdLotId ? ` - دفعة ${lotNumber}` : ''})`,
        });

        return fetchHydratedInventoryItemInTx(tx, item.id);
      }, SQLITE_TX_OPTIONS),
    'inventory-create'
  );

  if (touchedFinancialDay) {
    bumpFinancialCacheVersion();
  }

  return formatInventoryItem(created);
}

export async function receiveInventoryLotSql(
  itemId: string,
  data: {
    packs: number;
    lotNumber?: string;
    expiryDate?: string | Date | null;
    receivedDate?: string | Date | null;
    costPerPack?: number;
    supplier?: string | null;
    notes?: string | null;
    financeMode?: InventoryFinanceMode;
    paymentMethod?: string;
  }
): Promise<any> {
  const packs = roundQty(Number(data?.packs || 0));
  if (!Number.isFinite(packs) || packs <= 0) {
    throw new Error('يرجى إدخال كمية عبوات صالحة أكبر من صفر');
  }

  const client = await ensureDbReady();
  const receivedDate = parseOptionalDate(data.receivedDate) ?? new Date();
  const expiryDate = parseOptionalDate(data.expiryDate);
  const lotNumber = String(data.lotNumber || '').trim() || defaultLotCode();
  const financeMode: InventoryFinanceMode =
    data.financeMode === 'EXPENSE' || data.financeMode === 'SUPPLIER_DEBT' ? data.financeMode : 'NONE';
  let touchedFinancialDay: string | undefined;

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const item = await tx.inventoryItem.findUnique({ where: { id: String(itemId) } });
        if (!item) throw new Error('الصنف المخزني غير موجود');

        const costPerPack =
          data.costPerPack !== undefined && data.costPerPack !== null && Number.isFinite(Number(data.costPerPack))
            ? Math.max(0, roundMoney(Number(data.costPerPack)))
            : roundMoney(Number(item.costPerUnit || 0));
        const supplier =
          data.supplier !== undefined && String(data.supplier || '').trim()
            ? String(data.supplier).trim()
            : item.supplier;

        const lot = await tx.inventoryLot.create({
          data: {
            id: `lot-${crypto.randomUUID()}`,
            itemId: item.id,
            lotNumber,
            expiryDate,
            receivedDate,
            initialPacks: packs,
            remainingPacks: packs,
            costPerPack,
            supplier,
            status: isDateExpired(expiryDate, Date.now()) ? 'EXPIRED' : 'ACTIVE',
            notes: data.notes ? String(data.notes).trim() : null,
          },
        });

        await tx.inventoryItem.update({
          where: { id: item.id },
          data: {
            ...(costPerPack > 0 ? { costPerUnit: costPerPack } : {}),
            ...(supplier ? { supplier } : {}),
            receivedDate,
          },
        });

        await syncItemSummaryFromLotsInTx(tx, item.id);

        await tx.inventoryTransaction.create({
          data: {
            itemId: item.id,
            lotId: lot.id,
            type: 'IN',
            reason: 'PURCHASE',
            quantity: packs,
            unitCost: costPerPack,
            performedBy: currentActorLabel(),
            notes:
              data.notes?.trim() ||
              `توريد دفعة جديدة (${packs} ${item.unit} - دفعة ${lotNumber})`,
            date: receivedDate,
          },
        });

        const finRes = await postPurchaseFinanceInTx(tx, {
          financeMode,
          amount: packs * costPerPack,
          itemName: item.name,
          packs,
          unit: item.unit,
          lotNumber,
          supplier,
          paymentMethod: data.paymentMethod,
          dateObj: receivedDate,
        });
        if (finRes.touchedDay) {
          touchedFinancialDay = finRes.touchedDay;
          await recomputeDailyFinancialSummariesInTx(tx, [finRes.touchedDay]);
        }

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: item.id,
          details: `توريد دفعة ${lotNumber} للصنف ${item.name} (+${packs} ${item.unit})${finRes.voucherNumber ? ` - سند #${finRes.voucherNumber}` : ''}`,
        });

        return fetchHydratedInventoryItemInTx(tx, item.id);
      }, SQLITE_TX_OPTIONS),
    'inventory-receive-lot'
  );

  if (touchedFinancialDay) {
    bumpFinancialCacheVersion();
  }

  return formatInventoryItem(updated);
}

export async function openInventoryVialSql(
  id: string,
  options: {
    lotId?: string;
    packsToOpen?: number;
    discardPreviousOpen?: boolean;
    notes?: string;
  } = {}
): Promise<any> {
  const packsToOpen = Math.max(1, Math.trunc(Number(options.packsToOpen ?? 1)));
  const client = await ensureDbReady();

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.inventoryItem.findUnique({
          where: { id: String(id) },
          include: { lots: true },
        });
        if (!existing) throw new Error('الصنف المخزني غير موجود');

        const now = new Date();
        const nowMs = now.getTime();
        const testsPerPack = Math.max(0.0001, Number(existing.testsPerPack ?? 1));
        const costPerTest = roundMoney(Number(existing.costPerUnit ?? 0) / testsPerPack);

        const nonDisposedLots = sortLotsFefo(
          (existing.lots || []).filter((l) => l.status !== 'DISPOSED' && Number(l.remainingPacks || 0) > 0)
        );
        const validLots = nonDisposedLots.filter((l) => !isDateExpired(l.expiryDate, nowMs));

        let chosenLot: (typeof nonDisposedLots)[number] | null = null;
        if (options.lotId) {
          const found = nonDisposedLots.find((l) => l.id === options.lotId);
          if (!found) throw new Error('الدفعة المحددة غير موجودة أو نفد رصيدها');
          if (isDateExpired(found.expiryDate, nowMs)) {
            throw new Error(`لا يمكن فتح الدفعة (${found.lotNumber}) لأنها منتهية الصلاحية!`);
          }
          if (Number(found.remainingPacks) < packsToOpen) {
            throw new Error(`رصيد الدفعة (${found.lotNumber}) لا يكفي لفتح ${packsToOpen} عبوة`);
          }
          chosenLot = found;
        } else if (validLots.length > 0) {
          chosenLot = validLots.find((l) => Number(l.remainingPacks) >= packsToOpen) || validLots[0];
        } else if (nonDisposedLots.length > 0) {
          throw new Error('جميع الدفعات المتبقية من هذا الصنف منتهية الصلاحية — يرجى إتلافها وتوريد دفعة صالحة');
        }

        const prevOpen = roundQty(Math.max(0, Number(existing.openBalance ?? 0)));
        if (options.discardPreviousOpen && prevOpen > 0) {
          await tx.inventoryTransaction.create({
            data: {
              itemId: existing.id,
              type: 'OUT',
              reason: 'WASTE',
              quantity: prevOpen,
              unitCost: costPerTest,
              performedBy: currentActorLabel(),
              notes: `إتلاف المتبقي من العبوة المفتوحة السابقة (${prevOpen} ${existing.consumptionUnit}) قبل فتح عبوة جديدة`,
              date: now,
            },
          });
        }

        let actualOpenedPacks = packsToOpen;
        let usedLotId: string | null = null;
        let usedLotNumber: string | null = existing.lotNumber ?? null;
        let lotCostPerTest = costPerTest;

        if (chosenLot) {
          actualOpenedPacks = Math.min(packsToOpen, Number(chosenLot.remainingPacks));
          const rem = roundQty(Math.max(0, Number(chosenLot.remainingPacks) - actualOpenedPacks));
          await tx.inventoryLot.update({
            where: { id: chosenLot.id },
            data: {
              remainingPacks: rem,
              status: rem <= 0 ? 'DEPLETED' : 'ACTIVE',
            },
          });
          usedLotId = chosenLot.id;
          usedLotNumber = chosenLot.lotNumber;
          if (Number(chosenLot.costPerPack || 0) > 0) {
            lotCostPerTest = roundMoney(Number(chosenLot.costPerPack) / testsPerPack);
          }
        } else {
          // Legacy item with no lots
          if (Number(existing.quantity || 0) < packsToOpen) {
            throw new Error('لا توجد عبوات مغلقة متاحة في المخزن لفتحها');
          }
          if (isDateExpired(existing.expiryDate, nowMs)) {
            throw new Error('لا يمكن فتح العبوة لأنها منتهية الصلاحية');
          }
          await tx.inventoryItem.update({
            where: { id: existing.id },
            data: { quantity: roundQty(Math.max(0, Number(existing.quantity) - actualOpenedPacks)) },
          });
        }

        const addedUnits = roundQty(actualOpenedPacks * testsPerPack);
        const nextOpenBalance = options.discardPreviousOpen
          ? addedUnits
          : roundQty(prevOpen + addedUnits);
        const stabilityExpiry =
          existing.openVialDays && existing.openVialDays > 0
            ? new Date(nowMs + existing.openVialDays * 86_400_000)
            : null;

        await tx.inventoryItem.update({
          where: { id: existing.id },
          data: {
            openBalance: nextOpenBalance,
            openedAt: now,
            activeLotNumber: usedLotNumber,
            calculatedStabilityExpiry: stabilityExpiry,
          },
        });

        if (chosenLot) {
          await syncItemSummaryFromLotsInTx(tx, existing.id);
        }

        await tx.inventoryTransaction.create({
          data: {
            itemId: existing.id,
            lotId: usedLotId,
            type: 'OPEN_PACK',
            reason: 'OPEN_PACK',
            quantity: addedUnits,
            unitCost: lotCostPerTest,
            performedBy: currentActorLabel(),
            notes:
              options.notes?.trim() ||
              `فتح ${actualOpenedPacks} ${existing.unit} (+${addedUnits} ${existing.consumptionUnit}${usedLotNumber ? ` - دفعة ${usedLotNumber}` : ''})`,
            date: now,
          },
        });

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: existing.id,
          details: `فتح عبوة من ${existing.name} (+${addedUnits} ${existing.consumptionUnit}${usedLotNumber ? ` - دفعة ${usedLotNumber}` : ''})`,
        });

        return fetchHydratedInventoryItemInTx(tx, existing.id);
      }, SQLITE_TX_OPTIONS),
    'inventory-open-vial'
  );

  return formatInventoryItem(updated);
}

export async function dispenseInventorySql(
  itemId: string,
  payload: {
    quantity: number;
    source?: 'OPEN' | 'SEALED';
    reason?: InventoryDispenseReason;
    lotId?: string;
    notes?: string;
    sampleId?: string;
  }
): Promise<any> {
  const qty = roundQty(Number(payload?.quantity || 0));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('يرجى إدخال كمية صرف صالحة أكبر من صفر');
  }

  const reason: InventoryDispenseReason = payload.reason || 'MANUAL_OUT';
  const source: 'OPEN' | 'SEALED' = payload.source === 'SEALED' ? 'SEALED' : 'OPEN';
  const client = await ensureDbReady();

  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.inventoryItem.findUnique({
          where: { id: String(itemId) },
          include: { lots: true },
        });
        if (!existing) throw new Error('الصنف المخزني غير موجود');

        const now = new Date();
        const testsPerPack = Math.max(0.0001, Number(existing.testsPerPack ?? 1));
        const costPerTest = roundMoney(Number(existing.costPerUnit ?? 0) / testsPerPack);
        let usedLotId: string | null = null;
        let unitCost = costPerTest;

        if (source === 'OPEN') {
          const currentOpen = roundQty(Math.max(0, Number(existing.openBalance ?? 0)));
          if (currentOpen >= qty) {
            await tx.inventoryItem.update({
              where: { id: existing.id },
              data: { openBalance: roundQty(currentOpen - qty) },
            });
          } else if (testsPerPack <= 1) {
            // Single-unit consumable: consume openBalance first, then FEFO sealed lots
            let remaining = roundQty(qty - currentOpen);
            if (currentOpen > 0) {
              await tx.inventoryItem.update({
                where: { id: existing.id },
                data: { openBalance: 0 },
              });
            }
            const activeLots = sortLotsFefo(
              (existing.lots || []).filter((l) => l.status !== 'DISPOSED' && Number(l.remainingPacks || 0) > 0)
            );
            for (const lot of activeLots) {
              if (remaining <= 0) break;
              const take = Math.min(remaining, Number(lot.remainingPacks));
              const nextRem = roundQty(Number(lot.remainingPacks) - take);
              await tx.inventoryLot.update({
                where: { id: lot.id },
                data: {
                  remainingPacks: nextRem,
                  status: nextRem <= 0 ? 'DEPLETED' : lot.status,
                },
              });
              usedLotId = lot.id;
              remaining = roundQty(remaining - take);
            }
            if (activeLots.length > 0) {
              await syncItemSummaryFromLotsInTx(tx, existing.id);
            } else {
              await tx.inventoryItem.update({
                where: { id: existing.id },
                data: { quantity: roundQty(Math.max(0, Number(existing.quantity || 0) - remaining)) },
              });
            }
          } else {
            // Packaged reagent dispensing from open vial (clamp to 0 without blocking)
            await tx.inventoryItem.update({
              where: { id: existing.id },
              data: { openBalance: 0 },
            });
          }
        } else {
          // Dispense sealed packs
          unitCost = roundMoney(Number(existing.costPerUnit ?? 0));
          const activeLots = sortLotsFefo(
            (existing.lots || []).filter((l) => l.status !== 'DISPOSED' && Number(l.remainingPacks || 0) > 0)
          );
          if (payload.lotId) {
            const targetLot = activeLots.find((l) => l.id === payload.lotId);
            if (!targetLot) throw new Error('الدفعة المحددة غير موجودة أو فارغة');
            const take = Math.min(qty, Number(targetLot.remainingPacks));
            const nextRem = roundQty(Number(targetLot.remainingPacks) - take);
            await tx.inventoryLot.update({
              where: { id: targetLot.id },
              data: {
                remainingPacks: nextRem,
                status: nextRem <= 0 ? 'DEPLETED' : targetLot.status,
              },
            });
            usedLotId = targetLot.id;
            unitCost = roundMoney(Number(targetLot.costPerPack || existing.costPerUnit || 0));
            await syncItemSummaryFromLotsInTx(tx, existing.id);
          } else if (activeLots.length > 0) {
            let remaining = qty;
            for (const lot of activeLots) {
              if (remaining <= 0) break;
              const take = Math.min(remaining, Number(lot.remainingPacks));
              const nextRem = roundQty(Number(lot.remainingPacks) - take);
              await tx.inventoryLot.update({
                where: { id: lot.id },
                data: {
                  remainingPacks: nextRem,
                  status: nextRem <= 0 ? 'DEPLETED' : lot.status,
                },
              });
              usedLotId = lot.id;
              remaining = roundQty(remaining - take);
            }
            await syncItemSummaryFromLotsInTx(tx, existing.id);
          } else {
            await tx.inventoryItem.update({
              where: { id: existing.id },
              data: { quantity: roundQty(Math.max(0, Number(existing.quantity || 0) - qty)) },
            });
          }
        }

        const reasonLabels: Record<InventoryDispenseReason, string> = {
          MANUAL_OUT: 'صرف يدوي',
          QC: 'ضبط جودة (QC)',
          CALIBRATION: 'معايرة جهاز (Calibration)',
          WASTE: 'تالف / هدر',
          REPEAT_TEST: 'إعادة فحص (Repeat)',
          EXPIRED_DISPOSAL: 'إتلاف منتهي الصلاحية',
          ADJUSTMENT: 'تسوية جرد',
        };
        const unitLabel = source === 'SEALED' ? existing.unit : existing.consumptionUnit;

        await tx.inventoryTransaction.create({
          data: {
            itemId: existing.id,
            lotId: usedLotId,
            type: 'OUT',
            reason,
            quantity: qty,
            unitCost,
            performedBy: currentActorLabel(),
            sampleId: payload.sampleId ?? null,
            notes:
              payload.notes?.trim() ||
              `${reasonLabels[reason] || 'صرف مخزني'} (${qty} ${unitLabel})`,
            date: now,
          },
        });

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: existing.id,
          details: `${reasonLabels[reason]} للصنف ${existing.name}: ${qty} ${unitLabel}`,
        });

        return fetchHydratedInventoryItemInTx(tx, existing.id);
      }, SQLITE_TX_OPTIONS),
    'inventory-dispense'
  );

  return formatInventoryItem(updated);
}

export async function disposeExpiredLotSql(lotId: string, notes?: string): Promise<any> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const lot = await tx.inventoryLot.findUnique({
          where: { id: String(lotId) },
          include: { item: true },
        });
        if (!lot) throw new Error('الدفعة غير موجودة');
        if (lot.status === 'DISPOSED') throw new Error('تم إتلاف هذه الدفعة مسبقاً');

        const qty = roundQty(Math.max(0, Number(lot.remainingPacks || 0)));
        await tx.inventoryLot.update({
          where: { id: lot.id },
          data: {
            remainingPacks: 0,
            status: 'DISPOSED',
            notes: notes?.trim() || lot.notes || 'إتلاف دفعة منتهية الصلاحية',
          },
        });

        await syncItemSummaryFromLotsInTx(tx, lot.itemId);

        if (qty > 0) {
          await tx.inventoryTransaction.create({
            data: {
              itemId: lot.itemId,
              lotId: lot.id,
              type: 'OUT',
              reason: 'EXPIRED_DISPOSAL',
              quantity: qty,
              unitCost: roundMoney(Number(lot.costPerPack || lot.item?.costPerUnit || 0)),
              performedBy: currentActorLabel(),
              notes:
                notes?.trim() ||
                `إتلاف دفعة منتهية الصلاحية (${lot.lotNumber} - ${qty} ${lot.item?.unit || 'عبوة'})`,
              date: new Date(),
            },
          });
        }

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: lot.itemId,
          details: `إتلاف الدفعة ${lot.lotNumber} للصنف ${lot.item?.name || lot.itemId} (${qty} ${lot.item?.unit || 'عبوة'})`,
        });

        return fetchHydratedInventoryItemInTx(tx, lot.itemId);
      }, SQLITE_TX_OPTIONS),
    'inventory-dispose-lot'
  );

  return formatInventoryItem(updated);
}

export async function updateInventoryItemSql(id: string, data: Record<string, any>): Promise<any> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.inventoryItem.findUnique({
          where: { id: String(id) },
          include: { lots: true },
        });
        if (!existing) throw new Error('الصنف المخزني غير موجود');

        const patch: Record<string, any> = {};
        if (data.name !== undefined) {
          const cleanName = String(data.name).trim();
          if (!cleanName) throw new Error('اسم الصنف مطلوب');
          patch.name = cleanName;
        }
        if (data.catalogCode !== undefined || data.code !== undefined) {
          const c = data.catalogCode ?? data.code;
          patch.catalogCode = c ? String(c).trim() : null;
        }
        if (data.category !== undefined) patch.category = String(data.category).trim().toUpperCase();
        if (data.unit !== undefined) patch.unit = String(data.unit).trim() || existing.unit;
        if (data.consumptionUnit !== undefined) {
          patch.consumptionUnit = String(data.consumptionUnit).trim() || existing.consumptionUnit;
        }
        if (data.testsPerPack !== undefined) {
          const tpp = Number(data.testsPerPack);
          if (Number.isFinite(tpp) && tpp > 0) patch.testsPerPack = roundQty(tpp);
        }
        if (data.autoOpenPack !== undefined) patch.autoOpenPack = Boolean(data.autoOpenPack);
        if (data.reorderThreshold !== undefined || data.minStockLevel !== undefined) {
          patch.reorderThreshold = Math.max(0, roundQty(Number(data.reorderThreshold ?? data.minStockLevel)));
        }
        if (data.expiryDate !== undefined) patch.expiryDate = parseOptionalDate(data.expiryDate);
        if (data.openVialDays !== undefined || data.onBoardStabilityDays !== undefined) {
          const days = data.openVialDays ?? data.onBoardStabilityDays;
          const parsedDays = days !== null && days !== '' ? Math.max(1, Math.trunc(Number(days))) : null;
          patch.openVialDays = parsedDays;
          if (existing.openedAt) {
            patch.calculatedStabilityExpiry =
              parsedDays && parsedDays > 0
                ? new Date(existing.openedAt.getTime() + parsedDays * 86_400_000)
                : null;
          }
        }
        if (data.alertThresholdDays !== undefined) {
          patch.alertThresholdDays = Math.max(1, Math.trunc(Number(data.alertThresholdDays)));
        }
        if (data.storageCondition !== undefined) {
          patch.storageCondition = data.storageCondition ?? '2-8°C';
        }
        if (data.supplier !== undefined || data.supplierName !== undefined) {
          const sup = data.supplier ?? data.supplierName;
          patch.supplier = sup ? String(sup).trim() : null;
        }
        if (data.costPerUnit !== undefined) {
          patch.costPerUnit = Math.max(0, roundMoney(Number(data.costPerUnit)));
        }
        if (data.lotNumber !== undefined) patch.lotNumber = data.lotNumber ? String(data.lotNumber).trim() : null;
        if (data.isActive !== undefined) patch.isActive = Boolean(data.isActive);
        if (typeof data.openBalance === 'number' && Number.isFinite(data.openBalance)) {
          const nextOpen = Math.max(0, roundQty(data.openBalance));
          const openDelta = roundQty(nextOpen - Number(existing.openBalance ?? 0));
          patch.openBalance = nextOpen;
          if (openDelta !== 0) {
            await tx.inventoryTransaction.create({
              data: {
                itemId: existing.id,
                type: openDelta > 0 ? 'IN' : 'OUT',
                reason: 'ADJUSTMENT',
                quantity: Math.abs(openDelta),
                unitCost: roundMoney(
                  Number(patch.costPerUnit ?? existing.costPerUnit ?? 0) /
                    Math.max(0.0001, Number(patch.testsPerPack ?? existing.testsPerPack ?? 1))
                ),
                performedBy: currentActorLabel(),
                notes: data.notes || 'تسوية رصيد العبوة المفتوحة',
              },
            });
          }
        }

        // Backward-compatible direct quantity or adjustQuantity mutations (kept in sync with lots)
        let quantityDelta = 0;
        if (typeof data.quantity === 'number' && Number.isFinite(data.quantity)) {
          const nextQuantity = Math.max(0, roundQty(Number(data.quantity)));
          quantityDelta = roundQty(nextQuantity - Number(existing.quantity ?? 0));
          patch.quantity = nextQuantity;
        } else if (
          typeof data.adjustQuantity === 'number' &&
          Number.isFinite(data.adjustQuantity) &&
          data.adjustQuantity !== 0
        ) {
          const nextQuantity = Math.max(0, roundQty(Number(existing.quantity ?? 0) + Number(data.adjustQuantity)));
          quantityDelta = roundQty(nextQuantity - Number(existing.quantity ?? 0));
          patch.quantity = nextQuantity;
        }

        if (quantityDelta !== 0) {
          const activeLots = sortLotsFefo(
            (existing.lots || []).filter((l) => l.status !== 'DISPOSED' && Number(l.remainingPacks || 0) > 0)
          );
          if (quantityDelta > 0) {
            if (activeLots.length > 0) {
              const newest = activeLots[activeLots.length - 1];
              await tx.inventoryLot.update({
                where: { id: newest.id },
                data: {
                  remainingPacks: roundQty(Number(newest.remainingPacks) + quantityDelta),
                  initialPacks: roundQty(Number(newest.initialPacks) + quantityDelta),
                  status: 'ACTIVE',
                },
              });
            } else {
              await tx.inventoryLot.create({
                data: {
                  id: `lot-${crypto.randomUUID()}`,
                  itemId: existing.id,
                  lotNumber: patch.lotNumber || existing.lotNumber || defaultLotCode(),
                  expiryDate: patch.expiryDate !== undefined ? patch.expiryDate : existing.expiryDate,
                  receivedDate: new Date(),
                  initialPacks: quantityDelta,
                  remainingPacks: quantityDelta,
                  costPerPack: Number(patch.costPerUnit ?? existing.costPerUnit ?? 0),
                  supplier: patch.supplier !== undefined ? patch.supplier : existing.supplier,
                  status: 'ACTIVE',
                  notes: data.notes || 'تعديل رصيد المخزون',
                },
              });
            }
          } else {
            let toRemove = Math.abs(quantityDelta);
            for (const lot of activeLots) {
              if (toRemove <= 0) break;
              const take = Math.min(toRemove, Number(lot.remainingPacks));
              const nextRem = roundQty(Number(lot.remainingPacks) - take);
              await tx.inventoryLot.update({
                where: { id: lot.id },
                data: {
                  remainingPacks: nextRem,
                  status: nextRem <= 0 ? 'DEPLETED' : lot.status,
                },
              });
              toRemove = roundQty(toRemove - take);
            }
          }

          await tx.inventoryTransaction.create({
            data: {
              itemId: existing.id,
              type: quantityDelta > 0 ? 'IN' : 'OUT',
              reason: 'ADJUSTMENT',
              quantity: Math.abs(quantityDelta),
              unitCost: roundMoney(Number(patch.costPerUnit ?? existing.costPerUnit ?? 0)),
              performedBy: currentActorLabel(),
              notes: data.notes || (quantityDelta > 0 ? 'تعديل/توريد مخزني' : 'تعديل/صرف مخزني'),
            },
          });
        }

        await tx.inventoryItem.update({
          where: { id: existing.id },
          data: patch,
        });

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: existing.id,
          details: `تحديث بيانات الصنف المخزني: ${patch.name || existing.name}`,
        });

        return fetchHydratedInventoryItemInTx(tx, existing.id);
      }, SQLITE_TX_OPTIONS),
    'inventory-update'
  );

  return formatInventoryItem(updated);
}

/**
 * AUD-20 / AUD-56 / AUD-99: Soft-disables an inventory item (`isActive = false`) inside an atomic
 * transaction instead of hard-deleting it, preventing `ON DELETE CASCADE` loss of `InventoryLot`,
 * `InventoryTransaction`, and `TestReagentRecipe` audit trails.
 */
export async function deleteInventoryItemSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.inventoryItem.findFirst({
          where: { id: String(id), isActive: true },
          select: { id: true, name: true },
        });
        if (!existing) return false;
        await tx.inventoryItem.update({
          where: { id: existing.id },
          data: { isActive: false },
        });
        await recordAuditLogInTx(tx, {
          action: 'DELETE',
          entity: 'INVENTORY',
          entityId: existing.id,
          details: `تعطيل/أرشفة الصنف المخزني: ${existing.name}`,
        });
        return true;
      }, SQLITE_TX_OPTIONS),
    'inventory-soft-disable'
  );
}

export async function listInventoryLotsSql(
  filter: {
    itemId?: string;
    status?: string;
    expiryFilter?: 'ALL' | 'EXPIRED' | 'EXPIRING_SOON' | 'VALID';
    activeOnly?: boolean;
    page?: number;
    limit?: number;
  } = {}
): Promise<any[]> {
  const client = await ensureReadOnlyDbReady();
  const where: Record<string, any> = {};
  if (filter.itemId) where.itemId = String(filter.itemId);
  if (filter.status && filter.status !== 'ALL') {
    where.status = String(filter.status);
  }
  const hasExpiryFilter = Boolean(filter.expiryFilter && filter.expiryFilter !== 'ALL');
  if (filter.activeOnly || hasExpiryFilter) {
    if (!where.status) {
      where.status = filter.activeOnly ? { notIn: ['DISPOSED', 'DEPLETED'] } : { not: 'DISPOSED' };
    }
    where.remainingPacks = { gt: 0 };
  }

  const hasPagination = filter.page !== undefined || filter.limit !== undefined;
  const page = hasPagination ? clampPage(filter.page, 1) : 1;
  const limit = hasPagination ? clampLimit(filter.limit, 100, 1000) : 500;
  const canPushTakeToSql = !hasExpiryFilter;

  const rows = await withSqliteRetry(
    () =>
      client.inventoryLot.findMany({
        where,
        include: {
          item: {
            select: {
              id: true,
              name: true,
              unit: true,
              category: true,
              testsPerPack: true,
              consumptionUnit: true,
              alertThresholdDays: true,
            },
          },
        },
        orderBy: [{ expiryDate: 'asc' }, { receivedDate: 'asc' }],
        ...(canPushTakeToSql
          ? {
              take: limit,
              ...(hasPagination ? { skip: (page - 1) * limit } : {}),
            }
          : { take: 1000 }),
      }),
    'inventory-lots-list'
  );

  const nowMs = Date.now();
  const formatted = sortLotsFefo(rows).map((l) => formatLotRow(l, nowMs));

  if (!hasExpiryFilter) return formatted;
  const filtered = formatted.filter((l) => {
    if (l.status === 'DISPOSED' || l.remainingPacks <= 0) return false;
    if (filter.expiryFilter === 'EXPIRED') return l.isExpired;
    if (filter.expiryFilter === 'EXPIRING_SOON') {
      if (!l.expiryDate || l.isExpired) return false;
      const ms = Date.parse(l.expiryDate);
      const thrMs = (l.alertThresholdDays || 30) * 86_400_000;
      return Number.isFinite(ms) && ms > nowMs && ms <= nowMs + thrMs;
    }
    return !l.isExpired;
  });
  return hasPagination
    ? filtered.slice((page - 1) * limit, page * limit)
    : filtered.slice(0, limit);
}

export async function listInventoryTransactionsSql(
  filter: {
    itemId?: string;
    type?: string;
    reason?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  } = {}
): Promise<{
  transactions: any[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const page = clampPage(filter.page, 1);
  const limit = clampLimit(filter.limit, 50, 200);
  const offset = (page - 1) * limit;
  const client = await ensureDbReady();

  const where: Record<string, any> = {};
  if (filter.itemId && filter.itemId !== 'ALL') where.itemId = String(filter.itemId);
  if (filter.type && filter.type !== 'ALL') where.type = String(filter.type).toUpperCase();
  if (filter.reason && filter.reason !== 'ALL') where.reason = String(filter.reason).toUpperCase();

  if (filter.startDate || filter.endDate) {
    const dateCond: Record<string, Date> = {};
    const s = parseOptionalDate(filter.startDate);
    if (s) dateCond.gte = s;
    const e = parseOptionalDate(filter.endDate);
    if (e) {
      if (filter.endDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.endDate.trim())) {
        dateCond.lte = new Date(e.getTime() + 86_399_999);
      } else {
        dateCond.lte = e;
      }
    }
    if (Object.keys(dateCond).length > 0) where.date = dateCond;
  }

  if (filter.search?.trim()) {
    const q = filter.search.trim();
    where.OR = [
      { notes: { contains: q } },
      { performedBy: { contains: q } },
      { item: { name: { contains: q } } },
    ];
  }

  const [rows, total] = await withSqliteRetry(
    () =>
      Promise.all([
        client.inventoryTransaction.findMany({
          where,
          include: {
            item: {
              select: { id: true, name: true, unit: true, consumptionUnit: true, category: true },
            },
          },
          orderBy: { date: 'desc' },
          skip: offset,
          take: limit,
        }),
        client.inventoryTransaction.count({ where }),
      ]),
    'inventory-tx-list'
  );

  return {
    transactions: rows.map(formatTransactionRow),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

// ==================== TEST REAGENT RECIPES (BOM) ====================

async function syncTestCostEstimateFromRecipesInTx(
  tx: Prisma.TransactionClient,
  testId: string
): Promise<number> {
  const recipes = await tx.testReagentRecipe.findMany({
    where: { testId },
    include: { inventoryItem: true },
  });
  let totalCost = 0;
  for (const r of recipes) {
    const tpp = Math.max(0.0001, Number(r.inventoryItem?.testsPerPack ?? 1));
    const unitCost = Number(r.inventoryItem?.costPerUnit ?? 0) / tpp;
    totalCost += unitCost * Number(r.quantityPerTest ?? 1);
  }
  const rounded = roundMoney(totalCost);
  await tx.testCatalog.update({
    where: { id: testId },
    data: { costEstimate: rounded },
  });
  return rounded;
}

export async function listTestReagentRecipesSql(
  filter: { testId?: string; inventoryItemId?: string } = {}
): Promise<any[]> {
  const client = await ensureDbReady();
  const where: Record<string, any> = {};
  if (filter.testId) where.testId = String(filter.testId);
  if (filter.inventoryItemId) where.inventoryItemId = String(filter.inventoryItemId);

  const rows = await withSqliteRetry(
    () =>
      client.testReagentRecipe.findMany({
        where,
        include: {
          test: {
            select: { id: true, code: true, name: true, arabicName: true, category: true, price: true, costEstimate: true },
          },
          inventoryItem: true,
        },
        orderBy: [{ createdAt: 'desc' }],
      }),
    'inventory-recipes-list'
  );

  return rows.map(formatRecipeRow);
}

export async function upsertTestReagentRecipeSql(data: {
  testId: string;
  inventoryItemId: string;
  quantityPerTest?: number;
  isOptional?: boolean;
  notes?: string | null;
  syncCostEstimate?: boolean;
}): Promise<any> {
  const testId = String(data?.testId || '').trim();
  const inventoryItemId = String(data?.inventoryItemId || '').trim();
  if (!testId || !inventoryItemId) {
    throw new Error('يرجى تحديد التحليل والكاشف المطلوب ربطهما');
  }
  const qty = roundQty(Number(data.quantityPerTest ?? 1));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('كمية الاستهلاك لكل فحص يجب أن تكون أكبر من صفر');
  }

  const client = await ensureDbReady();
  const saved = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const [testExists, itemExists] = await Promise.all([
          tx.testCatalog.findUnique({ where: { id: testId }, select: { id: true, name: true } }),
          tx.inventoryItem.findUnique({ where: { id: inventoryItemId }, select: { id: true, name: true } }),
        ]);
        if (!testExists) throw new Error('التحليل غير موجود في الكتالوج');
        if (!itemExists) throw new Error('الصنف المخزني غير موجود');

        const recipe = await tx.testReagentRecipe.upsert({
          where: { testId_inventoryItemId: { testId, inventoryItemId } },
          create: {
            id: `rec-${crypto.randomUUID()}`,
            testId,
            inventoryItemId,
            quantityPerTest: qty,
            isOptional: Boolean(data.isOptional),
            notes: data.notes ? String(data.notes).trim() : null,
          },
          update: {
            quantityPerTest: qty,
            isOptional: Boolean(data.isOptional),
            notes: data.notes !== undefined ? (data.notes ? String(data.notes).trim() : null) : undefined,
          },
          include: {
            test: {
              select: { id: true, code: true, name: true, arabicName: true, category: true, price: true, costEstimate: true },
            },
            inventoryItem: true,
          },
        });

        if (data.syncCostEstimate) {
          await syncTestCostEstimateFromRecipesInTx(tx, testId);
        }

        await recordAuditLogInTx(tx, {
          action: 'UPDATE',
          entity: 'INVENTORY',
          entityId: recipe.id,
          details: `ربط التحليل (${testExists.name}) بالكاشف (${itemExists.name}) بمعدل ${qty} لكل فحص`,
        });

        return recipe;
      }, SQLITE_TX_OPTIONS),
    'inventory-recipe-upsert'
  );

  return formatRecipeRow(saved);
}

export async function deleteTestReagentRecipeSql(
  recipeId: string,
  syncCostEstimate = false
): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.testReagentRecipe.findUnique({
          where: { id: String(recipeId) },
          include: { test: { select: { name: true } }, inventoryItem: { select: { name: true } } },
        });
        if (!existing) return false;

        await tx.testReagentRecipe.delete({ where: { id: existing.id } });
        if (syncCostEstimate) {
          await syncTestCostEstimateFromRecipesInTx(tx, existing.testId);
        }

        await recordAuditLogInTx(tx, {
          action: 'DELETE',
          entity: 'INVENTORY',
          entityId: existing.id,
          details: `إزالة ربط التحليل (${existing.test?.name || existing.testId}) بالكاشف (${existing.inventoryItem?.name || existing.inventoryItemId})`,
        });

        return true;
      }, SQLITE_TX_OPTIONS),
    'inventory-recipe-delete'
  );
}

// ==================== CLINICAL DEDUCTION & REFUND ENGINE ====================

/**
 * Computes actual per-test reagent cost map from TestReagentRecipe (used to stamp SampleTest.costAtTime).
 */
export async function computeTestRecipeCostMapInTx(
  tx: Prisma.TransactionClient,
  testIds: string[]
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const uniqueIds = Array.from(new Set(testIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;

  const recipes = await tx.testReagentRecipe.findMany({
    where: {
      testId: { in: uniqueIds },
      inventoryItem: { isActive: true },
    },
    include: {
      inventoryItem: {
        select: { costPerUnit: true, testsPerPack: true },
      },
    },
  });

  for (const r of recipes) {
    const tpp = Math.max(0.0001, Number(r.inventoryItem?.testsPerPack ?? 1));
    const unitCost = Number(r.inventoryItem?.costPerUnit ?? 0) / tpp;
    const lineCost = unitCost * Number(r.quantityPerTest ?? 1);
    result.set(r.testId, roundMoney((result.get(r.testId) || 0) + lineCost));
  }

  return result;
}

/**
 * Deducts reagents atomically upon result completion/verification (idempotent per sampleTestId).
 * - Uses TestReagentRecipe (Many-to-Many) with legacy fallback to InventoryItem.catalogCode.
 * - Never blocks saving results when stock or open balance is insufficient; returns gentle alerts instead.
 * - For packaged items (testsPerPack > 1): deducts from openBalance; if autoOpenPack is explicitly enabled
 *   and a valid FEFO lot exists, opens 1 pack automatically; otherwise alerts the technician gently.
 * - For single consumables (testsPerPack <= 1): deducts from openBalance then earliest valid FEFO lot.
 */
export async function deductReagentsForCompletedTestsInTx(
  tx: Prisma.TransactionClient,
  sampleMeta: { sampleId: string; sampleNumber?: number | null },
  completedTests: Array<{
    sampleTestId?: string;
    testId?: string;
    code?: string | null;
    isCalculated?: boolean;
  }>
): Promise<ReagentDeductionAlert[]> {
  const alerts: ReagentDeductionAlert[] = [];
  const eligible = completedTests.filter((t) => !t.isCalculated && (t.testId || t.code));
  if (eligible.length === 0) return alerts;

  // Idempotency guard: skip any sampleTestId whose deductions already exceed refunds
  const stIds = Array.from(
    new Set(eligible.map((t) => t.sampleTestId).filter((v): v is string => Boolean(v)))
  );
  const alreadyDeductedStIds = new Set<string>();
  if (stIds.length > 0) {
    const prevTxs = await tx.inventoryTransaction.findMany({
      where: {
        relatedSampleTestId: { in: stIds },
        type: { in: ['DEDUCTION', 'REFUND'] },
      },
      select: { relatedSampleTestId: true, type: true, itemId: true },
    });
    const balanceByKey = new Map<string, number>();
    for (const p of prevTxs) {
      if (!p.relatedSampleTestId) continue;
      const key = `${p.relatedSampleTestId}::${p.itemId}`;
      const delta = p.type === 'DEDUCTION' ? 1 : -1;
      balanceByKey.set(key, (balanceByKey.get(key) || 0) + delta);
    }
    for (const [key, net] of Array.from(balanceByKey.entries())) {
      if (net > 0) {
        const stId = key.split('::')[0];
        alreadyDeductedStIds.add(stId);
      }
    }
  }

  const pendingTests = eligible.filter(
    (t) => !t.sampleTestId || !alreadyDeductedStIds.has(t.sampleTestId)
  );
  if (pendingTests.length === 0) return alerts;

  // 1. Load TestReagentRecipe rules for these testIds
  const testIds = Array.from(
    new Set(pendingTests.map((t) => t.testId).filter((v): v is string => Boolean(v)))
  );
  const recipesByTestId = new Map<
    string,
    Array<{ inventoryItemId: string; quantityPerTest: number }>
  >();

  if (testIds.length > 0) {
    const recipeRows = await tx.testReagentRecipe.findMany({
      where: {
        testId: { in: testIds },
        inventoryItem: { isActive: true },
      },
      select: { testId: true, inventoryItemId: true, quantityPerTest: true },
    });
    for (const r of recipeRows) {
      const arr = recipesByTestId.get(r.testId) || [];
      arr.push({
        inventoryItemId: r.inventoryItemId,
        quantityPerTest: Math.max(0.0001, Number(r.quantityPerTest ?? 1)),
      });
      recipesByTestId.set(r.testId, arr);
    }
  }

  // 2. Legacy fallback: for tests with zero recipes, check InventoryItem.catalogCode
  const fallbackCodes = new Set<string>();
  for (const pt of pendingTests) {
    if (pt.testId && recipesByTestId.has(pt.testId)) continue;
    const c = pt.code ? String(pt.code).trim().toUpperCase() : '';
    if (c) fallbackCodes.add(c);
  }

  const codeToItemId = new Map<string, string>();
  if (fallbackCodes.size > 0) {
    const legacyItems = await tx.inventoryItem.findMany({
      where: { isActive: true, catalogCode: { not: null } },
      select: { id: true, catalogCode: true, openBalance: true, quantity: true },
    });
    for (const li of legacyItems) {
      const c = li.catalogCode ? li.catalogCode.trim().toUpperCase() : '';
      if (!c || !fallbackCodes.has(c)) continue;
      if (!codeToItemId.has(c) || li.openBalance > 0 || li.quantity > 0) {
        codeToItemId.set(c, li.id);
      }
    }
  }

  // Collect all unique inventoryItemIds we will touch
  const deductionPlan: Array<{
    sampleTestId: string | null;
    inventoryItemId: string;
    qty: number;
  }> = [];

  for (const pt of pendingTests) {
    const recipes = pt.testId ? recipesByTestId.get(pt.testId) : undefined;
    if (recipes && recipes.length > 0) {
      for (const rec of recipes) {
        deductionPlan.push({
          sampleTestId: pt.sampleTestId ?? null,
          inventoryItemId: rec.inventoryItemId,
          qty: rec.quantityPerTest,
        });
      }
    } else if (pt.code) {
      const fallbackId = codeToItemId.get(String(pt.code).trim().toUpperCase());
      if (fallbackId) {
        deductionPlan.push({
          sampleTestId: pt.sampleTestId ?? null,
          inventoryItemId: fallbackId,
          qty: 1,
        });
      }
    }
  }

  if (deductionPlan.length === 0) return alerts;

  const uniqueItemIds = Array.from(new Set(deductionPlan.map((d) => d.inventoryItemId)));
  const itemRows = await tx.inventoryItem.findMany({
    where: { id: { in: uniqueItemIds }, isActive: true },
    include: { lots: true },
  });
  const itemMap = new Map(itemRows.map((i) => [i.id, i]));

  const now = new Date();
  const nowMs = now.getTime();
  const sampleLabel = sampleMeta.sampleNumber ? `#${sampleMeta.sampleNumber}` : sampleMeta.sampleId;
  const pushedAlertKeys = new Set<string>();

  const pushAlert = (alert: ReagentDeductionAlert) => {
    const k = `${alert.itemId}::${alert.severity || 'LOW_STOCK'}`;
    if (pushedAlertKeys.has(k)) return;
    pushedAlertKeys.add(k);
    alerts.push(alert);
  };

  for (const step of deductionPlan) {
    const item = itemMap.get(step.inventoryItemId);
    if (!item) continue;

    const needed = roundQty(step.qty);
    const testsPerPack = Math.max(0.0001, Number(item.testsPerPack ?? 1));
    const isPackaged = testsPerPack > 1;
    const costPerTest = roundMoney(Number(item.costPerUnit ?? 0) / testsPerPack);
    let openBal = roundQty(Math.max(0, Number(item.openBalance ?? 0)));
    let usedLotId: string | null = null;
    let txNote = `صرف تلقائي عند اعتماد النتيجة — عينة ${sampleLabel}`;

    // Check open vial stability warning (non-blocking)
    if (
      openBal > 0 &&
      item.calculatedStabilityExpiry &&
      item.calculatedStabilityExpiry.getTime() <= nowMs
    ) {
      pushAlert({
        itemId: item.id,
        name: item.name,
        remainingQuantity: Number(item.quantity ?? 0),
        minStockLevel: Number(item.reorderThreshold ?? 5),
        unit: item.unit,
        consumptionUnit: item.consumptionUnit,
        openBalance: openBal,
        sealedPacks: Number(item.quantity ?? 0),
        severity: 'EXPIRED_OPEN_VIAL',
        message: `تنبيه: العبوة المفتوحة من "${item.name}" تجاوزت مدة الثبات بعد الفتح`,
      });
    }

    if (openBal >= needed) {
      openBal = roundQty(openBal - needed);
      item.openBalance = openBal;
      await tx.inventoryItem.update({
        where: { id: item.id },
        data: { openBalance: openBal },
      });

      if (isPackaged && openBal <= 0) {
        const sealed = Number(item.quantity ?? 0);
        pushAlert({
          itemId: item.id,
          name: item.name,
          remainingQuantity: sealed,
          minStockLevel: Number(item.reorderThreshold ?? 5),
          unit: item.unit,
          consumptionUnit: item.consumptionUnit,
          openBalance: 0,
          sealedPacks: sealed,
          severity: sealed > 0 ? 'NEEDS_OPEN_PACK' : 'OUT_OF_STOCK',
          message:
            sealed > 0
              ? `نفدت العبوة المفتوحة من "${item.name}" — يرجى فتح عبوة جديدة (المتوفر: ${sealed} ${item.unit})`
              : `نفد رصيد "${item.name}" بالكامل — يرجى التوريد`,
        });
      }
    } else if (!isPackaged) {
      // Single consumable (e.g., EDTA tube, syringe, strip): deduct openBalance then valid FEFO lot
      let remaining = roundQty(needed - openBal);
      if (openBal > 0) {
        openBal = 0;
        item.openBalance = 0;
      }

      const validLots = sortLotsFefo(
        (item.lots || []).filter(
          (l) =>
            l.status !== 'DISPOSED' &&
            Number(l.remainingPacks || 0) > 0 &&
            !isDateExpired(l.expiryDate, nowMs)
        )
      );

      if (validLots.length > 0) {
        for (const lot of validLots) {
          if (remaining <= 0) break;
          const take = Math.min(remaining, Number(lot.remainingPacks));
          const nextRem = roundQty(Number(lot.remainingPacks) - take);
          lot.remainingPacks = nextRem;
          lot.status = nextRem <= 0 ? 'DEPLETED' : 'ACTIVE';
          await tx.inventoryLot.update({
            where: { id: lot.id },
            data: { remainingPacks: nextRem, status: lot.status },
          });
          usedLotId = lot.id;
          remaining = roundQty(remaining - take);
        }
        const synced = await syncItemSummaryFromLotsInTx(tx, item.id);
        item.quantity = synced.totalPacks;
        await tx.inventoryItem.update({
          where: { id: item.id },
          data: { openBalance: 0 },
        });
      } else {
        // Legacy fallback when no lots exist
        const nextQty = roundQty(Math.max(0, Number(item.quantity ?? 0) - remaining));
        item.quantity = nextQty;
        await tx.inventoryItem.update({
          where: { id: item.id },
          data: { quantity: nextQty, openBalance: 0 },
        });
      }

      if (remaining > 0) {
        txNote = `صرف تلقائي (الرصيد غير كافٍ) — عينة ${sampleLabel}`;
        pushAlert({
          itemId: item.id,
          name: item.name,
          remainingQuantity: Number(item.quantity ?? 0),
          minStockLevel: Number(item.reorderThreshold ?? 5),
          unit: item.unit,
          consumptionUnit: item.consumptionUnit,
          openBalance: 0,
          sealedPacks: Number(item.quantity ?? 0),
          severity: 'OUT_OF_STOCK',
          message: `نفد رصيد "${item.name}" — يرجى التوريد`,
        });
      }
    } else {
      // Packaged reagent (testsPerPack > 1) and openBalance < needed
      const validLots = sortLotsFefo(
        (item.lots || []).filter(
          (l) =>
            l.status !== 'DISPOSED' &&
            Number(l.remainingPacks || 0) >= 1 &&
            !isDateExpired(l.expiryDate, nowMs)
        )
      );

      if (item.autoOpenPack && validLots.length > 0) {
        // Opt-in auto-open next FEFO pack
        const chosenLot = validLots[0];
        const nextLotRem = roundQty(Number(chosenLot.remainingPacks) - 1);
        chosenLot.remainingPacks = nextLotRem;
        chosenLot.status = nextLotRem <= 0 ? 'DEPLETED' : 'ACTIVE';
        await tx.inventoryLot.update({
          where: { id: chosenLot.id },
          data: { remainingPacks: nextLotRem, status: chosenLot.status },
        });
        usedLotId = chosenLot.id;

        const stabExpiry =
          item.openVialDays && item.openVialDays > 0
            ? new Date(nowMs + item.openVialDays * 86_400_000)
            : null;
        openBal = roundQty(Math.max(0, openBal + testsPerPack - needed));
        item.openBalance = openBal;
        item.openedAt = now;
        item.activeLotNumber = chosenLot.lotNumber;
        item.calculatedStabilityExpiry = stabExpiry;

        await tx.inventoryItem.update({
          where: { id: item.id },
          data: {
            openBalance: openBal,
            openedAt: now,
            activeLotNumber: chosenLot.lotNumber,
            calculatedStabilityExpiry: stabExpiry,
          },
        });
        const synced = await syncItemSummaryFromLotsInTx(tx, item.id);
        item.quantity = synced.totalPacks;

        await tx.inventoryTransaction.create({
          data: {
            itemId: item.id,
            lotId: chosenLot.id,
            type: 'OPEN_PACK',
            reason: 'OPEN_PACK',
            quantity: testsPerPack,
            unitCost: costPerTest,
            performedBy: currentActorLabel(),
            sampleId: sampleMeta.sampleId,
            notes: `فتح عبوة تلقائياً (دفعة ${chosenLot.lotNumber}) عند اعتماد عينة ${sampleLabel}`,
            date: now,
          },
        });

        pushAlert({
          itemId: item.id,
          name: item.name,
          remainingQuantity: item.quantity,
          minStockLevel: Number(item.reorderThreshold ?? 5),
          unit: item.unit,
          consumptionUnit: item.consumptionUnit,
          openBalance: openBal,
          sealedPacks: item.quantity,
          severity: 'AUTO_OPENED_PACK',
          message: `تم فتح عبوة جديدة تلقائياً من "${item.name}" (دفعة ${chosenLot.lotNumber}) — المتبقي مفتوحاً: ${openBal} ${item.consumptionUnit}`,
        });
      } else {
        // DEFAULT behavior: gently alert the technician while continuing work without blocking!
        if (openBal > 0) {
          openBal = 0;
          item.openBalance = 0;
          await tx.inventoryItem.update({
            where: { id: item.id },
            data: { openBalance: 0 },
          });
        }
        const sealed = Number(item.quantity ?? 0);
        txNote =
          sealed > 0
            ? `صرف تلقائي عند اعتماد النتيجة (بحاجة لفتح عبوة جديدة) — عينة ${sampleLabel}`
            : `صرف تلقائي عند اعتماد النتيجة (الرصيد نافد) — عينة ${sampleLabel}`;
        pushAlert({
          itemId: item.id,
          name: item.name,
          remainingQuantity: sealed,
          minStockLevel: Number(item.reorderThreshold ?? 5),
          unit: item.unit,
          consumptionUnit: item.consumptionUnit,
          openBalance: 0,
          sealedPacks: sealed,
          severity: sealed > 0 ? 'NEEDS_OPEN_PACK' : 'OUT_OF_STOCK',
          message:
            sealed > 0
              ? `يرجى فتح عبوة جديدة من "${item.name}" (المتوفر في المخزن: ${sealed} ${item.unit})`
              : `تنبيه: نفد رصيد الكاشف "${item.name}" — يرجى التوريد`,
        });
      }
    }

    await tx.inventoryTransaction.create({
      data: {
        itemId: item.id,
        lotId: usedLotId,
        type: 'DEDUCTION',
        reason: 'TEST_DEDUCTION',
        quantity: needed,
        unitCost: costPerTest,
        performedBy: currentActorLabel(),
        sampleId: sampleMeta.sampleId,
        relatedSampleTestId: step.sampleTestId,
        notes: txNote,
        date: now,
      },
    });

    if (Number(item.quantity ?? 0) <= Number(item.reorderThreshold ?? 5)) {
      pushAlert({
        itemId: item.id,
        name: item.name,
        remainingQuantity: Number(item.quantity ?? 0),
        minStockLevel: Number(item.reorderThreshold ?? 5),
        unit: item.unit,
        consumptionUnit: item.consumptionUnit,
        openBalance: Number(item.openBalance ?? 0),
        sealedPacks: Number(item.quantity ?? 0),
        severity: Number(item.quantity ?? 0) <= 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK',
        message: `رصيد "${item.name}" منخفض (${item.quantity} ${item.unit} مغلقة${isPackaged ? ` + ${item.openBalance} ${item.consumptionUnit} مفتوحة` : ''})`,
      });
    }
  }

  return alerts;
}

/**
 * Refunds any previously deducted reagents for the given sampleTestIds (idempotent).
 * Invoked when a completed result is cleared back to PENDING, or a test/sample is removed/rejected.
 */
export async function refundReagentsForSampleTestsInTx(
  tx: Prisma.TransactionClient,
  sampleMeta: { sampleId: string; sampleNumber?: number | null },
  sampleTestIds: string[],
  reasonNote = 'استرجاع تلقائي للمخزون'
): Promise<number> {
  const uniqueIds = Array.from(new Set(sampleTestIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const txs = await tx.inventoryTransaction.findMany({
    where: {
      relatedSampleTestId: { in: uniqueIds },
      type: { in: ['DEDUCTION', 'REFUND'] },
    },
    orderBy: { date: 'asc' },
  });
  if (txs.length === 0) return 0;

  const netByKey = new Map<
    string,
    {
      sampleTestId: string;
      itemId: string;
      lotId: string | null;
      unitCost: number;
      netQty: number;
    }
  >();

  for (const row of txs) {
    if (!row.relatedSampleTestId) continue;
    const key = `${row.relatedSampleTestId}::${row.itemId}`;
    const entry = netByKey.get(key) || {
      sampleTestId: row.relatedSampleTestId,
      itemId: row.itemId,
      lotId: row.lotId ?? null,
      unitCost: Number(row.unitCost ?? 0),
      netQty: 0,
    };
    const delta = row.type === 'DEDUCTION' ? Number(row.quantity ?? 0) : -Number(row.quantity ?? 0);
    entry.netQty = roundQty(entry.netQty + delta);
    if (row.lotId) entry.lotId = row.lotId;
    netByKey.set(key, entry);
  }

  let refundedCount = 0;
  const now = new Date();
  const sampleLabel = sampleMeta.sampleNumber ? `#${sampleMeta.sampleNumber}` : sampleMeta.sampleId;

  for (const entry of Array.from(netByKey.values())) {
    if (entry.netQty <= 0) continue;
    const item = await tx.inventoryItem.findUnique({ where: { id: entry.itemId } });
    if (!item) continue;

    const isPackaged = Number(item.testsPerPack ?? 1) > 1;
    if (isPackaged || !entry.lotId) {
      await tx.inventoryItem.update({
        where: { id: item.id },
        data: { openBalance: roundQty(Number(item.openBalance ?? 0) + entry.netQty) },
      });
    } else {
      const lot = await tx.inventoryLot.findUnique({ where: { id: entry.lotId } });
      if (lot && lot.status !== 'DISPOSED') {
        await tx.inventoryLot.update({
          where: { id: lot.id },
          data: {
            remainingPacks: roundQty(Number(lot.remainingPacks ?? 0) + entry.netQty),
            status: isDateExpired(lot.expiryDate, now.getTime()) ? 'EXPIRED' : 'ACTIVE',
          },
        });
        await syncItemSummaryFromLotsInTx(tx, item.id);
      } else {
        await tx.inventoryItem.update({
          where: { id: item.id },
          data: { quantity: roundQty(Number(item.quantity ?? 0) + entry.netQty) },
        });
      }
    }

    await tx.inventoryTransaction.create({
      data: {
        itemId: item.id,
        lotId: entry.lotId,
        type: 'REFUND',
        reason: 'TEST_REFUND',
        quantity: entry.netQty,
        unitCost: entry.unitCost,
        performedBy: currentActorLabel(),
        sampleId: sampleMeta.sampleId,
        relatedSampleTestId: entry.sampleTestId,
        notes: `${reasonNote} — عينة ${sampleLabel}`,
        date: now,
      },
    });
    refundedCount += 1;
  }

  return refundedCount;
}

/**
 * Backward-compatible alias preserved for callers importing `deductReagentsInTx`.
 */
export async function deductReagentsInTx(
  tx: Prisma.TransactionClient,
  sampleId: string,
  orderedTests: Array<{ sampleTestId?: string; testId?: string; code?: string | null; isCalculated?: boolean }>
): Promise<ReagentDeductionAlert[]> {
  return deductReagentsForCompletedTestsInTx(tx, { sampleId }, orderedTests);
}
