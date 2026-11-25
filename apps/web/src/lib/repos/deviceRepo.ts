import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { parseDeviceMessages, type ParsedAnalyzerMessage } from '../deviceEngine';
import { DEVICE_PRESETS } from '../devicePresets';
import { recomputeDailyFinancialSummaries, toLocalDayString } from '../dbMigration';
import { withSqliteRetry } from '../sqliteLock';
import {
  clampLimit,
  ensureDbReady,
  toIsoString,
} from './dbMode';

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
  return {
    id: String(l.id),
    deviceId: String(l.deviceId),
    direction: String(l.direction || 'INCOMING'),
    protocol: l.protocol ?? '',
    message: String(l.message || ''),
    summary: String(l.message || ''),
    rawPayload: l.rawPayload ?? '',
    parsedCount: l.parsedCount != null ? Number(l.parsedCount) : 0,
    dedupHash: l.dedupHash ?? null,
    status: String(l.status || 'APPLIED'),
    error: l.error ?? null,
    processedAt: toIsoString(l.processedAt),
    createdAt: toIsoString(l.createdAt),
  };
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

        for (const m of presetMappings) {
          if (!m?.deviceTestCode) continue;
          const catId = m.testCatalogId || m.catalogId;
          if (!catId) continue;
          const catExists = await tx.testCatalog.findUnique({
            where: { id: String(catId) },
            select: { id: true },
          });
          if (!catExists) continue;
          await tx.deviceTestMapping.create({
            data: {
              id: `map-${deviceId}-${String(m.deviceTestCode)}-${crypto.randomBytes(2).toString('hex')}`,
              deviceId,
              deviceTestCode: String(m.deviceTestCode),
              deviceTestName: m.deviceTestName ?? m.deviceTestCode,
              testCatalogId: catExists.id,
              unit: m.unit ?? null,
              multiplier: m.multiplier ? Number(m.multiplier) : 1.0,
            },
          });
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

export async function applyIncomingResultSql(
  incomingResultId: string,
  sampleId: string,
  testCatalogId: string
): Promise<{ success: boolean; message: string; sample?: any }> {
  const client = await ensureDbReady();
  let sampleDay = '';

  const outcome = await withSqliteRetry(
    () =>
      client.$transaction(async (tx) => {
        const inc = await tx.incomingResult.findUnique({ where: { id: String(incomingResultId) } });
        if (!inc) return { success: false, message: 'النتيجة غير موجودة' };

        const sample = await tx.sample.findFirst({
          where: { id: String(sampleId), isDeleted: false },
          include: { tests: true },
        });
        if (!sample) return { success: false, message: 'العينة غير موجودة' };

        const catTest = await tx.testCatalog.findUnique({ where: { id: String(testCatalogId) } });
        if (!catTest) return { success: false, message: 'الفحص غير موجود في الكتالوج' };

        sampleDay = toLocalDayString(sample.createdAt);
        const now = new Date();
        let st = sample.tests.find((t) => t.testId === catTest.id);
        let stId = st?.id;

        if (st) {
          await tx.sampleTest.update({
            where: { id: st.id },
            data: {
              resultValue: inc.resultValue,
              isAbnormal: Boolean(inc.isAbnormal),
              isCritical: Boolean(inc.isCritical),
              status: 'COMPLETED',
              isAutoImported: true,
              importedFrom: inc.deviceName || 'Analyzer',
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
              importedFrom: inc.deviceName || 'Analyzer',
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

          const nextPriceTotal = Number(sample.priceTotal || 0) + Number(catTest.price || 0);
          const nextRemaining = Math.max(
            0,
            nextPriceTotal - Number(sample.discount || 0) - Number(sample.paidAmount || 0)
          );
          await tx.sample.update({
            where: { id: sample.id },
            data: {
              priceTotal: nextPriceTotal,
              remainingAmount: nextRemaining,
            },
          });
        }

        const refreshed = await tx.sampleTest.findMany({ where: { sampleId: sample.id } });
        const allDone = refreshed.length > 0 && refreshed.every((t) => t.status === 'COMPLETED');
        const nextStatus = allDone ? 'READY' : sample.status === 'RECEIVED' ? 'IN_PROGRESS' : sample.status;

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

        return { success: true, message: 'تم إسناد النتيجة وتحديث العينة بنجاح', sample: updatedSample };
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
  const rawSampleNum = parsed.sampleNumber ? Math.trunc(Number(parsed.sampleNumber)) : null;

  const targetSample =
    rawSampleNum && Number.isFinite(rawSampleNum)
      ? await withSqliteRetry(
          () =>
            client.sample.findFirst({
              where: { sampleNumber: rawSampleNum, isDeleted: false },
              include: {
                patient: true,
                tests: { include: { test: true } },
              },
            }),
          'device-ingest-find-sample'
        )
      : null;

  const dedupHash = crypto
    .createHash('sha256')
    .update(`${deviceRow?.id || 'dev-unknown'}:${protocol}:${rawPayload}`)
    .digest('hex');

  if (!targetSample) {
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

  await withSqliteRetry(
    () =>
      client.$transaction(async (tx: any) => {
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
            }
          }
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
