import { NextResponse } from 'next/server';
import {
  findDeviceSql,
  isSqlitePrimaryEnabled,
  listSamplesSql,
  lookupSampleByIdOrNumber,
  processDeviceIngestSql,
} from '../../../../../lib/repos';
import { withAuditActor } from '../../../../../lib/auditContext';
import { broadcastEvent } from '../../../../../lib/networkDeviceManager';
import { generateAnalyzerSimulation, ClinicalProfileKey } from '../../../../../lib/deviceEngine';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  const rbacGuard = await enforceApiRbac(request, { routePath: '/api/devices/[id]/test-simulate', method: 'POST' });
  if (!rbacGuard.ok) return rbacGuard.response;
  try {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        {
          success: false,
          message: 'Simulation mode is completely disabled in production. Labryo requires genuine instrument interfacing via ASTM E1381/E1394 or HL7 socket.',
        },
        { status: 403 }
      );
    }

    const device = await findDeviceSql(params.id);
    if (!device) {
      return NextResponse.json({ message: 'الجهاز غير موجود في النظام' }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));

    // Default sample number to latest sample or 1001
    let targetSampleNumber = body.sampleNumber ? Number(body.sampleNumber) : 0;
    if (!targetSampleNumber) {
      const latest = await listSamplesSql({ limit: 1, page: 1, includeDeltaCheck: false });
      targetSampleNumber = latest.samples?.[0]?.sampleNumber || 1001;
    }

    const matchedSample = body.patientName?.trim()
      ? null
      : await lookupSampleByIdOrNumber(String(targetSampleNumber));
    const targetPatientName =
      body.patientName?.trim() || matchedSample?.patient?.name || 'عينة فحص تجريبية';
    const profileKey = (body.profileKey || 'NORMAL_ADULT') as ClinicalProfileKey;

    // 1. Generate quasi-realistic protocol transmission frames & payload
    const simulation = generateAnalyzerSimulation({
      device: {
        name: device.name,
        brand: device.brand,
        model: device.model,
        category: device.category,
        protocol: device.protocol,
        mappings: device.mappings?.map((m: any) => ({
          deviceTestCode: m.deviceTestCode,
          deviceTestName: m.deviceTestName,
          unit: m.unit,
        })),
      },
      sampleNumber: targetSampleNumber,
      sampleBarcode: `SMP-${targetSampleNumber}`,
      patientName: targetPatientName,
      profileKey,
    });

    // 2. Ingest payload into LIS store & match sample
    const ingestSummary = await withAuditActor(request, () =>
      processDeviceIngestSql({
        deviceId: device.id,
        rawPayload: simulation.rawMessage,
        protocol: simulation.protocol,
      })
    );

    if (!ingestSummary.success) {
      return NextResponse.json(
        {
          success: false,
          message:
            (ingestSummary as any).message ||
            (ingestSummary as any).error ||
            'فشلت مطابقة نتيجة المحاكاة مع أي عينة.',
          summary: ingestSummary,
        },
        { status: 422 }
      );
    }

    if (isSqlitePrimaryEnabled()) {
      broadcastEvent('RESULT', 'UPDATE', String(targetSampleNumber));
      broadcastEvent('SAMPLE', 'UPDATE', String(targetSampleNumber));
    }

    return NextResponse.json({
      success: true,
      simulation: {
        protocol: simulation.protocol,
        profileKey: simulation.profileKey,
        profileName: simulation.profileName,
        sampleNumber: simulation.sampleNumber,
        sampleBarcode: simulation.sampleBarcode,
        patientName: simulation.patientName,
        frames: simulation.frames,
        rawMessage: simulation.rawMessage,
        parsedItemsCount: simulation.parsed.items.length,
        parsedItems: simulation.parsed.items,
      },
      summary: ingestSummary,
      message: `تم تشغيل المحاكاة بنجاح: تم إرسال (${simulation.parsed.items.length}) فحص ومطابقة (${(ingestSummary as any).appliedItems}) نتيجة بالعينة #${targetSampleNumber}`,
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'فشل تشغيل محاكاة الجهاز', { logTag: 'devices_id_test_simulate' });
  }
}
