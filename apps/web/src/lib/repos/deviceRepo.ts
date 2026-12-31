import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { parseTubeBarcode } from '@lab-manager/domain';
import {
  formatSmartAnalyzerResultValue,
  parseDeviceMessages,
  sanitizeHistograms,
  type CbcHistogramData,
  type ParsedAnalyzerMessage,
} from '../deviceEngine';
import { DEVICE_PRESETS } from '../devicePresets';
import { recomputeDailyFinancialSummariesInTx, toLocalDayString } from '../dbMigration';
import { SQLITE_TX_OPTIONS, withSqliteRetry } from '../sqliteLock';
import {
  getAuditActor,
  hasActiveAuditActorScope,
  requireClinicalAuditInTx,
} from '../auditContext';
import { recordAuditLogInTx } from './auditRepo';
import {
  clampLimit,
  ensureDbReady,
  ensureReadOnlyDbReady,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import {
  deductReagentsForCompletedTestsInTx,
  type ReagentDeductionAlert,
} from './inventoryRepo';

import { nextResultTimestamp } from '../resultSafety';
import { invalidateSampleQueueStatsCache } from './sampleRepo';

export const CBC_HISTOGRAM_KV_PREFIX = 'cbc:histograms:';

export function getCbcHistogramKvKey(sampleId: string): string {
  return `${CBC_HISTOGRAM_KV_PREFIX}${String(sampleId || '').trim()}`;
}

async function saveSampleCbcHistogramsInTx(
  tx: Prisma.TransactionClient,
  sampleId: string,
  histograms?: CbcHistogramData | null,
  meta?: { deviceName?: string; receivedAt?: string }
): Promise<CbcHistogramData | null> {
  const safeSampleId = String(sampleId || '').trim();
  if (!safeSampleId) return null;
  const clean = sanitizeHistograms(histograms);
  if (!clean) return null;

  const payload = {
    ...clean,
    ...(meta?.deviceName ? { deviceName: String(meta.deviceName).slice(0, 120) } : {}),
    updatedAt: meta?.receivedAt || new Date().toISOString(),
  };

  const payloadJson = JSON.stringify(payload);

  // Batch 5B (AUD-66): Persist CBC histograms in dedicated SampleHistogram table (instead of bloating SystemKV)
  await tx.sampleHistogram.upsert({
    where: { sampleId: safeSampleId },
    create: {
      sampleId: safeSampleId,
      payloadJson,
    },
    update: {
      payloadJson,
    },
  });
  // Clean up any legacy SystemKV key for this sample so it never duplicates
  await tx.systemKV.deleteMany({
    where: { key: getCbcHistogramKvKey(safeSampleId) },
  });

  return clean;
}

export async function saveSampleCbcHistogramsSql(
  sampleId: string,
  histograms?: CbcHistogramData | null,
  meta?: { deviceName?: string; receivedAt?: string }
): Promise<CbcHistogramData | null> {
  const safeSampleId = String(sampleId || '').trim();
  if (!safeSampleId) return null;
  const clean = sanitizeHistograms(histograms);
  if (!clean) return null;

  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(
        (tx) => saveSampleCbcHistogramsInTx(tx, safeSampleId, clean, meta),
        SQLITE_TX_OPTIONS
      ),
    'device-save-cbc-histograms'
  );
}

export async function getSampleCbcHistogramsSql(
  sampleId: string
): Promise<CbcHistogramData | null> {
  const safeSampleId = String(sampleId || '').trim();
  if (!safeSampleId) return null;

  const client = await ensureReadOnlyDbReady();
  const histRow = await withSqliteRetry(
    () =>
      client.sampleHistogram.findUnique({
        where: { sampleId: safeSampleId },
      }),
    'device-get-cbc-histograms-table'
  );
  if (histRow?.payloadJson) {
    const parsed = parseJsonSafe<Record<string, any> | null>(histRow.payloadJson, null);
    return sanitizeHistograms(parsed as CbcHistogramData | null);
  }

  // Backward-compatible fallback for any unmigrated legacy SystemKV entry
  const legacyRow = await withSqliteRetry(
    () =>
      client.systemKV.findUnique({
        where: { key: getCbcHistogramKvKey(safeSampleId) },
      }),
    'device-get-cbc-histograms-legacy-kv'
  );
  if (!legacyRow?.valueJson) return null;

  const parsed = parseJsonSafe<Record<string, any> | null>(legacyRow.valueJson, null);
  return sanitizeHistograms(parsed as CbcHistogramData | null);
}

async function appendBoundedDeviceLogInTx(
  tx: Prisma.TransactionClient,
  data: {
    deviceId: string;
    direction: string;
    protocol: string;
    message: string;
    rawPayload: string;
    parsedCount: number;
    dedupHash: string;
    status: string;
    processedAt: Date;
  }
): Promise<void> {
  await tx.deviceRawLog.create({ data });
  const keepRows = await tx.deviceRawLog.findMany({
    where: { deviceId: data.deviceId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
    select: { id: true },
  });
  const keepIds = keepRows.map((r) => r.id);
  if (keepIds.length >= 30) {
    await tx.deviceRawLog.deleteMany({
      where: {
        deviceId: data.deviceId,
        id: { notIn: keepIds },
      },
    });
  }
}

function formatMapping(m: any): any {
  return {
    id: String(m.id),
    deviceId: String(m.deviceId),
    deviceTestCode: String(m.deviceTestCode),
    deviceTestName: m.deviceTestName ?? m.deviceTestCode,
    testCatalogId: String(m.testCatalogId),
    testCatalogCode: m.testCatalog?.code ?? m.testCatalogCode ?? undefined,
    testCatalogName: m.testCatalog?.name ?? m.testCatalogName ?? undefined,
    unit: m.unit ?? m.testCatalog?.unit ?? null,
    multiplier: Number(m.multiplier ?? 1.0),
    createdAt: toIsoString(m.createdAt),
  };
}

function formatDevice(d: any): any {
  return {
    id: String(d.id),
    name: String(d.name || ''),
    brand: String(d.brand || 'Generic'),
    model: String(d.model || ''),
    category: String(d.category || 'CBC'),
    connectionType: String(d.connectionType || 'TCP_IP'),
    protocol: String(d.protocol || 'HL7_V2'),
    ipAddress: d.ipAddress ?? null,
    port: d.port != null ? Number(d.port) : null,
    comPort: d.comPort ?? null,
    baudRate: d.baudRate != null ? Number(d.baudRate) : null,
    dataBits: d.dataBits != null ? Number(d.dataBits) : 8,
    stopBits: d.stopBits != null ? Number(d.stopBits) : 1,
    parity: d.parity ?? 'none',
    filePath: d.filePath ?? null,
    apiKey: String(d.apiKey),
    isActive: d.isActive !== false,
    autoMatchSample: d.autoMatchSample !== false,
    status: String(d.status || 'OFFLINE'),
    lastSeenAt: toIsoString(d.lastSeenAt),
    lastCommunication: toIsoString(d.lastSeenAt ?? d.createdAt),
    notes: d.notes ?? null,
    createdAt: toIsoString(d.createdAt),
    updatedAt: toIsoString(d.updatedAt),
    mappings: Array.isArray(d.mappings) ? d.mappings.map(formatMapping) : [],
  };
}

function formatIncomingResult(r: any): any {
  return {
    id: String(r.id),
    deviceId: String(r.deviceId),
    deviceName: r.deviceName ?? '',
    protocol: r.protocol ?? '',
    sampleNumber: r.sampleNumber ?? null,
    sampleBarcode: r.sampleBarcode ?? null,
    patientName: r.patientName ?? null,
    testCode: String(r.testCode || ''),
    testName: r.testName ?? r.testCode,
    resultValue: String(r.resultValue ?? ''),
    value: String(r.resultValue ?? ''),
    unit: r.unit ?? null,
    flags: r.flags ?? null,
    isAbnormal: Boolean(r.isAbnormal),
    isCritical: Boolean(r.isCritical),
    rawFrame: r.rawFrame ?? null,
    status: String(r.status || 'PENDING'),
    matchedSampleId: r.matchedSampleId ?? null,
    matchedSampleNumber: r.matchedSampleNumber ?? null,
    matchedTestCatalogId: r.matchedTestCatalogId ?? null,
    matchedSampleTestId: r.matchedSampleTestId ?? null,
    appliedAt: toIsoString(r.appliedAt),
    receivedAt: toIsoString(r.receivedAt),
    createdAt: toIsoString(r.receivedAt),
  };
}

function formatRawLog(l: any): any {
  const rawStatus = String(l.status || 'APPLIED');
  return {
    id: String(l.id),
    deviceId: String(l.deviceId),
    deviceName: l.device?.name ?? l.deviceName ?? '',
    deviceBrand: l.device?.brand ?? '',
    deviceModel: l.device?.model ?? '',
    direction: String(l.direction || 'INCOMING'),
    protocol: l.protocol ?? l.device?.protocol ?? '',
    message: String(l.message || ''),
    summary: String(l.message || ''),
    rawPayload: l.rawPayload ?? '',
    parsedCount: l.parsedCount != null ? Number(l.parsedCount) : 0,
    dedupHash: l.dedupHash ?? null,
    status: rawStatus,
    error: l.error ?? null,
    processedAt: toIsoString(l.processedAt),
    createdAt: toIsoString(l.createdAt),
  };
}

export async function listDeviceRawLogsSql(
  params: { limit?: number; status?: string; deviceId?: string } = {}
): Promise<any[]> {
  const limit = clampLimit(params.limit, 50, 200);
  const client = await ensureDbReady();
  const where: Record<string, any> = {};

  const statusFilter = String(params.status || '').trim().toUpperCase();
  if (statusFilter && statusFilter !== 'ALL') {
    if (statusFilter === 'PROCESSED') {
      where.status = { in: ['PROCESSED', 'APPLIED'] };
    } else if (statusFilter === 'UNMATCHED_SAMPLE' || statusFilter === 'UNMATCHED') {
      where.status = { in: ['UNMATCHED_SAMPLE', 'UNMATCHED'] };
    } else {
      where.status = statusFilter;
    }
  }
  if (params.deviceId) {
    where.deviceId = String(params.deviceId).trim();
  }

  const rows = await withSqliteRetry(
    () =>
      client.deviceRawLog.findMany({
        where,
        include: {
          device: {
            select: {
              id: true,
              name: true,
              brand: true,
              model: true,
              protocol: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
      }),
    'device-raw-logs-list'
  );
  return rows.map(formatRawLog);
}

export async function getDeviceRawLogCountsSql(deviceId?: string): Promise<{
  total: number;
  processed: number;
  pending: number;
  unmatched: number;
  error: number;
  duplicate: number;
}> {
  const client = await ensureDbReady();
  const where = deviceId ? { deviceId: String(deviceId).trim() } : undefined;
  const grouped = await withSqliteRetry(
    () =>
      client.deviceRawLog.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
    'device-raw-logs-counts'
  );

  const summary = { total: 0, processed: 0, pending: 0, unmatched: 0, error: 0, duplicate: 0 };
  for (const g of grouped) {
    const cnt = Number(g._count?._all || 0);
    const st = String(g.status || '').toUpperCase();
    summary.total += cnt;
    if (st === 'APPLIED' || st === 'PROCESSED') summary.processed += cnt;
    else if (st === 'PENDING') summary.pending += cnt;
    else if (st === 'UNMATCHED_SAMPLE' || st === 'UNMATCHED') summary.unmatched += cnt;
    else if (st === 'ERROR') summary.error += cnt;
    else if (st === 'DUPLICATE') summary.duplicate += cnt;
  }
  return summary;
}

export async function dismissIncomingResultSql(
  id: string,
  options: { dismissSiblingBatch?: boolean } = {}
): Promise<{ success: boolean; dismissedCount: number; message: string }> {
  const safeId = String(id || '').trim();
  if (!safeId) {
    return { success: false, dismissedCount: 0, message: 'معرّف النتيجة مطلوب' };
  }

  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const inc = await tx.incomingResult.findUnique({ where: { id: safeId } });
        if (!inc) {
          return { success: false, dismissedCount: 0, message: 'النتيجة غير موجودة' };
        }

        const shouldDismissBatch = options.dismissSiblingBatch === true && Boolean(inc.rawFrame);
        if (shouldDismissBatch) {
          const res = await tx.incomingResult.updateMany({
            where: {
              deviceId: inc.deviceId,
              rawFrame: inc.rawFrame,
              status: 'PENDING',
            },
            data: { status: 'IGNORED' },
          });
          const dismissedCount = res.count > 0 ? res.count : 1;
          if (res.count === 0) {
            await tx.incomingResult.update({
              where: { id: inc.id },
              data: { status: 'IGNORED' },
            });
          }
          await requireClinicalAuditInTx(tx, {
            action: 'DEVICE_RESULT_DISMISSED',
            entity: 'DEVICE',
            entityId: inc.deviceId,
            details: {
              summary:
                dismissedCount > 1
                  ? `تجاهل (${dismissedCount}) قراءة واردة من جهاز ${inc.deviceName || inc.deviceId}`
                  : `تجاهل قراءة واردة (${inc.testCode}: ${inc.resultValue}) من جهاز ${inc.deviceName || inc.deviceId}`,
              incomingResultId: inc.id,
              deviceId: inc.deviceId,
              deviceName: inc.deviceName || null,
              sampleNumber: inc.sampleNumber ?? null,
              testCode: inc.testCode,
              resultValue: inc.resultValue,
              dismissedCount,
            },
          });
          return {
            success: true,
            dismissedCount,
            message:
              dismissedCount > 1
                ? `تم تجاهل (${dismissedCount}) قراءة من هذه الحزمة بنجاح`
                : 'تم تجاهل النتيجة بنجاح',
          };
        }

        await tx.incomingResult.update({
          where: { id: inc.id },
          data: { status: 'IGNORED' },
        });
        await requireClinicalAuditInTx(tx, {
          action: 'DEVICE_RESULT_DISMISSED',
          entity: 'DEVICE',
          entityId: inc.deviceId,
          details: {
            summary: `تجاهل قراءة واردة (${inc.testCode}: ${inc.resultValue}) من جهاز ${inc.deviceName || inc.deviceId}`,
            incomingResultId: inc.id,
            deviceId: inc.deviceId,
            deviceName: inc.deviceName || null,
            sampleNumber: inc.sampleNumber ?? null,
            testCode: inc.testCode,
            resultValue: inc.resultValue,
            dismissedCount: 1,
          },
        });
        return { success: true, dismissedCount: 1, message: 'تم تجاهل النتيجة بنجاح' };
      }, SQLITE_TX_OPTIONS),
    'device-incoming-dismiss'
  );
}

export async function listDevicesSql(options: { includeInactive?: boolean } = {}): Promise<any[]> {
  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.labDevice.findMany({
        ...(options.includeInactive ? {} : { where: { isActive: true } }),
        include: {
          mappings: {
            include: { testCatalog: true },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    'devices-list'
  );
  return rows.map(formatDevice);
}

export async function findDeviceSql(idOrKey: string): Promise<any | null> {
  const key = String(idOrKey || '').trim();
  if (!key) return null;

  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () =>
      client.labDevice.findFirst({
        where: { OR: [{ id: key }, { apiKey: key }] },
        include: {
          mappings: {
            include: { testCatalog: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    'device-find'
  );
  return row ? formatDevice(row) : null;
}

/**
 * Fetches device metadata along with strictly bounded (<= 30) recent incoming results and raw communication logs.
 */
export async function getDeviceDetailWithLogsSql(id: string): Promise<{
  device: any;
  incomingResults: any[];
  rawLogs: any[];
} | null> {
  const device = await findDeviceSql(id);
  if (!device) return null;

  const client = await ensureDbReady();
  const [incoming, logs] = await withSqliteRetry(
    () =>
      Promise.all([
        client.incomingResult.findMany({
          where: { deviceId: device.id },
          orderBy: { receivedAt: 'desc' },
          take: 30,
        }),
        client.deviceRawLog.findMany({
          where: { deviceId: device.id },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
      ]),
    'device-detail-logs'
  );

  return {
    device,
    incomingResults: incoming.map(formatIncomingResult),
    rawLogs: logs.map(formatRawLog),
  };
}

export async function createDeviceSql(data: Record<string, any>): Promise<any> {
  const matchedPreset = data.presetId
    ? DEVICE_PRESETS.find((p) => p.id === data.presetId)
    : undefined;

  const isBc30 =
    matchedPreset?.id === 'mindray_bc30' ||
    String(data.model || data.name || '').toUpperCase().includes('BC-30');

  const resolvedConnType =
    data.connectionType === 'TCP_SERVER'
      ? 'TCP_IP'
      : data.connectionType || matchedPreset?.connectionType || (isBc30 ? 'TCP_CLIENT' : 'TCP_IP');
  const resolvedIp =
    data.ipAddress && String(data.ipAddress).trim() !== ''
      ? String(data.ipAddress).trim()
      : matchedPreset?.defaultIpAddress || (isBc30 ? '192.168.1.101' : null);
  const resolvedPort = data.port
    ? Number(data.port)
    : matchedPreset?.defaultPort || (resolvedConnType === 'TCP_CLIENT' ? 5100 : 5000);
  const resolvedProtocol =
    data.protocol === 'HL7'
      ? 'HL7_V2'
      : data.protocol || matchedPreset?.protocol || 'HL7_V2';

  const deviceId = data.id ? String(data.id) : `dev-${crypto.randomUUID()}`;
  const apiKey = crypto.randomBytes(24).toString('hex');
  const presetMappings = data.mappings || matchedPreset?.defaultMappings || [];

  const client = await ensureDbReady();
  const created = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        await tx.labDevice.create({
          data: {
            id: deviceId,
            name: String(
              data.name || (matchedPreset ? `${matchedPreset.brand} ${matchedPreset.model}` : '') || 'جهاز تحليلات جديد'
            ).trim(),
            brand: String(data.brand || matchedPreset?.brand || 'Generic').trim(),
            model: String(data.model || matchedPreset?.model || data.name || '').trim(),
            category: String(data.category || matchedPreset?.category || 'CBC'),
            connectionType: String(resolvedConnType),
            protocol: String(resolvedProtocol),
            ipAddress: resolvedIp,
            port: resolvedPort,
            comPort: data.comPort ?? null,
            baudRate: data.baudRate ? Number(data.baudRate) : 9600,
            dataBits: data.dataBits ? Number(data.dataBits) : 8,
            stopBits: data.stopBits ? Number(data.stopBits) : 1,
            parity: data.parity || 'none',
            filePath: data.filePath ?? null,
            apiKey,
            isActive: data.isActive !== false,
            autoMatchSample: data.autoMatchSample !== false,
            status: 'OFFLINE',
            lastSeenAt: new Date(),
            notes: data.notes ?? null,
          },
        });

        if (Array.isArray(presetMappings) && presetMappings.length > 0) {
          const allCatalogRows = await tx.testCatalog.findMany({
            where: { active: true },
            select: { id: true, code: true, name: true },
          });
          const catById = new Map<string, string>();
          const catByCode = new Map<string, string>();
          for (const row of allCatalogRows) {
            catById.set(String(row.id), String(row.id));
            const upperCode = String(row.code || '').toUpperCase().trim();
            if (upperCode && !catByCode.has(upperCode)) {
              catByCode.set(upperCode, String(row.id));
            }
          }

          const resolvedCategory = String(data.category || matchedPreset?.category || 'CBC').toUpperCase();
          const seenDeviceCodes = new Set<string>();
          for (const m of presetMappings) {
            const devCode = String(m?.deviceTestCode || '').trim();
            if (!devCode) continue;
            const dedupKey = devCode.toUpperCase();
            if (seenDeviceCodes.has(dedupKey)) continue;

            const explicitId = m.testCatalogId || m.catalogId;
            const targetCode = String(m.testCatalogCode || m.catalogCode || '').toUpperCase().trim();
            const allowCbcFallback =
              resolvedCategory === 'CBC' || targetCode === 'CBC' || CBC_PANEL_PARAM_CODES.has(dedupKey);
            const resolvedCatalogId =
              (explicitId && catById.get(String(explicitId))) ||
              (targetCode && catByCode.get(targetCode)) ||
              (targetCode && resolveCatalogIdByAlias(targetCode, resolvedCategory, catByCode)) ||
              (targetCode === 'HB' && catByCode.get('HGB')) ||
              (targetCode === 'HGB' && catByCode.get('HB')) ||
              (allowCbcFallback && targetCode ? catByCode.get('CBC') : null) ||
              null;

            if (!resolvedCatalogId) continue;
            seenDeviceCodes.add(dedupKey);
            await tx.deviceTestMapping.create({
              data: {
                id: `map-${deviceId}-${devCode}-${crypto.randomBytes(2).toString('hex')}`,
                deviceId,
                deviceTestCode: devCode,
                deviceTestName: m.deviceTestName ?? devCode,
                testCatalogId: resolvedCatalogId,
                unit: m.unit ?? null,
                multiplier: m.multiplier ? Number(m.multiplier) : 1.0,
              },
            });
          }
        }

        return tx.labDevice.findUniqueOrThrow({
          where: { id: deviceId },
          include: { mappings: { include: { testCatalog: true } } },
        });
      }, SQLITE_TX_OPTIONS),
    'device-create'
  );

  return formatDevice(created);
}

export async function updateDeviceSql(id: string, data: Record<string, any>): Promise<any | null> {
  const client = await ensureDbReady();
  const updated = await withSqliteRetry(
    async () => {
      const existing = await client.labDevice.findUnique({ where: { id: String(id) } });
      if (!existing) return null;

      return client.labDevice.update({
        where: { id: existing.id },
        data: {
          name: data.name !== undefined ? String(data.name).trim() : existing.name,
          brand: data.brand !== undefined ? String(data.brand).trim() : existing.brand,
          model: data.model !== undefined ? String(data.model).trim() : existing.model,
          category: data.category !== undefined ? String(data.category) : existing.category,
          connectionType:
            data.connectionType !== undefined ? String(data.connectionType) : existing.connectionType,
          protocol: data.protocol !== undefined ? String(data.protocol) : existing.protocol,
          ipAddress: data.ipAddress !== undefined ? (data.ipAddress ?? null) : existing.ipAddress,
          port: data.port !== undefined ? (data.port != null ? Number(data.port) : null) : existing.port,
          comPort: data.comPort !== undefined ? (data.comPort ?? null) : existing.comPort,
          baudRate:
            data.baudRate !== undefined ? (data.baudRate != null ? Number(data.baudRate) : null) : existing.baudRate,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive,
          autoMatchSample:
            data.autoMatchSample !== undefined
              ? Boolean(data.autoMatchSample)
              : existing.autoMatchSample,
          status: data.status !== undefined ? String(data.status) : existing.status,
          notes: data.notes !== undefined ? (data.notes ?? null) : existing.notes,
        },
        include: { mappings: { include: { testCatalog: true } } },
      });
    },
    'device-update'
  );

  return updated ? formatDevice(updated) : null;
}

/**
 * AUD-20 / AUD-56 / AUD-99: Soft-disables a laboratory device (`isActive = false, status = 'OFFLINE'`)
 * inside an atomic transaction instead of hard-deleting it, preventing `ON DELETE CASCADE` wipe of
 * `DeviceTestMapping`, `IncomingResult`, and `DeviceRawLog` forensic histories.
 */
export async function deleteDeviceSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const existing = await tx.labDevice.findFirst({
          where: { id: String(id), isActive: true },
          select: { id: true, name: true, brand: true, model: true },
        });
        if (!existing) return false;
        await tx.labDevice.update({
          where: { id: existing.id },
          data: { isActive: false, status: 'OFFLINE' },
        });
        await recordAuditLogInTx(tx, {
          action: 'DELETE',
          entity: 'DEVICE',
          entityId: existing.id,
          details: `تعطيل/أرشفة جهاز المختبر: ${existing.name} (${existing.brand} ${existing.model})`,
        });
        return true;
      }, SQLITE_TX_OPTIONS),
    'device-soft-disable'
  );
}

export async function addDeviceMappingSql(
  deviceId: string,
  mappingData: {
    deviceTestCode: string;
    deviceTestName?: string;
    testCatalogId: string;
    unit?: string;
    multiplier?: number;
  }
): Promise<any | null> {
  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    async () => {
      const dev = await client.labDevice.findUnique({ where: { id: String(deviceId) } });
      if (!dev) return null;

      return client.deviceTestMapping.upsert({
        where: {
          deviceId_deviceTestCode: {
            deviceId: dev.id,
            deviceTestCode: String(mappingData.deviceTestCode).trim(),
          },
        },
        create: {
          id: `map-${crypto.randomUUID()}`,
          deviceId: dev.id,
          deviceTestCode: String(mappingData.deviceTestCode).trim(),
          deviceTestName: mappingData.deviceTestName ?? mappingData.deviceTestCode,
          testCatalogId: String(mappingData.testCatalogId),
          unit: mappingData.unit ?? null,
          multiplier: mappingData.multiplier ? Number(mappingData.multiplier) : 1.0,
        },
        update: {
          deviceTestName: mappingData.deviceTestName ?? undefined,
          testCatalogId: String(mappingData.testCatalogId),
          unit: mappingData.unit ?? undefined,
          multiplier: mappingData.multiplier ? Number(mappingData.multiplier) : undefined,
        },
        include: { testCatalog: true },
      });
    },
    'device-mapping-add'
  );

  return row ? formatMapping(row) : null;
}

export async function deleteDeviceMappingSql(deviceId: string, mappingId: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    async () => {
      const res = await client.deviceTestMapping.deleteMany({
        where: { id: String(mappingId), deviceId: String(deviceId) },
      });
      return res.count > 0;
    },
    'device-mapping-delete'
  );
}

export async function listIncomingResultsSql(
  params: { limit?: number; status?: string; deviceId?: string } = {}
): Promise<any[]> {
  const limit = clampLimit(params.limit, 50, 200);
  const client = await ensureDbReady();
  const where: Record<string, any> = {};
  if (params.status && params.status !== 'ALL') where.status = String(params.status);
  if (params.deviceId) where.deviceId = String(params.deviceId);

  const rows = await withSqliteRetry(
    () =>
      client.incomingResult.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        take: limit,
      }),
    'device-incoming-list'
  );
  return rows.map(formatIncomingResult);
}

const CBC_PANEL_PARAM_CODES = new Set([
  'WBC',
  'RBC',
  'HGB',
  'HB',
  'HCT',
  'PCV',
  'MCV',
  'MCH',
  'MCHC',
  'RDW',
  'RDW%',
  'RDW-CV',
  'RDW-SD',
  'RDWA',
  'RDW_SD',
  'PLT',
  'MPV',
  'PDW',
  'PDW%',
  'PDW-CV',
  'PDW-SD',
  'PDWA',
  'PDW_SD',
  'PCT',
  'P-LCR',
  'PLCR',
  'P-LCC',
  'PLCC',
  'LYM%',
  'LYM#',
  'LYM',
  'LYMPH%',
  'LYMPH#',
  'MID%',
  'MID#',
  'MID',
  'MXD%',
  'MXD#',
  'GRA%',
  'GRA#',
  'GRA',
  'GRAN%',
  'GRAN#',
  'NEU%',
  'NEU#',
  'NEUT%',
  'NEUT#',
  'MON%',
  'MON#',
  'MONO%',
  'MONO#',
  'EOS%',
  'EOS#',
  'BAS%',
  'BAS#',
  'BASO%',
  'BASO#',
]);

// Category-scoped clinical synonym groups for automatic analyzer code matching.
// Strictly scoped by device category so domain-specific codes never cross-collide
// (e.g. Chemistry TP = Total Protein vs Immunology TP = Syphilis; CBC PCT = Plateletcrit vs Immunology PCT = Procalcitonin).
const CHEMISTRY_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['FBS', 'GLU-F'],
  ['RBS', 'GLU-R'],
  ['GLU', 'GLUC', 'GLU-G', 'FBS', 'GLU-F', 'RBS', 'GLU-R'],
  ['UREA', 'UR'],
  ['CREA', 'CRE', 'CREA-S', 'CREJ', 'CREAT'],
  ['UA', 'UA1', 'URIC'],
  ['ALT', 'ALTL', 'GPT', 'SGPT'],
  ['AST', 'ASTL', 'GOT', 'SGOT'],
  ['ALP', 'ALKP'],
  ['TBIL', 'T-BIL', 'T-BIL-V', 'TB', 'TSB'],
  ['DBIL', 'D-BIL', 'D-BIL-V', 'DB', 'DIR-BIL'],
  ['IBIL', 'I-BIL', 'INDIR-BIL'],
  ['TP', 'TPROT'],
  ['ALB', 'ALB II', 'ALB2'],
  ['CHOL', 'TC', 'CHO'],
  ['TG', 'TRIG'],
  ['HDL', 'HDL-C'],
  ['LDL', 'LDL-C'],
  ['CA', 'CA1', 'CAL'],
  ['PHOS', 'P', 'IP'],
  ['MG', 'MG II', 'MG-2'],
  ['FE', 'IRON'],
  ['FER', 'FERR', 'FER BIO', 'FERRITIN'],
  ['AMY', 'AMYL', 'Α-AMY', 'A-AMY'],
  ['LIP', 'LIPA'],
  ['CK', 'CPK', 'CK-NAC'],
  ['CKMB', 'CK-MB'],
  ['CRP', 'CRP II', 'CRP-Q', 'HS-CRP'],
  ['HBA1C', 'HBA1C-1', 'HBA1C-2', 'A1C'],
  ['K', 'POTASSIUM'],
  ['ZINC', 'ZN'],
  ['ASO', 'ASOT'],
];

const IMMUNOLOGY_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['T4', 'TT4'],
  ['T3', 'TT3'],
  ['ANTI-TPO', 'TPO', 'TPO-AB', 'TPOAB', 'ATPO'],
  ['ANTI-TG', 'TG-AB', 'TGAB', 'ATG'],
  ['TGL', 'TG', 'THYROGLOBULIN'],
  ['PRL', 'PROL', 'PROLACTIN'],
  ['E2', 'ESTRADIOL'],
  ['PROG', 'PRG', 'P4', 'PG', 'PROGESTERONE'],
  ['TESTO', 'TEST', 'TT', 'TESTOSTERONE'],
  ['FTESTO', 'FREE-TESTO', 'FREE TESTOSTERONE'],
  ['DHEAS', 'DHEA-S'],
  ['BHCG', 'HCG', 'B-HCG', 'Β-HCG', 'HCG/Β-HCG', 'TOTAL HCG', 'BETA-HCG'],
  ['17-OHP', '17OHP', '17-HYDROXYPROGESTERONE'],
  ['ESTRIOL', 'E3', 'UE3'],
  ['VITD', 'VIT-D', 'VD', '25-OH-VD', '25-OH VD', '25-OH VITAMIN D', '25-OH-D', '25OHD', 'VITAMIN D'],
  ['B12', 'VB12', 'VITB12', 'VIT-B12', 'VIT B12', 'VITAMIN B12'],
  ['FOL', 'FOLATE', 'FA'],
  ['FERR', 'FER', 'FERRITIN'],
  ['INS', 'INSULIN'],
  ['CPEP', 'C-PEP', 'CPEPTIDE', 'C-PEPTIDE'],
  ['CORT', 'CORTISOL', 'CORT-AM', 'CORT-PM'],
  ['PTH', 'IPTH', 'INTACT PTH'],
  ['GH', 'HGH'],
  ['IGF1', 'IGF-1'],
  ['CALCITONIN', 'CT'],
  ['ALDO', 'ALDOSTERONE'],
  ['PSA', 'TPSA', 'PSA-TOT'],
  ['FPSA', 'F-PSA', 'PSA-FREE'],
  ['CA125', 'CA-125', 'CA 125'],
  ['CA153', 'CA15-3', 'CA 15-3'],
  ['CA199', 'CA19-9', 'CA 19-9'],
  ['CA724', 'CA72-4', 'CA 72-4'],
  ['CYFRA', 'CYFRA21-1', 'CYFRA 21-1'],
  ['TROP-I', 'CTNI', 'HS-CTNI', 'TNI', 'CARD-TNI', 'TROPONIN I'],
  ['CKMB', 'CK-MB'],
  ['NTPROBNP', 'NT-PROBNP'],
  ['MYO', 'MYOGLOBIN'],
  ['DDIMER', 'D-DIMER'],
  ['PCT', 'PCT-QUANT'],
  ['IL6', 'IL-6'],
  ['HBSAB', 'ANTI-HBS'],
  ['HBEAB', 'ANTI-HBE'],
  ['HBCAB', 'ANTI-HBC', 'ANTI-HBC-TOT'],
  ['HCV', 'HCVAB', 'ANTI-HCV'],
  ['HIV', 'HIV-COMBO', 'HIV AB/AG COMBI'],
  ['TP', 'ANTI-TP', 'SYPH', 'SYPHILIS', 'SYPH-EIA'],
  ['TOXO-G', 'TOXIGG', 'TOXO-IGG', 'TOXO IGG'],
  ['TOXO-M', 'TOXIGM', 'TOXO-IGM', 'TOXO IGM'],
  ['RUB-G', 'RUBIGG', 'RUB-IGG', 'RUBELLA IGG'],
  ['RUB-M', 'RUBIGM', 'RUB-IGM', 'RUBELLA IGM'],
  ['CMV-G', 'CMVIGG', 'CMV-IGG', 'CMV IGG'],
  ['CMV-M', 'CMVIGM', 'CMV-IGM', 'CMV IGM'],
  ['HSV-G', 'HSV-IGG', 'HSV1-IGG', 'HSV-1/2 IGG'],
  ['HSV-M', 'HSV-IGM', 'HSV-1/2 IGM'],
  ['IGE', 'TIGE', 'TOTAL IGE'],
];

const CBC_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['HGB', 'HB'],
  ['HCT', 'PCV'],
];

const AMBIGUOUS_CROSS_CATEGORY_CODES = new Set(['TP', 'PCT', 'TG', 'CT']);

export function getClinicalAliasCandidates(
  rawCode: string,
  deviceCategory?: string | null
): string[] {
  const norm = String(rawCode || '').trim().toUpperCase();
  if (!norm) return [];

  const cat = String(deviceCategory || '').trim().toUpperCase();
  let groups: readonly (readonly string[])[];
  if (cat === 'CBC') {
    groups = CBC_ALIAS_GROUPS;
  } else if (cat === 'IMMUNOLOGY') {
    groups = IMMUNOLOGY_ALIAS_GROUPS;
  } else if (cat === 'CHEMISTRY' || cat === 'ELECTROLYTES') {
    groups = CHEMISTRY_ALIAS_GROUPS;
  } else {
    if (AMBIGUOUS_CROSS_CATEGORY_CODES.has(norm)) return [];
    groups = [...CHEMISTRY_ALIAS_GROUPS, ...IMMUNOLOGY_ALIAS_GROUPS, ...CBC_ALIAS_GROUPS];
  }

  const out: string[] = [];
  const seen = new Set<string>([norm]);
  for (const grp of groups) {
    if (!grp.includes(norm)) continue;
    // Specific glycemic codes (FBS/GLU-F or RBS/GLU-R) stay within their own specific group
    // and must NOT cross-match into the opposite glucose type via the generic GLU group.
    if (
      (norm === 'FBS' || norm === 'GLU-F' || norm === 'RBS' || norm === 'GLU-R') &&
      grp.includes('GLU')
    ) {
      continue;
    }
    for (const candidate of grp) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        out.push(candidate);
      }
    }
  }
  return out;
}

function isBlockedCatalogTargetForCategory(
  catalogCode: string,
  deviceCategory?: string | null
): boolean {
  const norm = String(catalogCode || '').trim().toUpperCase();
  const cat = String(deviceCategory || '').trim().toUpperCase();
  if (cat === 'IMMUNOLOGY' && (norm === 'TP' || norm === 'TG' || norm === 'CT')) return true;
  if (cat === 'CBC' && (norm === 'PCT' || norm === 'MONO')) return true;
  return false;
}

function resolveCatalogIdByAlias(
  targetCode: string,
  deviceCategory: string | null | undefined,
  catByCode: Map<string, string>
): string | null {
  const candidates = getClinicalAliasCandidates(targetCode, deviceCategory);
  for (const cand of candidates) {
    if (isBlockedCatalogTargetForCategory(cand, deviceCategory)) continue;
    const id = catByCode.get(cand);
    if (id) return id;
  }
  return null;
}

function resolveSampleTestByAlias(
  incomingCode: string,
  mappedCatalogCode: string | null | undefined,
  deviceCategory: string | null | undefined,
  sampleTestByCode: Map<string, any>
): any | undefined {
  for (const cand of getClinicalAliasCandidates(incomingCode, deviceCategory)) {
    if (isBlockedCatalogTargetForCategory(cand, deviceCategory)) continue;
    const hit = sampleTestByCode.get(cand);
    if (hit) return hit;
  }
  if (mappedCatalogCode) {
    const mappedNorm = String(mappedCatalogCode).trim().toUpperCase();
    if (mappedNorm && !isBlockedCatalogTargetForCategory(mappedNorm, deviceCategory)) {
      const directMapped = sampleTestByCode.get(mappedNorm);
      if (directMapped) return directMapped;
      for (const cand of getClinicalAliasCandidates(mappedNorm, deviceCategory)) {
        if (isBlockedCatalogTargetForCategory(cand, deviceCategory)) continue;
        const hit = sampleTestByCode.get(cand);
        if (hit) return hit;
      }
    }
  }
  return undefined;
}

const KNOWN_CBC_PROFILE_IDS = new Set([
  'SWELAB_3PART',
  'MINDRAY_3PART',
  'MINDRAY_5PART',
  'SYSMEX_3PART',
  'CUSTOM_CBC',
]);

export function resolveCbcSummaryDeviceProfile(
  deviceRow: { id?: string | null; name?: string | null; model?: string | null; brand?: string | null } | null | undefined,
  itemsMap: Record<string, string>
): string {
  const rawId = String(deviceRow?.id || '').trim();
  if (KNOWN_CBC_PROFILE_IDS.has(rawId)) return rawId;

  const hasFivePartDiff = Boolean(
    itemsMap['EOS%'] ||
      itemsMap['EOS#'] ||
      itemsMap['BAS%'] ||
      itemsMap['BAS#'] ||
      itemsMap['BASO%'] ||
      itemsMap['BASO#'] ||
      itemsMap['MON%'] ||
      itemsMap['MONO%'] ||
      itemsMap['MON#'] ||
      itemsMap['MONO#']
  );
  const meta = `${deviceRow?.brand || ''} ${deviceRow?.model || ''} ${deviceRow?.name || ''}`;
  if (hasFivePartDiff || /5-?\s*part|aha-?5700|bc-?5\d{3}|xn-?\d{3}/i.test(meta)) {
    return 'MINDRAY_5PART';
  }
  if (/swelab|boule|lumi/i.test(meta)) return 'SWELAB_3PART';
  if (/sysmex|xp-?300|kx-?21/i.test(meta)) return 'SYSMEX_3PART';
  return 'MINDRAY_3PART';
}

function extractHistogramsFromRawFrame(
  protocol: string | null | undefined,
  rawFrame: string | null | undefined,
  preferredSampleNumber?: number | null
): CbcHistogramData | null {
  if (!rawFrame || !String(rawFrame).trim()) return null;
  try {
    const parsedMsgs = parseDeviceMessages(protocol || 'HL7_V2', rawFrame);
    if (preferredSampleNumber != null && Number.isFinite(Number(preferredSampleNumber))) {
      const exact = parsedMsgs.find(
        (m) => m.sampleNumber === Number(preferredSampleNumber) && sanitizeHistograms(m.histograms)
      );
      if (exact?.histograms) return sanitizeHistograms(exact.histograms);
    }
    for (const msg of parsedMsgs) {
      const clean = sanitizeHistograms(msg.histograms);
      if (clean) return clean;
    }
  } catch {
    // Best-effort histogram extraction from stored rawFrame
  }
  return null;
}

/**
 * Batch 3B (AUD-33): Computes enteredById/enteredAt, modifiedById/modifiedAt, and
 * verifiedById/verifiedAt for analyzer-applied SampleTest rows without overwriting
 * the original entry attribution when an existing result is modified or force-overwritten.
 */
function buildDeviceSampleTestActorFields(params: {
  existing?: {
    resultValue?: string | null;
    enteredById?: string | null;
    enteredAt?: Date | null;
    modifiedById?: string | null;
    modifiedAt?: Date | null;
    verifiedById?: string | null;
    verifiedAt?: Date | null;
  } | null;
  actorId: string;
  now: Date;
  forceOverwriteVerified?: boolean;
}) {
  const { existing, actorId, now, forceOverwriteVerified } = params;
  const hadPreviousValue = Boolean(
    existing &&
      existing.resultValue !== null &&
      existing.resultValue !== undefined &&
      String(existing.resultValue).trim() !== ''
  );
  return {
    enteredById: hadPreviousValue ? (existing?.enteredById ?? actorId) : actorId,
    enteredAt: hadPreviousValue ? (existing?.enteredAt ?? now) : now,
    modifiedById: hadPreviousValue ? actorId : (existing?.modifiedById ?? null),
    modifiedAt: hadPreviousValue ? now : (existing?.modifiedAt ?? null),
    verifiedById: forceOverwriteVerified ? actorId : (existing?.verifiedById ?? null),
    verifiedAt: forceOverwriteVerified ? now : (existing?.verifiedAt ?? null),
  };
}

export interface ApplyIncomingResultOptions {
  forceOverwrite?: boolean;
  applySiblingBatch?: boolean;
}

export async function applyIncomingResultSql(
  incomingResultId: string,
  sampleId: string,
  testCatalogId?: string | null,
  options: ApplyIncomingResultOptions = {}
): Promise<{
  success: boolean;
  message: string;
  warning?: string;
  locked?: boolean;
  appliedItems?: number;
  skippedVerifiedItems?: number;
  histogramsSaved?: boolean;
  reagentAlerts?: ReagentDeductionAlert[];
  sample?: any;
}> {
  const client = await ensureDbReady();
  let sampleDay = '';
  const forceOverwrite = Boolean(options?.forceOverwrite);
  const explicitCatalogId = testCatalogId ? String(testCatalogId).trim() : '';

  const outcome = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const inc = await tx.incomingResult.findUnique({ where: { id: String(incomingResultId) } });
        if (!inc) return { success: false, message: 'النتيجة غير موجودة' };

        const sampleRef = String(sampleId || '').trim();
        if (!sampleRef) return { success: false, message: 'يرجى تحديد العينة المطلوبة' };

        let sample = await tx.sample.findFirst({
          where: { id: sampleRef, isDeleted: false },
          include: { patient: true, tests: { include: { test: true } } },
        });
        if (!sample && /^\d+$/.test(sampleRef)) {
          sample = await tx.sample.findFirst({
            where: { sampleNumber: Number(sampleRef), isDeleted: false },
            include: { patient: true, tests: { include: { test: true } } },
          });
        }
        if (!sample) return { success: false, message: 'العينة غير موجودة' };

        const sampleLocked = isSampleLockedForAutoOverwrite(sample);
        if (sampleLocked && !forceOverwrite) {
          return {
            success: false,
            locked: true,
            message:
              'العينة مطبوعة أو معتمدة/مسلّمة مسبقاً ولا يمكن استبدال نتائجها تلقائياً بدون تأكيد المشرف الصريح (forceOverwrite)',
            warning:
              'هذه العينة مطبوعة أو معتمدة مسبقاً — يرجى تأكيد المدير أو الطبيب المختص الصريح (forceOverwrite) قبل استبدال نتائجها',
          };
        }

        const preOverwriteSnapshot = sampleLocked
          ? {
              reportVersion: Number((sample as any).reportVersion || 1),
              status: sample.status,
              printedAt: toIsoString((sample as any).printedAt),
              printCount: Number((sample as any).printCount || 0),
              tests: (sample.tests || []).map((t: any) => ({
                sampleTestId: t.id,
                testId: t.testId,
                code: t.test?.code ?? null,
                name: t.test?.name ?? null,
                resultValue: t.resultValue ?? null,
                status: t.status,
              })),
            }
          : null;

        const deviceRow = inc.deviceId
          ? await tx.labDevice.findUnique({
              where: { id: inc.deviceId },
              include: { mappings: { include: { testCatalog: true } } },
            })
          : null;
        const mappings = deviceRow?.mappings || [];

        const now = new Date();
        let didCreateSampleTest = false;
        let createdPriceDelta = 0;
        let appliedItems = 0;
        let skippedVerifiedItems = 0;
        let overwroteLocked = false;
        const auditChanges: Array<{
          sampleTestId: string;
          testId: string;
          code: string | null;
          oldValue: string | null;
          newValue: string;
          oldStatus: string | null;
          newStatus: string;
        }> = [];
        const resolvedDeviceName = inc.deviceName || deviceRow?.name || 'Analyzer';
        const fallbackDeviceActor = `device:${inc.deviceId || deviceRow?.id || 'analyzer'}`;
        const resolvedActorId = hasActiveAuditActorScope()
          ? (getAuditActor().userId ?? fallbackDeviceActor)
          : fallbackDeviceActor;

        const sampleTestByTestId = new Map<string, any>(sample.tests.map((t) => [t.testId, t]));
        const sampleTestByCode = new Map<string, any>(
          sample.tests
            .filter((t) => t.test?.code)
            .map((t) => [String(t.test!.code).toUpperCase(), t])
        );
        const cbcRow =
          sampleTestByCode.get('CBC') ||
          sample.tests.find((t) => String(t.test?.name || '').toUpperCase().includes('CBC'));

        // Legacy explicit single testCatalogId path (still enforces VERIFIED/DELIVERED lock!)
        if (explicitCatalogId) {
          const catTest = await tx.testCatalog.findUnique({ where: { id: explicitCatalogId } });
          if (!catTest) return { success: false, message: 'الفحص غير موجود في الكتالوج' };

          const st = sampleTestByTestId.get(catTest.id);
          const itemLocked = Boolean(
            st && isSampleTestLockedForAutoOverwrite(sample, st.status)
          );
          if (itemLocked && !forceOverwrite) {
            return {
              success: false,
              locked: true,
              skippedVerifiedItems: 1,
              message:
                'الفحص المحدد معتمد أو مسلّم مسبقاً (VERIFIED/DELIVERED) ولا يمكن استبداله بدون تأكيد الفني الصريح',
              warning: 'هذا الفحص معتمد مسبقاً — يرجى تأكيد الفني الصريح لتجاوز القفل',
            };
          }

          let stId = st?.id;
          const normalizedIncValue = formatSmartAnalyzerResultValue(String(inc.resultValue ?? ''));
          if (!normalizedIncValue.trim()) return { success: false, message: 'لا يمكن تطبيق قراءة فارغة' };
          const nextStStatus = st && st.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED';
          if (st) {
            if (itemLocked || sampleLocked) overwroteLocked = true;
            await tx.sampleTest.update({
              where: { id: st.id },
              data: {
                resultValue: normalizedIncValue,
                isAbnormal: Boolean(inc.isAbnormal),
                isCritical: Boolean(inc.isCritical),
                status: nextStStatus,
                isAutoImported: true,
                importedFrom: resolvedDeviceName,
                importedAt: now,
                ...buildDeviceSampleTestActorFields({
                  existing: st,
                  actorId: resolvedActorId,
                  now,
                  forceOverwriteVerified: forceOverwrite && (itemLocked || sampleLocked),
                }),
              },
            });
            auditChanges.push({
              sampleTestId: st.id,
              testId: catTest.id,
              code: catTest.code ?? inc.testCode ?? null,
              oldValue: st.resultValue ?? null,
              newValue: normalizedIncValue,
              oldStatus: st.status ?? null,
              newStatus: nextStStatus,
            });
          } else {
            if (sampleLocked) overwroteLocked = true;
            stId = `st-${crypto.randomUUID()}`;
            await tx.sampleTest.create({
              data: {
                id: stId,
                sampleId: sample.id,
                testId: catTest.id,
                resultValue: normalizedIncValue,
                isAbnormal: Boolean(inc.isAbnormal),
                isCritical: Boolean(inc.isCritical),
                status: 'COMPLETED',
                isAutoImported: true,
                importedFrom: resolvedDeviceName,
                importedAt: now,
                ...buildDeviceSampleTestActorFields({
                  existing: null,
                  actorId: resolvedActorId,
                  now,
                  forceOverwriteVerified: forceOverwrite && sampleLocked,
                }),
                priceAtTime: Number(catTest.price || 0),
                costAtTime: Number(catTest.costEstimate || 0),
                refRangeLow: catTest.refRangeLow,
                refRangeHigh: catTest.refRangeHigh,
                refRangeText: catTest.refRangeText,
                unit: catTest.unit,
                notes: `[مستورد آلياً من جهاز ${inc.deviceName || 'التحليل'}]`,
              },
            });
            auditChanges.push({
              sampleTestId: stId,
              testId: catTest.id,
              code: catTest.code ?? inc.testCode ?? null,
              oldValue: null,
              newValue: normalizedIncValue,
              oldStatus: null,
              newStatus: 'COMPLETED',
            });
            didCreateSampleTest = true;
            createdPriceDelta = Number(catTest.price || 0);
          }

          if (didCreateSampleTest) {
            sampleDay = toLocalDayString(sample.createdAt);
            const nextPriceTotal = Number(sample.priceTotal || 0) + createdPriceDelta;
            const nextRemaining = Math.max(
              0,
              nextPriceTotal - Number(sample.discount || 0) - Number(sample.paidAmount || 0)
            );
            await tx.sample.update({
              where: { id: sample.id },
              data: { priceTotal: nextPriceTotal, remainingAmount: nextRemaining },
            });
          }

          let histogramsSaved = false;
          const extractedHist = extractHistogramsFromRawFrame(
            inc.protocol || deviceRow?.protocol,
            inc.rawFrame,
            inc.sampleNumber
          );
          if (extractedHist) {
            const saved = await saveSampleCbcHistogramsInTx(tx, sample.id, extractedHist, {
              deviceName: inc.deviceName || deviceRow?.name || undefined,
              receivedAt: now.toISOString(),
            });
            histogramsSaved = Boolean(saved);
          }

          const refreshed = await tx.sampleTest.findMany({ where: { sampleId: sample.id } });
          const allDone =
            refreshed.length > 0 &&
            refreshed.every((t) => t.status === 'COMPLETED' || t.status === 'VERIFIED');
          const nextStatus = sampleLocked
            ? sample.status
            : allDone
            ? 'READY'
            : sample.status === 'RECEIVED'
            ? 'IN_PROGRESS'
            : sample.status;

          const shouldCreateDeviceAmendment = Boolean(forceOverwrite && overwroteLocked && preOverwriteSnapshot);
          const nextDeviceReportVersion = shouldCreateDeviceAmendment
            ? Number((sample as any).reportVersion || 1) + 1
            : Number((sample as any).reportVersion || 1);
          const deviceAmendReason = `تحديث إجباري من جهاز التحليل (${resolvedDeviceName}) لعينة مقفولة`;

          if (shouldCreateDeviceAmendment) {
            const actorInfo = hasActiveAuditActorScope() ? getAuditActor() : null;
            await tx.sampleAmendment.create({
              data: {
                sampleId: sample.id,
                version: nextDeviceReportVersion,
                reason: deviceAmendReason,
                previousSnapshotJson: JSON.stringify(preOverwriteSnapshot),
                changesJson: JSON.stringify(auditChanges),
                amendedById: actorInfo?.userId ?? resolvedActorId,
                amendedByName: actorInfo?.userName ?? resolvedDeviceName,
                createdAt: now,
              },
            });
          }

          const updatedSample = await tx.sample.update({
            where: { id: sample.id },
            data: {
              updatedAt: nextResultTimestamp(sample),
              status: nextStatus,
              ...(shouldCreateDeviceAmendment
                ? {
                    reportVersion: nextDeviceReportVersion,
                    lastAmendmentReason: deviceAmendReason,
                  }
                : {}),
            },
            include: { patient: true, tests: { include: { test: true } } },
          });

          await tx.incomingResult.update({
            where: { id: inc.id },
            data: {
              status: 'APPLIED',
              matchedSampleId: sample.id,
              matchedSampleNumber: sample.sampleNumber,
              matchedTestCatalogId: catTest.id,
              matchedSampleTestId: stId,
              appliedAt: now,
            },
          });

          const reagentAlerts = await deductReagentsForCompletedTestsInTx(
            tx,
            { sampleId: sample.id, sampleNumber: sample.sampleNumber },
            [{ sampleTestId: stId, testId: catTest.id, code: catTest.code ?? null }]
          );

          await requireClinicalAuditInTx(tx, {
            action: forceOverwrite && overwroteLocked ? 'DEVICE_FORCE_OVERWRITE' : 'DEVICE_RESULT_APPLIED',
            entity: 'SAMPLE',
            entityId: sample.id,
            details: {
              summary:
                forceOverwrite && overwroteLocked
                  ? `استبدال إجباري (forceOverwrite) لنتيجة معتمدة في العينة #${sample.sampleNumber} من جهاز ${resolvedDeviceName}`
                  : `تطبيق نتيجة واردة من جهاز ${resolvedDeviceName} على العينة #${sample.sampleNumber}`,
              sampleNumber: sample.sampleNumber,
              deviceId: inc.deviceId,
              deviceName: resolvedDeviceName,
              forceOverwrite,
              overwroteLocked,
              appliedItems: 1,
              changes: auditChanges,
            },
          });

          return {
            success: true,
            appliedItems: 1,
            skippedVerifiedItems: 0,
            histogramsSaved,
            reagentAlerts,
            message:
              sampleLocked && forceOverwrite
                ? `تم إسناد النتيجة وتحديث العينة المعتمدة #${sample.sampleNumber} بناءً على تأكيد الفني`
                : 'تم إسناد النتيجة وتحديث العينة بنجاح',
            ...(sampleLocked && forceOverwrite
              ? { warning: 'تنبيه: تم تحديث نتيجة عينة معتمدة/مسلّمة مسبقاً بناءً على تأكيد الفني الصريح' }
              : {}),
            sample: updatedSample,
          };
        }

        // 1-click Inbox assignment path (auto-maps single item OR full analyzer batch sharing rawFrame)
        let batchRows = [inc];
        if (options.applySiblingBatch !== false && inc.rawFrame) {
          const siblings = await tx.incomingResult.findMany({
            where: {
              deviceId: inc.deviceId,
              rawFrame: inc.rawFrame,
              status: 'PENDING',
            },
            orderBy: { receivedAt: 'asc' },
          });
          if (siblings.length > 0) {
            const seen = new Set(siblings.map((s) => s.id));
            batchRows = seen.has(inc.id) ? siblings : [inc, ...siblings];
          }
        }

        const cbcComponentMap: Record<string, string> = {};
        const isCbcBatch = Boolean(
          cbcRow &&
            (deviceRow?.category === 'CBC' ||
              batchRows.some((r) => CBC_PANEL_PARAM_CODES.has(String(r.testCode || '').toUpperCase())))
        );

        const appliedRowMeta: Array<{
          rowId: string;
          testCatalogId: string | null;
          sampleTestId: string | null;
        }> = [];
        const pendingCbcRows: typeof batchRows = [];

        for (const row of batchRows) {
          const code = String(row.testCode || '').trim().toUpperCase();
          if (!code) continue;
          const normalizedRowValue = formatSmartAnalyzerResultValue(String(row.resultValue ?? ''));
          if (!normalizedRowValue.trim()) continue;
          cbcComponentMap[code] = normalizedRowValue;

          const mapping = mappings.find((m) => m.deviceTestCode.toUpperCase() === code);
          const allowDirectCodeMatch = !isBlockedCatalogTargetForCategory(code, deviceRow?.category);
          let matchedSt =
            (mapping ? sampleTestByTestId.get(mapping.testCatalogId) : undefined) ||
            (row.matchedTestCatalogId ? sampleTestByTestId.get(row.matchedTestCatalogId) : undefined) ||
            (allowDirectCodeMatch ? sampleTestByCode.get(code) : undefined) ||
            resolveSampleTestByAlias(
              code,
              mapping?.testCatalog?.code,
              deviceRow?.category,
              sampleTestByCode
            );

          // Never write a single component into the composite CBC result.
          if (isCbcBatch && cbcRow && matchedSt?.id === cbcRow.id) {
            pendingCbcRows.push(row);
            continue;
          }
          if (matchedSt) {
            const lockedItem = isSampleTestLockedForAutoOverwrite(
              sample,
              matchedSt.status
            );
            if (lockedItem && !forceOverwrite) {
              skippedVerifiedItems += 1;
              continue;
            }
            if (lockedItem || sampleLocked) overwroteLocked = true;
            const nextStStatus =
              matchedSt.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED';
            await tx.sampleTest.update({
              where: { id: matchedSt.id },
              data: {
                resultValue: normalizedRowValue,
                isAbnormal: Boolean(row.isAbnormal),
                isCritical: Boolean(row.isCritical),
                status: nextStStatus,
                isAutoImported: true,
                importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                importedAt: now,
                ...buildDeviceSampleTestActorFields({
                  existing: matchedSt,
                  actorId: resolvedActorId,
                  now,
                  forceOverwriteVerified: forceOverwrite && (lockedItem || sampleLocked),
                }),
              },
            });
            auditChanges.push({
              sampleTestId: matchedSt.id,
              testId: matchedSt.testId,
              code: matchedSt.test?.code ?? code,
              oldValue: matchedSt.resultValue ?? null,
              newValue: normalizedRowValue,
              oldStatus: matchedSt.status ?? null,
              newStatus: nextStStatus,
            });
            appliedItems += 1;
            appliedRowMeta.push({
              rowId: row.id,
              testCatalogId: matchedSt.testId,
              sampleTestId: matchedSt.id,
            });
            continue;
          }

          if (isCbcBatch && cbcRow && CBC_PANEL_PARAM_CODES.has(code)) {
            pendingCbcRows.push(row);
            continue;
          }

          // Resolve catalog entry so an unmatched test can be added to the selected sample
          let catTest = mapping?.testCatalog || null;
          if (!catTest && row.matchedTestCatalogId) {
            catTest = await tx.testCatalog.findUnique({ where: { id: row.matchedTestCatalogId } });
          }
          if (!catTest && allowDirectCodeMatch) {
            catTest = await tx.testCatalog.findFirst({ where: { code } });
          }
          if (!catTest) {
            const aliasCodes = getClinicalAliasCandidates(code, deviceRow?.category).filter(
              (c) => !isBlockedCatalogTargetForCategory(c, deviceRow?.category)
            );
            if (aliasCodes.length > 0) {
              const aliasMatches = await tx.testCatalog.findMany({
                where: { code: { in: aliasCodes }, active: true },
              });
              const byUpper = new Map(aliasMatches.map((t) => [String(t.code || '').toUpperCase(), t]));
              for (const aliasCode of aliasCodes) {
                const hit = byUpper.get(aliasCode);
                if (hit) {
                  catTest = hit;
                  break;
                }
              }
            }
          }

          if (catTest) {
            const existingAfterCreate = sampleTestByTestId.get(catTest.id);
            if (existingAfterCreate) {
              const lockedExisting = isSampleTestLockedForAutoOverwrite(
                sample,
                existingAfterCreate.status
              );
              if (lockedExisting && !forceOverwrite) {
                skippedVerifiedItems += 1;
                continue;
              }
              if (lockedExisting || sampleLocked) overwroteLocked = true;
              const nextExistingStatus =
                existingAfterCreate.status === 'VERIFIED' && forceOverwrite
                  ? 'VERIFIED'
                  : 'COMPLETED';
              await tx.sampleTest.update({
                where: { id: existingAfterCreate.id },
                data: {
                  resultValue: normalizedRowValue,
                  isAbnormal: Boolean(row.isAbnormal),
                  isCritical: Boolean(row.isCritical),
                  status: nextExistingStatus,
                  isAutoImported: true,
                  importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  ...buildDeviceSampleTestActorFields({
                    existing: existingAfterCreate,
                    actorId: resolvedActorId,
                    now,
                    forceOverwriteVerified: forceOverwrite && (lockedExisting || sampleLocked),
                  }),
                },
              });
              auditChanges.push({
                sampleTestId: existingAfterCreate.id,
                testId: catTest.id,
                code: catTest.code ?? code,
                oldValue: existingAfterCreate.resultValue ?? null,
                newValue: normalizedRowValue,
                oldStatus: existingAfterCreate.status ?? null,
                newStatus: nextExistingStatus,
              });
              appliedItems += 1;
              appliedRowMeta.push({
                rowId: row.id,
                testCatalogId: catTest.id,
                sampleTestId: existingAfterCreate.id,
              });
            } else {
              if (sampleLocked) overwroteLocked = true;
              const newStId = `st-${crypto.randomUUID()}`;
              const createdSt = await tx.sampleTest.create({
                data: {
                  id: newStId,
                  sampleId: sample.id,
                  testId: catTest.id,
                  resultValue: normalizedRowValue,
                  isAbnormal: Boolean(row.isAbnormal),
                  isCritical: Boolean(row.isCritical),
                  status: 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  ...buildDeviceSampleTestActorFields({
                    existing: null,
                    actorId: resolvedActorId,
                    now,
                    forceOverwriteVerified: forceOverwrite && sampleLocked,
                  }),
                  priceAtTime: Number(catTest.price || 0),
                  costAtTime: Number(catTest.costEstimate || 0),
                  refRangeLow: catTest.refRangeLow,
                  refRangeHigh: catTest.refRangeHigh,
                  refRangeText: catTest.refRangeText,
                  unit: catTest.unit,
                  notes: `[مستورد آلياً من جهاز ${row.deviceName || deviceRow?.name || 'التحليل'}]`,
                },
              });
              auditChanges.push({
                sampleTestId: newStId,
                testId: catTest.id,
                code: catTest.code ?? code,
                oldValue: null,
                newValue: normalizedRowValue,
                oldStatus: null,
                newStatus: 'COMPLETED',
              });
              sampleTestByTestId.set(catTest.id, createdSt);
              if (catTest.code) sampleTestByCode.set(String(catTest.code).toUpperCase(), createdSt);
              didCreateSampleTest = true;
              createdPriceDelta += Number(catTest.price || 0);
              appliedItems += 1;
              appliedRowMeta.push({
                rowId: row.id,
                testCatalogId: catTest.id,
                sampleTestId: newStId,
              });
            }
          }
        }

        // Apply composite CBC panel if present on sample
        if (isCbcBatch && cbcRow && Object.keys(cbcComponentMap).length > 0) {
          const cbcLocked = isSampleTestLockedForAutoOverwrite(sample, cbcRow.status);
          if (cbcLocked && !forceOverwrite) {
            skippedVerifiedItems += Math.max(1, pendingCbcRows.length);
          } else {
            const cbcVal = buildCbcSummaryFromAnalyzerItems(
              cbcComponentMap,
              resolveCbcSummaryDeviceProfile(deviceRow, cbcComponentMap)
            );
            if (cbcVal) {
              if (cbcLocked || sampleLocked) overwroteLocked = true;
              const nextCbcStatus =
                cbcRow.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED';
              await tx.sampleTest.update({
                where: { id: cbcRow.id },
                data: {
                  resultValue: cbcVal,
                  status: nextCbcStatus,
                  isAutoImported: true,
                  importedFrom: inc.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  ...buildDeviceSampleTestActorFields({
                    existing: cbcRow,
                    actorId: resolvedActorId,
                    now,
                    forceOverwriteVerified: forceOverwrite && (cbcLocked || sampleLocked),
                  }),
                },
              });
              auditChanges.push({
                sampleTestId: cbcRow.id,
                testId: cbcRow.testId,
                code: cbcRow.test?.code ?? 'CBC',
                oldValue: cbcRow.resultValue ?? null,
                newValue: cbcVal,
                oldStatus: cbcRow.status ?? null,
                newStatus: nextCbcStatus,
              });
              for (const row of pendingCbcRows) {
                appliedRowMeta.push({
                  rowId: row.id,
                  testCatalogId: cbcRow.testId,
                  sampleTestId: cbcRow.id,
                });
                appliedItems += 1;
              }
              if (appliedItems === 0) appliedItems = 1;
            }
          }
        }

        if (appliedItems === 0) {
          if (skippedVerifiedItems > 0) {
            return {
              success: false,
              locked: true,
              skippedVerifiedItems,
              message:
                'النتيجة المستهدفة معتمدة أو مسلّمة مسبقاً (VERIFIED/DELIVERED) — يتطلب تأكيد الفني الصريح لتجاوز القفل',
              warning: 'توجد نتائج معتمدة أو مسلّمة مسبقاً لم يتم استبدالها',
            };
          }
          return {
            success: false,
            message:
              'تعذر مطابقة أكواد فحوصات هذه الحزمة مع الكتالوج — يرجى ربط كود الجهاز من تبويب مطابقة الأكواد أولاً',
          };
        }

        if (didCreateSampleTest && createdPriceDelta > 0) {
          sampleDay = toLocalDayString(sample.createdAt);
          const nextPriceTotal = Number(sample.priceTotal || 0) + createdPriceDelta;
          const nextRemaining = Math.max(
            0,
            nextPriceTotal - Number(sample.discount || 0) - Number(sample.paidAmount || 0)
          );
          await tx.sample.update({
            where: { id: sample.id },
            data: { priceTotal: nextPriceTotal, remainingAmount: nextRemaining },
          });
        }

        // Persist CBC histograms from rawFrame into SystemKV when present
        let histogramsSaved = false;
        const extractedHist = extractHistogramsFromRawFrame(
          inc.protocol || deviceRow?.protocol,
          inc.rawFrame,
          inc.sampleNumber
        );
        if (extractedHist) {
          const saved = await saveSampleCbcHistogramsInTx(tx, sample.id, extractedHist, {
            deviceName: inc.deviceName || deviceRow?.name || undefined,
            receivedAt: now.toISOString(),
          });
          histogramsSaved = Boolean(saved);
        }

        for (const meta of appliedRowMeta) {
          await tx.incomingResult.update({
            where: { id: meta.rowId },
            data: {
              status: 'APPLIED',
              matchedSampleId: sample.id,
              matchedSampleNumber: sample.sampleNumber,
              matchedTestCatalogId: meta.testCatalogId,
              matchedSampleTestId: meta.sampleTestId,
              appliedAt: now,
            },
          });
        }

        const refreshed = await tx.sampleTest.findMany({ where: { sampleId: sample.id } });
        const allDone =
          refreshed.length > 0 &&
          refreshed.every((t) => t.status === 'COMPLETED' || t.status === 'VERIFIED');
        const nextStatus = sampleLocked
          ? sample.status
          : allDone
          ? 'READY'
          : sample.status === 'RECEIVED'
          ? 'IN_PROGRESS'
          : sample.status;

        const completedDeductionList = appliedRowMeta
          .filter((m) => m.sampleTestId && m.testCatalogId)
          .map((m) => ({
            sampleTestId: m.sampleTestId!,
            testId: m.testCatalogId!,
            code: null as string | null,
          }));
        const reagentAlerts =
          completedDeductionList.length > 0
            ? await deductReagentsForCompletedTestsInTx(
                tx,
                { sampleId: sample.id, sampleNumber: sample.sampleNumber },
                completedDeductionList
              )
            : ([] as ReagentDeductionAlert[]);

        const shouldCreateBatchAmendment = Boolean(forceOverwrite && overwroteLocked && preOverwriteSnapshot);
        const nextBatchReportVersion = shouldCreateBatchAmendment
          ? Number((sample as any).reportVersion || 1) + 1
          : Number((sample as any).reportVersion || 1);
        const batchAmendReason = `تحديث إجباري من جهاز التحليل (${resolvedDeviceName}) لعينة مقفولة`;

        if (shouldCreateBatchAmendment) {
          const actorInfo = hasActiveAuditActorScope() ? getAuditActor() : null;
          await tx.sampleAmendment.create({
            data: {
              sampleId: sample.id,
              version: nextBatchReportVersion,
              reason: batchAmendReason,
              previousSnapshotJson: JSON.stringify(preOverwriteSnapshot),
              changesJson: JSON.stringify(auditChanges),
              amendedById: actorInfo?.userId ?? resolvedActorId,
              amendedByName: actorInfo?.userName ?? resolvedDeviceName,
              createdAt: now,
            },
          });
        }

        const updatedSample = await tx.sample.update({
          where: { id: sample.id },
          data: {
            updatedAt: nextResultTimestamp(sample),
            status: nextStatus,
            ...(shouldCreateBatchAmendment
              ? {
                  reportVersion: nextBatchReportVersion,
                  lastAmendmentReason: batchAmendReason,
                }
              : {}),
          },
          include: { patient: true, tests: { include: { test: true } } },
        });

        await requireClinicalAuditInTx(tx, {
          action: forceOverwrite && overwroteLocked ? 'DEVICE_FORCE_OVERWRITE' : 'DEVICE_RESULT_APPLIED',
          entity: 'SAMPLE',
          entityId: sample.id,
          details: {
            summary:
              forceOverwrite && overwroteLocked
                ? `استبدال إجباري (forceOverwrite) لـ (${appliedItems}) قراءة في العينة المعتمدة #${sample.sampleNumber} من جهاز ${resolvedDeviceName}`
                : `تطبيق (${appliedItems}) قراءة واردة من جهاز ${resolvedDeviceName} على العينة #${sample.sampleNumber}`,
            sampleNumber: sample.sampleNumber,
            deviceId: inc.deviceId,
            deviceName: resolvedDeviceName,
            forceOverwrite,
            overwroteLocked,
            appliedItems,
            skippedVerifiedItems,
            changes: auditChanges,
          },
        });

        if (sampleDay) {
          await recomputeDailyFinancialSummariesInTx(tx, [sampleDay]);
        }

        return {
          success: true,
          appliedItems,
          skippedVerifiedItems,
          histogramsSaved,
          reagentAlerts,
          message:
            sampleLocked && forceOverwrite
              ? `تم إسناد (${appliedItems}) قراءة وتحديث العينة المعتمدة #${sample.sampleNumber} بناءً على تأكيد الفني`
              : `تم ربط وتنزيل (${appliedItems}) قراءة للعينة #${sample.sampleNumber} بنجاح`,
          ...(sampleLocked && forceOverwrite
            ? { warning: 'تنبيه: تم تحديث نتائج عينة معتمدة/مسلّمة مسبقاً بناءً على تأكيد الفني الصريح' }
            : skippedVerifiedItems > 0
            ? { warning: `تم تخطي (${skippedVerifiedItems}) فحص معتمد مسبقاً لحمايته من الاستبدال` }
            : {}),
          sample: updatedSample,
        };
      }, SQLITE_TX_OPTIONS),
    'device-apply-incoming'
  );

  if (outcome.success) invalidateSampleQueueStatsCache();
  return outcome;
}

export function buildCbcSummaryFromAnalyzerItems(
  itemsMap: Record<string, string>,
  deviceId = 'MINDRAY_3PART'
): string {
  const cleanVal = (v?: string): string => {
    const s = String(v ?? '').trim();
    return s;
  };
  const show = (v: string): string => v || '-';

  const rbc = cleanVal(itemsMap['RBC']);
  const hgb = cleanVal(itemsMap['HGB'] || itemsMap['HB']);
  const hct = cleanVal(itemsMap['HCT'] || itemsMap['PCV']);
  const mcv = cleanVal(itemsMap['MCV']);
  const mch = cleanVal(itemsMap['MCH']);
  const mchc = cleanVal(itemsMap['MCHC']);
  const rdw = cleanVal(itemsMap['RDW%'] || itemsMap['RDW-CV'] || itemsMap['RDW']);
  const rdwSd = cleanVal(itemsMap['RDWA'] || itemsMap['RDWa'] || itemsMap['RDW-SD'] || itemsMap['RDW_SD']);
  const plt = cleanVal(itemsMap['PLT']);
  const mpv = cleanVal(itemsMap['MPV']);
  const pdw = cleanVal(itemsMap['PDW%'] || itemsMap['PDW-CV'] || itemsMap['PDW']);
  const pdwSd = cleanVal(itemsMap['PDWA'] || itemsMap['PDWa'] || itemsMap['PDW-SD'] || itemsMap['PDW_SD']);
  const pct = cleanVal(itemsMap['PCT']);
  const plcr = cleanVal(itemsMap['P-LCR'] || itemsMap['PLCR']);
  const plcc = cleanVal(itemsMap['P-LCC'] || itemsMap['PLCC']);
  const wbc = cleanVal(itemsMap['WBC']);

  const graP = cleanVal(itemsMap['GRA%'] || itemsMap['GRAN%'] || itemsMap['NEU%'] || itemsMap['NEUT%']);
  const graA = cleanVal(itemsMap['GRA'] || itemsMap['GRA#'] || itemsMap['GRAN#'] || itemsMap['NEU#'] || itemsMap['NEUT#']);
  const lymP = cleanVal(itemsMap['LYM%'] || itemsMap['LYMPH%']);
  const lymA = cleanVal(itemsMap['LYM'] || itemsMap['LYM#'] || itemsMap['LYMPH#']);
  const midP = cleanVal(itemsMap['MID%'] || itemsMap['MXD%'] || itemsMap['MON%'] || itemsMap['MONO%']);
  const midA = cleanVal(itemsMap['MID'] || itemsMap['MID#'] || itemsMap['MXD#'] || itemsMap['MON#'] || itemsMap['MONO#']);

  const wbcNum = wbc ? parseFloat(wbc) : NaN;
  const hasWbc = Number.isFinite(wbcNum) && wbcNum > 0;
  const graACalc = graA || (hasWbc && parseFloat(graP) > 0 ? ((wbcNum * parseFloat(graP)) / 100).toFixed(2) : '');
  const lymACalc = lymA || (hasWbc && parseFloat(lymP) > 0 ? ((wbcNum * parseFloat(lymP)) / 100).toFixed(2) : '');
  const midACalc = midA || (hasWbc && parseFloat(midP) > 0 ? ((wbcNum * parseFloat(midP)) / 100).toFixed(2) : '');

  const neu = cleanVal(itemsMap['NEU%'] || itemsMap['NEUT%'] || itemsMap['GRAN%'] || graP);
  const lym = cleanVal(itemsMap['LYM%'] || itemsMap['LYMPH%'] || lymP);
  const mon = cleanVal(itemsMap['MON%'] || itemsMap['MONO%'] || itemsMap['MID%'] || midP);
  const eos = cleanVal(itemsMap['EOS%']);
  const bas = cleanVal(itemsMap['BAS%'] || itemsMap['BASO%']);
  const eosARaw = cleanVal(itemsMap['EOS#'] || itemsMap['EOS']);
  const basARaw = cleanVal(itemsMap['BAS#'] || itemsMap['BASO#'] || itemsMap['BAS']);
  const eosA = eosARaw || (hasWbc && parseFloat(eos) > 0 ? ((wbcNum * parseFloat(eos)) / 100).toFixed(2) : '');
  const basA = basARaw || (hasWbc && parseFloat(bas) > 0 ? ((wbcNum * parseFloat(bas)) / 100).toFixed(2) : '');

  const diffNums = [neu, lym, mon, eos, bas]
    .map((v) => (v ? parseFloat(v) : NaN))
    .filter((n) => Number.isFinite(n));
  const diffSum =
    diffNums.length > 0
      ? Math.round(diffNums.reduce((acc, n) => acc + n, 0) * 10) / 10
      : null;

  const rdwSdStr = rdwSd ? ` | RDW-SD: ${rdwSd} fL` : '';
  const pdwSdStr = pdwSd ? ` | PDW-SD: ${pdwSd} fL` : '';
  const plcrStr = plcr ? ` | P-LCR: ${plcr} %` : '';
  const plccStr = plcc ? ` | P-LCC: ${plcc} 10^3/uL` : '';

  if (![rbc, hgb, hct, mcv, mch, mchc, rdw, rdwSd, plt, mpv, pdw, pdwSd, pct, plcr, plcc,
    wbc, graP, graA, lymP, lymA, midP, midA, eos, bas, eosA, basA].some(v => v && v !== '-')) return '';

  const parts = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    `DEVICE: ${deviceId}`,
    `ERYTHROID: RBC: ${show(rbc)} 10^6/uL | HGB: ${show(hgb)} g/dL | HCT: ${show(hct)} % | MCV: ${show(mcv)} fL | MCH: ${show(mch)} pg | MCHC: ${show(mchc)} g/dL | RDW: ${show(rdw)} %${rdwSdStr}`,
    `PLATELETS: PLT: ${show(plt)} 10^3/uL | MPV: ${show(mpv)} fL | PDW: ${show(pdw)} % | PCT: ${show(pct)} %${pdwSdStr}${plcrStr}${plccStr}`,
    `LEUKOCYTES: Total WBC: ${show(wbc)} 10^3/uL`,
  ];

  if (graP || lymP || midP || graACalc || lymACalc || midACalc) {
    parts.push(`DIFFERENTIAL_3PART: GRA%: ${show(graP)} % | GRA#: ${show(graACalc)} 10^3/uL | LYM%: ${show(lymP)} % | LYM#: ${show(lymACalc)} 10^3/uL | MID%: ${show(midP)} % | MID#: ${show(midACalc)} 10^3/uL`);
  }

  if (graACalc || lymACalc || midACalc || eosA || basA) {
    parts.push(`DIFFERENTIAL_ABS: Neut#: ${show(graACalc)} | Lymph#: ${show(lymACalc)} | Mono#: ${show(midACalc)} | Eos#: ${show(eosA)} | Baso#: ${show(basA)}`);
  }

  if (neu || lym || mon || eos || bas) {
    const sumSuffix = diffSum !== null ? ` (Sum: ${diffSum}%)` : '';
    parts.push(`DIFFERENTIAL: Neut: ${show(neu)}% | Lymph: ${show(lym)}% | Mono: ${show(mon)}% | Eos: ${show(eos)}% | Baso: ${show(bas)}%${sumSuffix}`);
  }

  return parts.join('\n');
}

const LOCKED_SAMPLE_STATUSES = new Set(['VERIFIED', 'DELIVERED']);
const LOCKED_TEST_STATUSES = new Set(['VERIFIED', 'DELIVERED']);
const VERIFIED_CONFLICT_TAG = 'CONFLICT_VERIFIED';

export interface SampleOverwriteLockShape {
  status?: string | null;
  printedAt?: Date | string | null;
  printCount?: number | null;
  verifiedAt?: Date | string | null;
}

export function isSampleLockedForAutoOverwrite(
  sampleOrStatus?: string | SampleOverwriteLockShape | null,
  lockSettings?: { lockReportsAfterPrint?: boolean | null } | null
): boolean {
  if (!sampleOrStatus) return false;
  if (typeof sampleOrStatus === 'string') {
    return LOCKED_SAMPLE_STATUSES.has(sampleOrStatus.trim().toUpperCase());
  }
  const statusUpper = String(sampleOrStatus.status || '').trim().toUpperCase();
  if (LOCKED_SAMPLE_STATUSES.has(statusUpper)) return true;
  // Automatic device writes are protected even when direct manual edits are allowed.
  return Number(sampleOrStatus.printCount || 0) > 0 ||
    Boolean(sampleOrStatus.printedAt) || Boolean(sampleOrStatus.verifiedAt);
}

export function isSampleTestLockedForAutoOverwrite(
  sampleOrStatus?: string | SampleOverwriteLockShape | null,
  testStatus?: string | null,
  lockSettings?: { lockReportsAfterPrint?: boolean | null } | null
): boolean {
  return (
    isSampleLockedForAutoOverwrite(sampleOrStatus, lockSettings) ||
    LOCKED_TEST_STATUSES.has(String(testStatus || '').trim().toUpperCase())
  );
}

async function applySingleParsedMessageSql(params: {
  client: Awaited<ReturnType<typeof ensureDbReady>>;
  deviceRow: any;
  protocol: string;
  rawPayload: string;
  parsed: ParsedAnalyzerMessage;
}): Promise<any> {
  const { client, deviceRow, protocol, rawPayload, parsed } = params;
  const now = new Date();

  // Safely acknowledge & ignore Calibration / Quality Control frames (e.g. Acculab ABA/CIA3000 MSH-16=1|2 or FAC200 QC)
  // without polluting patient samples or IncomingResult unmatched queue.
  if (parsed.isControlOrCalibration) {
    const dedupHash = crypto
      .createHash('sha256')
      .update(`${deviceRow?.id || 'dev-unknown'}:${protocol}:${rawPayload}`)
      .digest('hex');
    if (deviceRow) {
      await withSqliteRetry(
        () =>
          client.$transaction(async (tx: any) => {
            await tx.labDevice.update({
              where: { id: deviceRow.id },
              data: { lastSeenAt: now, status: 'ONLINE' },
            });
            await appendBoundedDeviceLogInTx(tx, {
              deviceId: deviceRow.id,
              direction: 'INBOUND',
              protocol,
              message: `تم استلام وتجاهل رسالة معايرة/ضبط جودة (QC/Calibration) من جهاز ${deviceRow.name}`,
              rawPayload,
              parsedCount: 0,
              dedupHash,
              status: 'PROCESSED',
              processedAt: now,
            });
          }, SQLITE_TX_OPTIONS),
        'device-ingest-qc-log'
      );
    }
    return {
      success: true,
      status: 'IGNORED_QC',
      ignored: true,
      deviceId: deviceRow?.id,
      deviceName: deviceRow?.name,
      sampleMatched: false,
      sampleNumber: parsed.sampleNumber || parsed.sampleBarcode || null,
      totalItems: 0,
      appliedItems: 0,
      skippedVerifiedItems: 0,
      conflictCount: 0,
    };
  }

  const parsedBarcodeInfo = parsed.sampleBarcode ? parseTubeBarcode(parsed.sampleBarcode) : null;
  let matchedTubeId: string | null = null;
  let targetSample: any = null;

  // 1. Exact Tube Barcode match first (supports `1042-1`, `S1042-1`, `104201`)
  const findSampleByTubeBarcode = async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) return null;
    const info = trimmed === parsed.sampleBarcode?.trim() ? parsedBarcodeInfo : parseTubeBarcode(trimmed);
    const barcodeCandidates = Array.from(
      new Set(
        [
          trimmed,
          info?.normalized || '',
          info?.sampleNumber && info?.tubeSequence ? `${info.sampleNumber}-${info.tubeSequence}` : '',
          info?.sampleNumber && info?.tubeSequence ? `S${info.sampleNumber}-${info.tubeSequence}` : '',
        ].filter(Boolean)
      )
    );
    if (barcodeCandidates.length === 0) return null;
    const tubeMatch = await withSqliteRetry(
      () =>
        client.sampleTube.findFirst({
          where: { barcode: { in: barcodeCandidates } },
          include: {
            sample: {
              include: {
                patient: true,
                tests: { include: { test: true } },
              },
            },
          },
        }),
      'device-ingest-find-tube'
    );
    return tubeMatch?.sample && !tubeMatch.sample.isDeleted ? tubeMatch : null;
  };

  if (parsed.sampleBarcode && parsedBarcodeInfo?.normalized) {
    const primaryTube = await findSampleByTubeBarcode(parsed.sampleBarcode);
    if (primaryTube) {
      matchedTubeId = primaryTube.id;
      targetSample = primaryTube.sample;
    }
  }

  // 2. Fallback: numeric sampleNumber (backward compatible with legacy analyzers & numeric barcodes)
  const rawSampleNum =
    parsed.sampleNumber && Number.isFinite(Number(parsed.sampleNumber))
      ? Math.trunc(Number(parsed.sampleNumber))
      : parsedBarcodeInfo?.sampleNumber ?? null;

  if (!targetSample && rawSampleNum && Number.isFinite(rawSampleNum)) {
    targetSample = await withSqliteRetry(
      () =>
        client.sample.findFirst({
          where: { sampleNumber: rawSampleNum, isDeleted: false },
          include: {
            patient: true,
            tests: { include: { test: true } },
          },
        }),
      'device-ingest-find-sample'
    );
  }

  // 3. Safe fallback: check alternate OBR barcode strictly against explicit SampleTube.barcode
  // (ignoring pure-integer sequence numbers like Acculab OBR-3=10 so an unregistered sample never collides with an unrelated patient)
  if (!targetSample && Array.isArray(parsed.alternateSampleBarcodes)) {
    for (const altCode of parsed.alternateSampleBarcodes) {
      const trimmedAlt = String(altCode || '').trim();
      if (!trimmedAlt || /^\d+$/.test(trimmedAlt)) continue;
      const altTube = await findSampleByTubeBarcode(trimmedAlt);
      if (altTube) {
        matchedTubeId = altTube.id;
        targetSample = altTube.sample;
        break;
      }
    }
  }

  const dedupHash = crypto
    .createHash('sha256')
    .update(`${deviceRow?.id || 'dev-unknown'}:${protocol}:${rawPayload}`)
    .digest('hex');

  if (!targetSample) {
    if (deviceRow) {
      const unmatchedMappings = deviceRow.mappings || [];
      await withSqliteRetry(
        () =>
          client.$transaction(async (tx: any) => {
            await tx.labDevice.update({
              where: { id: deviceRow.id },
              data: { lastSeenAt: now, status: 'ONLINE' },
            });
            for (const item of parsed.items) {
              const code = String(item.testCode || '').trim().toUpperCase();
              if (!code) continue;
              const mapping = unmatchedMappings.find(
                (m: any) => String(m.deviceTestCode || '').toUpperCase() === code
              );
              const valStr = formatSmartAnalyzerResultValue(String(item.value ?? ''), {
                multiplier: mapping?.multiplier ?? 1,
              });
              await tx.incomingResult.create({
                data: {
                  deviceId: deviceRow.id,
                  deviceName: deviceRow.name,
                  protocol,
                  sampleNumber: rawSampleNum && Number.isFinite(rawSampleNum) ? rawSampleNum : null,
                  sampleBarcode: parsed.sampleBarcode ?? null,
                  patientName: parsed.patientName ?? null,
                  testCode: code,
                  testName: item.testName || mapping?.deviceTestName || code,
                  resultValue: valStr,
                  unit: item.unit || mapping?.unit || null,
                  flags: item.flags ?? null,
                  isAbnormal: Boolean(item.isAbnormal),
                  isCritical: Boolean(item.isCritical),
                  rawFrame: rawPayload,
                  status: 'PENDING',
                  matchedSampleId: null,
                  matchedSampleNumber: null,
                  matchedTestCatalogId: mapping?.testCatalogId ?? null,
                  matchedSampleTestId: null,
                  appliedAt: null,
                  receivedAt: now,
                },
              });
            }
            await appendBoundedDeviceLogInTx(tx, {
              deviceId: deviceRow.id,
              direction: 'INBOUND',
              protocol,
              message: `تعذر مطابقة رقم العينة (${parsed.sampleBarcode || parsed.sampleNumber || 'مفقود'}) من جهاز ${deviceRow.name}`,
              rawPayload,
              parsedCount: parsed.items.length,
              dedupHash,
              status: 'UNMATCHED_SAMPLE',
              processedAt: now,
            });
          }, SQLITE_TX_OPTIONS),
        'device-ingest-unmatched-log'
      );
    }

    return {
      success: false,
      status: 'UNMATCHED_SAMPLE',
      deviceId: deviceRow?.id,
      deviceName: deviceRow?.name,
      sampleMatched: false,
      sampleNumber: parsed.sampleNumber || parsed.sampleBarcode,
      totalItems: parsed.items.length,
      appliedItems: 0,
      skippedVerifiedItems: 0,
      conflictCount: 0,
      error: 'تعذر مطابقة رقم العينة أو الباركود الوارد من الجهاز مع أي عينة مسجلة',
    };
  }

  const matchedId = targetSample.id;
  const fallbackAutoActor = `device:${deviceRow?.id || 'analyzer'}`;
  const autoActorId = hasActiveAuditActorScope()
    ? (getAuditActor().userId ?? fallbackAutoActor)
    : fallbackAutoActor;

  const { appliedCount, conflictCount } = await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
        // Read the lock and previous values in the write transaction, including on retries.
        const targetSample = await tx.sample.findFirst({
          where: { id: matchedId, isDeleted: false },
          include: { patient: true, tests: { where: { status: { not: 'CANCELLED' } }, include: { test: true } } },
        });
        if (!targetSample) throw new Error('تعذّر العثور على العينة عند حفظ قراءة الجهاز');

        // Match items & check CBC aggregate helper lazily
        const mappings = deviceRow?.mappings || [];
        const sampleTestByTestId = new Map<string, any>(targetSample.tests.map((st: any) => [st.testId, st]));
        const sampleTestByCode = new Map<string, any>(
          targetSample.tests
            .filter((st: any) => st.test?.code)
            .map((st: any) => [String(st.test!.code).toUpperCase(), st])
        );
        const cbcRow =
          sampleTestByCode.get('CBC') ||
          targetSample.tests.find((st: any) => (st.test?.name || '').toUpperCase().includes('CBC'));

        const sampleLocked = isSampleLockedForAutoOverwrite(targetSample);
        const cbcRowLocked = cbcRow
          ? isSampleTestLockedForAutoOverwrite(targetSample, cbcRow.status)
          : sampleLocked;

        let appliedCount = 0;
        let conflictCount = 0;
        const cbcComponentMap: Record<string, string> = {};
        const cbcAbsorbedIncomingIds: string[] = [];
        const autoAppliedForDeduction: Array<{ sampleTestId: string; testId: string; code: string | null }> = [];
        const autoAuditChanges: Array<{
          sampleTestId: string;
          testId: string;
          code: string | null;
          oldValue: string | null;
          newValue: string;
          oldStatus: string | null;
          newStatus: string;
        }> = [];

        if (matchedTubeId) {
          await tx.sampleTube.updateMany({
            where: {
              id: matchedTubeId,
              status: { not: 'REJECTED' },
            },
            data: {
              status: 'IN_ANALYSIS',
              receivedAt: now,
            },
          });
        }
        for (const item of parsed.items) {
          const code = String(item.testCode || '').trim().toUpperCase();
          const mapping = mappings.find((m: any) => m.deviceTestCode.toUpperCase() === code);
          const valStr = formatSmartAnalyzerResultValue(String(item.value ?? ''), {
            multiplier: mapping?.multiplier ?? 1,
          });

          if (!valStr.trim()) continue;
          cbcComponentMap[code] = valStr;

          const allowDirectCodeMatch = !isBlockedCatalogTargetForCategory(code, deviceRow?.category);
          const matchedSt =
            (mapping ? sampleTestByTestId.get(mapping.testCatalogId) : undefined) ||
            (allowDirectCodeMatch ? sampleTestByCode.get(code) : undefined) ||
            resolveSampleTestByAlias(
              code,
              mapping?.testCatalog?.code,
              deviceRow?.category,
              sampleTestByCode
            );
          let applied = false;
          let isConflict = false;

          if (matchedSt && !(deviceRow?.category === 'CBC' && matchedSt.id === cbcRow?.id)) {
            if (isSampleTestLockedForAutoOverwrite(targetSample, matchedSt.status)) {
              // Clinical safety: NEVER silently overwrite printed / VERIFIED / DELIVERED results
              isConflict = true;
              conflictCount += 1;
            } else {
              await tx.sampleTest.update({
                where: { id: matchedSt.id },
                data: {
                  resultValue: valStr,
                  isAbnormal: Boolean(item.isAbnormal),
                  isCritical: Boolean(item.isCritical),
                  status: 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  ...buildDeviceSampleTestActorFields({
                    existing: matchedSt,
                    actorId: autoActorId,
                    now,
                    forceOverwriteVerified: false,
                  }),
                },
              });
              autoAuditChanges.push({
                sampleTestId: matchedSt.id,
                testId: matchedSt.testId,
                code: matchedSt.test?.code ?? code,
                oldValue: matchedSt.resultValue ?? null,
                newValue: valStr,
                oldStatus: matchedSt.status ?? null,
                newStatus: 'COMPLETED',
              });
              applied = true;
              appliedCount += 1;
              autoAppliedForDeduction.push({
                sampleTestId: matchedSt.id,
                testId: matchedSt.testId,
                code: matchedSt.test?.code ?? code ?? null,
              });
            }
          } else if (
            cbcRow &&
            deviceRow?.category === 'CBC' &&
            cbcRowLocked &&
            (matchedSt?.id === cbcRow.id || CBC_PANEL_PARAM_CODES.has(code))
          ) {
            isConflict = true;
            conflictCount += 1;
          }

          const conflictNote = `${VERIFIED_CONFLICT_TAG}: العينة مطبوعة أو معتمدة/مسلّمة مسبقاً — يتطلب مراجعة المشرف`;
          const storedFlags = isConflict
            ? item.flags
              ? `${item.flags} | ${conflictNote}`
              : conflictNote
            : item.flags ?? null;

          if (deviceRow) {
            const createdInc = await tx.incomingResult.create({
              data: {
                deviceId: deviceRow.id,
                deviceName: deviceRow.name,
                protocol,
                sampleNumber: targetSample.sampleNumber,
                sampleBarcode: parsed.sampleBarcode ?? null,
                patientName: targetSample.patient?.name ?? parsed.patientName ?? null,
                testCode: code,
                testName: item.testName || mapping?.deviceTestName || code,
                resultValue: valStr,
                unit: item.unit || mapping?.unit || null,
                flags: storedFlags,
                isAbnormal: Boolean(item.isAbnormal),
                isCritical: Boolean(item.isCritical),
                rawFrame: rawPayload,
                status: applied ? 'APPLIED' : 'PENDING',
                matchedSampleId: applied || isConflict ? targetSample.id : null,
                matchedSampleNumber: applied || isConflict ? targetSample.sampleNumber : null,
                matchedTestCatalogId: mapping?.testCatalogId ?? matchedSt?.testId ?? (isConflict ? cbcRow?.testId : null) ?? null,
                matchedSampleTestId: matchedSt?.id ?? (isConflict ? cbcRow?.id : null) ?? null,
                appliedAt: applied ? now : null,
                receivedAt: now,
              },
            });
            if (
              !applied &&
              !isConflict &&
              cbcRow &&
              !cbcRowLocked &&
              deviceRow.category === 'CBC' &&
              (matchedSt?.id === cbcRow.id || CBC_PANEL_PARAM_CODES.has(code))
            ) {
              cbcAbsorbedIncomingIds.push(createdInc.id);
            }
          }
        }

        // If sample has composite CBC row and analyzer is hematology/CBC, format unified CBC summary
        // ONLY when the sample and CBC row are NOT VERIFIED/DELIVERED.
        if (cbcRow && Object.keys(cbcComponentMap).length > 0 && deviceRow?.category === 'CBC') {
          if (!cbcRowLocked) {
            const cbcVal = buildCbcSummaryFromAnalyzerItems(
              cbcComponentMap,
              resolveCbcSummaryDeviceProfile(deviceRow, cbcComponentMap)
            );
            if (cbcVal) {
              await tx.sampleTest.update({
                where: { id: cbcRow.id },
                data: {
                  resultValue: cbcVal,
                  status: 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: deviceRow.name,
                  importedAt: now,
                  ...buildDeviceSampleTestActorFields({
                    existing: cbcRow,
                    actorId: autoActorId,
                    now,
                    forceOverwriteVerified: false,
                  }),
                },
              });
              if (cbcAbsorbedIncomingIds.length > 0) {
                await tx.incomingResult.updateMany({
                  where: { id: { in: cbcAbsorbedIncomingIds } },
                  data: {
                    status: 'APPLIED',
                    matchedSampleId: targetSample.id,
                    matchedSampleNumber: targetSample.sampleNumber,
                    matchedTestCatalogId: cbcRow.testId,
                    matchedSampleTestId: cbcRow.id,
                    appliedAt: now,
                  },
                });
              }
              autoAuditChanges.push({
                sampleTestId: cbcRow.id,
                testId: cbcRow.testId,
                code: cbcRow.test?.code ?? 'CBC',
                oldValue: cbcRow.resultValue ?? null,
                newValue: cbcVal,
                oldStatus: cbcRow.status ?? null,
                newStatus: 'COMPLETED',
              });
              if (appliedCount === 0) appliedCount = 1;
              autoAppliedForDeduction.push({
                sampleTestId: cbcRow.id,
                testId: cbcRow.testId,
                code: cbcRow.test?.code ?? 'CBC',
              });
            }
          }
        }

        // Persist sanitized CBC histograms in SystemKV (`cbc:histograms:<sampleId>`) when unlocked
        const cleanHistograms = sanitizeHistograms(parsed.histograms);
        if (cleanHistograms && !sampleLocked && !cbcRowLocked) {
          await saveSampleCbcHistogramsInTx(tx, targetSample.id, cleanHistograms, {
            deviceName: deviceRow?.name || undefined,
            receivedAt: now.toISOString(),
          });
        }

        // Deduct reagents idempotently for newly completed analyzer tests
        if (autoAppliedForDeduction.length > 0) {
          await deductReagentsForCompletedTestsInTx(
            tx,
            { sampleId: targetSample.id, sampleNumber: targetSample.sampleNumber },
            autoAppliedForDeduction
          );
        }

        // Preserve VERIFIED/DELIVERED sample status — and only advance sample status when >= 1 item was actually applied
        if (!sampleLocked && appliedCount > 0) {
          const refreshed = await tx.sampleTest.findMany({ where: { sampleId: targetSample.id } });
          const allDone = refreshed.length > 0 && refreshed.every((t: any) => t.status === 'COMPLETED' || t.status === 'VERIFIED');
          await tx.sample.update({
            where: { id: targetSample.id },
            data: {
              updatedAt: nextResultTimestamp(targetSample),
              status: allDone
                ? 'READY'
                : targetSample.status === 'RECEIVED'
                ? 'IN_PROGRESS'
                : targetSample.status,
            },
          });
        }

        if (deviceRow) {
          await tx.labDevice.update({
            where: { id: deviceRow.id },
            data: { lastSeenAt: now, status: 'ONLINE' },
          });
          const logMessage =
            conflictCount > 0
              ? `تعارض حزمة ${protocol} لعينة #${targetSample.sampleNumber}: تم إبقاء (${conflictCount}) قراءة بحالة PENDING لحماية النتائج المعتمدة/المسلّمة`
              : `استقبال حزمة ${protocol} تحوي (${parsed.items.length}) فحص لعينة #${targetSample.sampleNumber}`;
          await appendBoundedDeviceLogInTx(tx, {
            deviceId: deviceRow.id,
            direction: 'INBOUND',
            protocol,
            message: logMessage,
            rawPayload,
            parsedCount: parsed.items.length,
            dedupHash,
            status: 'APPLIED',
            processedAt: now,
          });
        }

        // AUD-34: Record immutable clinical audit trail for automated analyzer ingestion
        if (appliedCount > 0 || conflictCount > 0) {
          const activeActor = hasActiveAuditActorScope() ? getAuditActor() : null;
          const fallbackDevId = deviceRow?.id ? `device:${deviceRow.id}` : 'device_ingest';
          const fallbackDevName = deviceRow?.name || 'جهاز تحليل';
          await requireClinicalAuditInTx(tx, {
            action: 'DEVICE_AUTO_INGEST',
            entity: 'SAMPLE',
            entityId: targetSample.id,
            userId: activeActor?.userId ?? fallbackDevId,
            userName: activeActor?.userName ?? fallbackDevName,
            details: {
              summary:
                conflictCount > 0
                  ? `استيراد آلي من جهاز ${fallbackDevName} للعينة #${targetSample.sampleNumber} (تطبيق: ${appliedCount}، تعارض محمي: ${conflictCount})`
                  : `استيراد آلي لـ (${appliedCount}) نتيجة من جهاز ${fallbackDevName} للعينة #${targetSample.sampleNumber}`,
              sampleNumber: targetSample.sampleNumber,
              deviceId: deviceRow?.id ?? null,
              deviceName: deviceRow?.name ?? null,
              protocol,
              appliedCount,
              conflictCount,
              changes: autoAuditChanges,
            },
          });
        }
        return { appliedCount, conflictCount };
      }, SQLITE_TX_OPTIONS),
    'device-ingest-apply'
  );

  if (appliedCount > 0) invalidateSampleQueueStatsCache();
  return {
    success: true,
    deviceId: deviceRow?.id,
    deviceName: deviceRow?.name,
    sampleMatched: true,
    sampleNumber: targetSample.sampleNumber,
    patientName: targetSample.patient?.name || parsed.patientName,
    totalItems: parsed.items.length,
    appliedItems: appliedCount,
    skippedVerifiedItems: conflictCount,
    conflictCount,
    ...(conflictCount > 0
      ? {
          conflictWarning: `تم حفظ (${conflictCount}) قراءة في قائمة الانتظار (PENDING) للمراجعة دون تعديل النتائج المعتمدة أو المسلّمة مسبقاً`,
        }
      : {}),
  };
}

/**
 * Parses and persists analyzer payload results (HL7 / ASTM), matches ONLY explicit sample numbers
 * (failing cleanly to UNMATCHED_SAMPLE if absent), protects VERIFIED/DELIVERED results from silent overwrite,
 * updates mapped SampleTest rows, and records a bounded DeviceRawLog.
 */
export async function processDeviceIngestSql(params: {
  deviceId?: string;
  apiKey?: string;
  protocol?: string;
  rawPayload: string;
  parsedMessage?: ParsedAnalyzerMessage;
}): Promise<any> {
  const client = await ensureDbReady();
  const deviceRow = params.apiKey
    ? await client.labDevice.findUnique({
        where: { apiKey: String(params.apiKey) },
        include: { mappings: { include: { testCatalog: true } } },
      })
    : params.deviceId
    ? await client.labDevice.findUnique({
        where: { id: String(params.deviceId) },
        include: { mappings: { include: { testCatalog: true } } },
      })
    : null;

  if (!deviceRow && params.apiKey) {
    throw new Error('مفتاح الربط (API Key) غير صحيح');
  }

  const protocol = String(params.protocol || deviceRow?.protocol || 'ASTM_1394');

  if (params.parsedMessage) {
    return applySingleParsedMessageSql({
      client,
      deviceRow,
      protocol,
      rawPayload: params.parsedMessage.rawMessage || params.rawPayload,
      parsed: params.parsedMessage,
    });
  }

  const parsedMessages = parseDeviceMessages(protocol, params.rawPayload);
  if (parsedMessages.length <= 1) {
    return applySingleParsedMessageSql({
      client,
      deviceRow,
      protocol,
      rawPayload: params.rawPayload,
      parsed: parsedMessages[0],
    });
  }

  // Multi-patient / multi-order batch: process each patient independently so zero results cross-contaminate
  const batchResults: any[] = [];
  for (const parsedMsg of parsedMessages) {
    const res = await applySingleParsedMessageSql({
      client,
      deviceRow,
      protocol,
      rawPayload: parsedMsg.rawMessage || params.rawPayload,
      parsed: parsedMsg,
    });
    batchResults.push(res);
  }

  const matchedSampleNumbers = batchResults
    .filter((r) => r.sampleMatched && r.sampleNumber != null)
    .map((r) => Number(r.sampleNumber))
    .filter((n) => Number.isFinite(n));
  const anySuccess = batchResults.some((r) => r.success);
  const totalItems = batchResults.reduce((acc, r) => acc + Number(r.totalItems || 0), 0);
  const appliedItems = batchResults.reduce((acc, r) => acc + Number(r.appliedItems || 0), 0);
  const skippedVerifiedItems = batchResults.reduce((acc, r) => acc + Number(r.skippedVerifiedItems || 0), 0);

  if (!anySuccess) {
    return {
      success: false,
      status: 'UNMATCHED_SAMPLE',
      deviceId: deviceRow?.id,
      deviceName: deviceRow?.name,
      sampleMatched: false,
      batchCount: batchResults.length,
      results: batchResults,
      totalItems,
      appliedItems: 0,
      skippedVerifiedItems: 0,
      conflictCount: 0,
      error: 'تعذر مطابقة أي رقم عينة من حزمة المرضى المتعددة مع العينات المسجلة',
    };
  }

  return {
    success: true,
    deviceId: deviceRow?.id,
    deviceName: deviceRow?.name,
    sampleMatched: true,
    sampleNumber: matchedSampleNumbers[0],
    sampleNumbers: matchedSampleNumbers,
    batchCount: batchResults.length,
    results: batchResults,
    totalItems,
    appliedItems,
    skippedVerifiedItems,
    conflictCount: skippedVerifiedItems,
  };
}
