import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { parseTubeBarcode } from '@lab-manager/domain';
import {
  parseDeviceMessages,
  sanitizeHistograms,
  type CbcHistogramData,
  type ParsedAnalyzerMessage,
} from '../deviceEngine';
import { DEVICE_PRESETS } from '../devicePresets';
import { recomputeDailyFinancialSummaries, toLocalDayString } from '../dbMigration';
import { withSqliteRetry } from '../sqliteLock';
import {
  clampLimit,
  ensureDbReady,
  parseJsonSafe,
  toIsoString,
} from './dbMode';
import {
  deductReagentsForCompletedTestsInTx,
  type ReagentDeductionAlert,
} from './inventoryRepo';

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

  await tx.systemKV.upsert({
    where: { key: getCbcHistogramKvKey(safeSampleId) },
    create: {
      key: getCbcHistogramKvKey(safeSampleId),
      valueJson: JSON.stringify(payload),
    },
    update: {
      valueJson: JSON.stringify(payload),
    },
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
      client.$transaction((tx) => saveSampleCbcHistogramsInTx(tx, safeSampleId, clean, meta)),
    'device-save-cbc-histograms'
  );
}

export async function getSampleCbcHistogramsSql(
  sampleId: string
): Promise<CbcHistogramData | null> {
  const safeSampleId = String(sampleId || '').trim();
  if (!safeSampleId) return null;

  const client = await ensureDbReady();
  const row = await withSqliteRetry(
    () =>
      client.systemKV.findUnique({
        where: { key: getCbcHistogramKvKey(safeSampleId) },
      }),
    'device-get-cbc-histograms'
  );
  if (!row?.valueJson) return null;

  const parsed = parseJsonSafe<Record<string, any> | null>(row.valueJson, null);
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
          if (res.count === 0) {
            await tx.incomingResult.update({
              where: { id: inc.id },
              data: { status: 'IGNORED' },
            });
            return { success: true, dismissedCount: 1, message: 'تم تجاهل النتيجة بنجاح' };
          }
          return {
            success: true,
            dismissedCount: res.count,
            message: `تم تجاهل (${res.count}) قراءة من هذه الحزمة بنجاح`,
          };
        }

        await tx.incomingResult.update({
          where: { id: inc.id },
          data: { status: 'IGNORED' },
        });
        return { success: true, dismissedCount: 1, message: 'تم تجاهل النتيجة بنجاح' };
      }),
    'device-incoming-dismiss'
  );
}

export async function listDevicesSql(): Promise<any[]> {
  const client = await ensureDbReady();
  const rows = await withSqliteRetry(
    () =>
      client.labDevice.findMany({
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

          const seenDeviceCodes = new Set<string>();
          for (const m of presetMappings) {
            const devCode = String(m?.deviceTestCode || '').trim();
            if (!devCode) continue;
            const dedupKey = devCode.toUpperCase();
            if (seenDeviceCodes.has(dedupKey)) continue;

            const explicitId = m.testCatalogId || m.catalogId;
            const targetCode = String(m.testCatalogCode || m.catalogCode || '').toUpperCase().trim();
            const resolvedCatalogId =
              (explicitId && catById.get(String(explicitId))) ||
              (targetCode && catByCode.get(targetCode)) ||
              (targetCode === 'HB' && catByCode.get('HGB')) ||
              (targetCode === 'HGB' && catByCode.get('HB')) ||
              (targetCode && catByCode.get('CBC')) ||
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
      }),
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

export async function deleteDeviceSql(id: string): Promise<boolean> {
  const client = await ensureDbReady();
  return withSqliteRetry(
    async () => {
      const existing = await client.labDevice.findUnique({ where: { id: String(id) }, select: { id: true } });
      if (!existing) return false;
      await client.labDevice.delete({ where: { id: existing.id } });
      return true;
    },
    'device-delete'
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

        const sampleLocked = isSampleLockedForAutoOverwrite(sample.status);
        if (sampleLocked && !forceOverwrite) {
          return {
            success: false,
            locked: true,
            message:
              'العينة معتمدة أو مسلّمة مسبقاً (VERIFIED/DELIVERED) ولا يمكن استبدال نتائجها تلقائياً بدون تأكيد الفني الصريح',
            warning:
              'هذه العينة معتمدة أو مسلّمة مسبقاً — يرجى تأكيد الفني الصريح (forceOverwrite) قبل استبدال نتائجها',
          };
        }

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
          if (st && isSampleTestLockedForAutoOverwrite(sample.status, st.status) && !forceOverwrite) {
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
          if (st) {
            await tx.sampleTest.update({
              where: { id: st.id },
              data: {
                resultValue: inc.resultValue,
                isAbnormal: Boolean(inc.isAbnormal),
                isCritical: Boolean(inc.isCritical),
                status: st.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED',
                isAutoImported: true,
                importedFrom: inc.deviceName || deviceRow?.name || 'Analyzer',
                importedAt: now,
                enteredAt: now,
              },
            });
          } else {
            stId = `st-${crypto.randomUUID()}`;
            await tx.sampleTest.create({
              data: {
                id: stId,
                sampleId: sample.id,
                testId: catTest.id,
                resultValue: inc.resultValue,
                isAbnormal: Boolean(inc.isAbnormal),
                isCritical: Boolean(inc.isCritical),
                status: 'COMPLETED',
                isAutoImported: true,
                importedFrom: inc.deviceName || deviceRow?.name || 'Analyzer',
                importedAt: now,
                enteredAt: now,
                priceAtTime: Number(catTest.price || 0),
                costAtTime: Number(catTest.costEstimate || 0),
                refRangeLow: catTest.refRangeLow,
                refRangeHigh: catTest.refRangeHigh,
                refRangeText: catTest.refRangeText,
                unit: catTest.unit,
                notes: `[مستورد آلياً من جهاز ${inc.deviceName || 'التحليل'}]`,
              },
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

          const updatedSample = await tx.sample.update({
            where: { id: sample.id },
            data: { status: nextStatus },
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
          cbcComponentMap[code] = String(row.resultValue ?? '');

          const mapping = mappings.find((m) => m.deviceTestCode.toUpperCase() === code);
          let matchedSt =
            (mapping ? sampleTestByTestId.get(mapping.testCatalogId) : undefined) ||
            (row.matchedTestCatalogId ? sampleTestByTestId.get(row.matchedTestCatalogId) : undefined) ||
            sampleTestByCode.get(code);

          if (matchedSt) {
            if (isSampleTestLockedForAutoOverwrite(sample.status, matchedSt.status) && !forceOverwrite) {
              skippedVerifiedItems += 1;
              continue;
            }
            await tx.sampleTest.update({
              where: { id: matchedSt.id },
              data: {
                resultValue: row.resultValue,
                isAbnormal: Boolean(row.isAbnormal),
                isCritical: Boolean(row.isCritical),
                status: matchedSt.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED',
                isAutoImported: true,
                importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                importedAt: now,
                enteredAt: now,
              },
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
          if (!catTest) {
            catTest = await tx.testCatalog.findFirst({ where: { code } });
          }

          if (catTest) {
            const existingAfterCreate = sampleTestByTestId.get(catTest.id);
            if (existingAfterCreate) {
              if (
                isSampleTestLockedForAutoOverwrite(sample.status, existingAfterCreate.status) &&
                !forceOverwrite
              ) {
                skippedVerifiedItems += 1;
                continue;
              }
              await tx.sampleTest.update({
                where: { id: existingAfterCreate.id },
                data: {
                  resultValue: row.resultValue,
                  isAbnormal: Boolean(row.isAbnormal),
                  isCritical: Boolean(row.isCritical),
                  status:
                    existingAfterCreate.status === 'VERIFIED' && forceOverwrite
                      ? 'VERIFIED'
                      : 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  enteredAt: now,
                },
              });
              appliedItems += 1;
              appliedRowMeta.push({
                rowId: row.id,
                testCatalogId: catTest.id,
                sampleTestId: existingAfterCreate.id,
              });
            } else {
              const newStId = `st-${crypto.randomUUID()}`;
              const createdSt = await tx.sampleTest.create({
                data: {
                  id: newStId,
                  sampleId: sample.id,
                  testId: catTest.id,
                  resultValue: row.resultValue,
                  isAbnormal: Boolean(row.isAbnormal),
                  isCritical: Boolean(row.isCritical),
                  status: 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: row.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  enteredAt: now,
                  priceAtTime: Number(catTest.price || 0),
                  costAtTime: Number(catTest.costEstimate || 0),
                  refRangeLow: catTest.refRangeLow,
                  refRangeHigh: catTest.refRangeHigh,
                  refRangeText: catTest.refRangeText,
                  unit: catTest.unit,
                  notes: `[مستورد آلياً من جهاز ${row.deviceName || deviceRow?.name || 'التحليل'}]`,
                },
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
          if (isSampleTestLockedForAutoOverwrite(sample.status, cbcRow.status) && !forceOverwrite) {
            skippedVerifiedItems += Math.max(1, pendingCbcRows.length);
          } else {
            const cbcVal = buildCbcSummaryFromAnalyzerItems(
              cbcComponentMap,
              deviceRow?.id || 'MINDRAY_3PART'
            );
            if (cbcVal) {
              await tx.sampleTest.update({
                where: { id: cbcRow.id },
                data: {
                  resultValue: cbcVal,
                  status: cbcRow.status === 'VERIFIED' && forceOverwrite ? 'VERIFIED' : 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: inc.deviceName || deviceRow?.name || 'Analyzer',
                  importedAt: now,
                  enteredAt: now,
                },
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

        const updatedSample = await tx.sample.update({
          where: { id: sample.id },
          data: { status: nextStatus },
          include: { patient: true, tests: { include: { test: true } } },
        });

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
      }),
    'device-apply-incoming'
  );

  if (sampleDay) await recomputeDailyFinancialSummaries(client, [sampleDay]);
  return outcome;
}

function buildCbcSummaryFromAnalyzerItems(
  itemsMap: Record<string, string>,
  deviceId = 'MINDRAY_3PART'
): string {
  const rbc = itemsMap['RBC'] || '4.80';
  const hgb = itemsMap['HGB'] || itemsMap['HB'] || '14.5';
  const hct = itemsMap['HCT'] || itemsMap['PCV'] || '43.5';
  const mcv = itemsMap['MCV'] || '90.6';
  const mch = itemsMap['MCH'] || '30.2';
  const mchc = itemsMap['MCHC'] || '33.3';
  const rdw = itemsMap['RDW%'] || itemsMap['RDW-CV'] || itemsMap['RDW'] || '12.5';
  const rdwSd = itemsMap['RDWA'] || itemsMap['RDWa'] || itemsMap['RDW-SD'] || itemsMap['RDW_SD'] || '';
  const plt = itemsMap['PLT'] || '250';
  const mpv = itemsMap['MPV'] || '9.8';
  const pdw = itemsMap['PDW%'] || itemsMap['PDW-CV'] || itemsMap['PDW'] || '11.2';
  const pdwSd = itemsMap['PDWA'] || itemsMap['PDWa'] || itemsMap['PDW-SD'] || itemsMap['PDW_SD'] || '';
  const pct = itemsMap['PCT'] || '0.245';
  const plcr = itemsMap['P-LCR'] || itemsMap['PLCR'] || '';
  const plcc = itemsMap['P-LCC'] || itemsMap['PLCC'] || '';
  const wbc = itemsMap['WBC'] || '7.2';

  const graP = itemsMap['GRA%'] || itemsMap['GRAN%'] || itemsMap['NEU%'] || '';
  const graA = itemsMap['GRA'] || itemsMap['GRA#'] || itemsMap['GRAN#'] || '';
  const lymP = itemsMap['LYM%'] || itemsMap['LYMPH%'] || '';
  const lymA = itemsMap['LYM'] || itemsMap['LYM#'] || itemsMap['LYMPH#'] || '';
  const midP = itemsMap['MID%'] || itemsMap['MXD%'] || itemsMap['MON%'] || '';
  const midA = itemsMap['MID'] || itemsMap['MID#'] || itemsMap['MXD#'] || itemsMap['MON#'] || '';

  const wbcNum = parseFloat(wbc) || 7.2;
  const graACalc = graA || (wbcNum > 0 && parseFloat(graP) > 0 ? ((wbcNum * parseFloat(graP)) / 100).toFixed(2) : '');
  const lymACalc = lymA || (wbcNum > 0 && parseFloat(lymP) > 0 ? ((wbcNum * parseFloat(lymP)) / 100).toFixed(2) : '');
  const midACalc = midA || (wbcNum > 0 && parseFloat(midP) > 0 ? ((wbcNum * parseFloat(midP)) / 100).toFixed(2) : '');

  const neu = itemsMap['NEU%'] || itemsMap['GRAN%'] || graP || '60.0';
  const lym = itemsMap['LYM%'] || lymP || '30.0';
  const mon = itemsMap['MON%'] || itemsMap['MID%'] || midP || '6.0';
  const eos = itemsMap['EOS%'] || '3.0';
  const bas = itemsMap['BAS%'] || '1.0';

  const diffSum = Math.round((parseFloat(neu) + parseFloat(lym) + parseFloat(mon) + parseFloat(eos) + parseFloat(bas)) * 10) / 10;

  const rdwSdStr = rdwSd ? ` | RDW-SD: ${rdwSd} fL` : '';
  const pdwSdStr = pdwSd ? ` | PDW-SD: ${pdwSd} fL` : '';
  const plcrStr = plcr ? ` | P-LCR: ${plcr} %` : '';
  const plccStr = plcc ? ` | P-LCC: ${plcc} 10^3/uL` : '';

  const parts = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    `DEVICE: ${deviceId}`,
    `ERYTHROID: RBC: ${rbc} 10^6/uL | HGB: ${hgb} g/dL | HCT: ${hct} % | MCV: ${mcv} fL | MCH: ${mch} pg | MCHC: ${mchc} g/dL | RDW: ${rdw} %${rdwSdStr}`,
    `PLATELETS: PLT: ${plt} 10^3/uL | MPV: ${mpv} fL | PDW: ${pdw} % | PCT: ${pct} %${pdwSdStr}${plcrStr}${plccStr}`,
    `LEUKOCYTES: Total WBC: ${wbc} 10^3/uL`,
  ];

  if (graP || lymP || midP || graACalc || lymACalc || midACalc) {
    parts.push(`DIFFERENTIAL_3PART: GRA%: ${graP || '-'} % | GRA#: ${graACalc || '-'} 10^3/uL | LYM%: ${lymP || '-'} % | LYM#: ${lymACalc || '-'} 10^3/uL | MID%: ${midP || '-'} % | MID#: ${midACalc || '-'} 10^3/uL`);
  }

  if (graACalc || lymACalc || midACalc) {
    parts.push(`DIFFERENTIAL_ABS: Neut#: ${graACalc || '-'} | Lymph#: ${lymACalc || '-'} | Mono#: ${midACalc || '-'} | Eos#: - | Baso#: -`);
  }

  parts.push(`DIFFERENTIAL: Neut: ${neu}% | Lymph: ${lym}% | Mono: ${mon}% | Eos: ${eos}% | Baso: ${bas}% (Sum: ${diffSum}%)`);

  return parts.join('\n');
}

const LOCKED_SAMPLE_STATUSES = new Set(['VERIFIED', 'DELIVERED']);
const LOCKED_TEST_STATUSES = new Set(['VERIFIED', 'DELIVERED']);
const VERIFIED_CONFLICT_TAG = 'CONFLICT_VERIFIED';

export function isSampleLockedForAutoOverwrite(sampleStatus?: string | null): boolean {
  return LOCKED_SAMPLE_STATUSES.has(String(sampleStatus || '').trim().toUpperCase());
}

export function isSampleTestLockedForAutoOverwrite(
  sampleStatus?: string | null,
  testStatus?: string | null
): boolean {
  return (
    isSampleLockedForAutoOverwrite(sampleStatus) ||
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
  const parsedBarcodeInfo = parsed.sampleBarcode ? parseTubeBarcode(parsed.sampleBarcode) : null;
  let matchedTubeId: string | null = null;
  let targetSample: any = null;

  // 1. Exact Tube Barcode match first (supports `1042-1`, `S1042-1`, `104201`)
  if (parsed.sampleBarcode && parsedBarcodeInfo?.normalized) {
    const barcodeCandidates = Array.from(
      new Set(
        [
          parsed.sampleBarcode.trim(),
          parsedBarcodeInfo.normalized,
          parsedBarcodeInfo.sampleNumber && parsedBarcodeInfo.tubeSequence
            ? `${parsedBarcodeInfo.sampleNumber}-${parsedBarcodeInfo.tubeSequence}`
            : '',
          parsedBarcodeInfo.sampleNumber && parsedBarcodeInfo.tubeSequence
            ? `S${parsedBarcodeInfo.sampleNumber}-${parsedBarcodeInfo.tubeSequence}`
            : '',
        ].filter(Boolean)
      )
    );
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
    if (tubeMatch?.sample && !tubeMatch.sample.isDeleted) {
      matchedTubeId = tubeMatch.id;
      targetSample = tubeMatch.sample;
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
              let valStr = String(item.value ?? '');
              if (mapping && mapping.multiplier !== 1 && !Number.isNaN(Number(valStr))) {
                valStr = String(Math.round(Number(valStr) * mapping.multiplier * 100) / 100);
              }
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
          }),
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

  const sampleLocked = isSampleLockedForAutoOverwrite(targetSample.status);
  const cbcRowLocked = cbcRow
    ? isSampleTestLockedForAutoOverwrite(targetSample.status, cbcRow.status)
    : sampleLocked;

  let appliedCount = 0;
  let conflictCount = 0;
  const cbcComponentMap: Record<string, string> = {};
  const autoAppliedForDeduction: Array<{ sampleTestId: string; testId: string; code: string | null }> = [];

  await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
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
          let valStr = String(item.value ?? '');
          if (mapping && mapping.multiplier !== 1 && !Number.isNaN(Number(valStr))) {
            valStr = String(Math.round(Number(valStr) * mapping.multiplier * 100) / 100);
          }

          cbcComponentMap[code] = valStr;

          const matchedSt =
            (mapping ? sampleTestByTestId.get(mapping.testCatalogId) : undefined) ||
            sampleTestByCode.get(code);
          let applied = false;
          let isConflict = false;

          if (matchedSt) {
            if (isSampleTestLockedForAutoOverwrite(targetSample.status, matchedSt.status)) {
              // Clinical safety: NEVER silently overwrite VERIFIED / DELIVERED results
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
                  enteredAt: now,
                },
              });
              applied = true;
              appliedCount += 1;
              autoAppliedForDeduction.push({
                sampleTestId: matchedSt.id,
                testId: matchedSt.testId,
                code: matchedSt.test?.code ?? code ?? null,
              });
            }
          } else if (cbcRow && deviceRow?.category === 'CBC' && cbcRowLocked) {
            isConflict = true;
            conflictCount += 1;
          }

          const conflictNote = `${VERIFIED_CONFLICT_TAG}: العينة/النتيجة معتمدة أو مسلّمة مسبقاً — يتطلب مراجعة الفني`;
          const storedFlags = isConflict
            ? item.flags
              ? `${item.flags} | ${conflictNote}`
              : conflictNote
            : item.flags ?? null;

          if (deviceRow) {
            await tx.incomingResult.create({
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
          }
        }

        // If sample has composite CBC row and analyzer is hematology/CBC, format unified CBC summary
        // ONLY when the sample and CBC row are NOT VERIFIED/DELIVERED.
        if (cbcRow && Object.keys(cbcComponentMap).length > 0 && deviceRow?.category === 'CBC') {
          if (!cbcRowLocked) {
            const cbcVal = buildCbcSummaryFromAnalyzerItems(cbcComponentMap, deviceRow.id);
            if (cbcVal) {
              await tx.sampleTest.update({
                where: { id: cbcRow.id },
                data: {
                  resultValue: cbcVal,
                  status: 'COMPLETED',
                  isAutoImported: true,
                  importedFrom: deviceRow.name,
                  importedAt: now,
                  enteredAt: now,
                },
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
      }),
    'device-ingest-apply'
  );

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
