import crypto from 'node:crypto';
import {
  findDoctorSql,
  getSettingsSql,
  listCatalogTestsSql,
  lookupSampleByIdOrNumber,
} from '../../../../../lib/repos';
import { enforceApiRbac } from '../../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../../lib/safeApiError';
import { parseReportDateOverride } from '../../../../../lib/formatters';
import {
  applyPosReceiptQueryOverrides,
  readPosReceiptConfig,
} from '../../../../../lib/posReceiptConfig';
import { renderPosThermalReceiptHtml } from '../../../../../lib/posReceiptHtml';
import { computeSampleVerifyToken } from '../../../../../lib/verifyToken';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const guard = await enforceApiRbac(request, {
      routePath: `/api/samples/${params.id}/pos-receipt`,
      method: 'GET',
    });
    if (!guard.ok) return guard.response;

    const cspNonce = crypto.randomBytes(16).toString('base64');
    const rawSample = await lookupSampleByIdOrNumber(params.id);

    if (!rawSample) {
      return new Response(
        '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>العينة غير موجودة</title></head><body style="font-family:Tahoma,Arial,sans-serif;padding:24px;text-align:center;"><h2>العينة غير موجودة</h2></body></html>',
        {
          status: 404,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }
      );
    }

    const { searchParams } = new URL(request.url);
    const autoprint =
      searchParams.get('autoprint') === 'true' || searchParams.get('autoprint') === '1';
    const isEmbed =
      searchParams.get('embed') === '1' || searchParams.get('embed') === 'true';
    const isPreview =
      searchParams.get('preview') === '1' || searchParams.get('preview') === 'true';
    const isEmbedded = isEmbed || isPreview;

    const [settingsRaw, catalogTests] = await Promise.all([
      getSettingsSql(),
      listCatalogTestsSql(),
    ]);
    const settings = settingsRaw || ({} as any);

    const baseConfig = readPosReceiptConfig(settings);
    const effectiveConfig = applyPosReceiptQueryOverrides(baseConfig, searchParams);

    const patient = rawSample.patient || { name: 'مراجع غير مسجل', age: null, gender: 'MALE' };

    // Robust referring doctor resolution matching /api/samples/[id]/receipt
    let referringDocName = '';
    const pRefDocId = (rawSample.patient as any)?.referringDoctorId;
    if (pRefDocId) {
      referringDocName =
        (rawSample.patient as any)?.referringDoctor?.name ||
        (await findDoctorSql(pRefDocId))?.name ||
        '';
    }
    if (!referringDocName && (rawSample as any).referringDoctorName) {
      referringDocName = String((rawSample as any).referringDoctorName);
    } else if (!referringDocName && (patient as any).referringDoctorName) {
      referringDocName = String((patient as any).referringDoctorName);
    } else if (!referringDocName && (rawSample as any).referringDoctor?.name) {
      referringDocName = String((rawSample as any).referringDoctor.name);
    } else if (
      !referringDocName &&
      rawSample.doctor?.name &&
      !rawSample.doctor.name.includes('بدون تحويل')
    ) {
      referringDocName = rawSample.doctor.name;
    } else if (!referringDocName && rawSample.doctorId) {
      const doc = await findDoctorSql(rawSample.doctorId);
      if (doc && !doc.name.includes('بدون تحويل')) {
        referringDocName = doc.name;
      }
    }

    const cashierName =
      guard.user && !guard.user.virtual ? String(guard.user.name || '').trim() : '';

    const mappedTests = (rawSample.tests || []).map((st: any, idx: number) => {
      const tid = st.testId || st.test?.id;
      const tcode = String(st.test?.code || st.code || '').toUpperCase().trim();
      const tname = String(st.test?.name || st.name || '').toLowerCase().trim();
      const catMatch = catalogTests.find(
        (ct: any) =>
          (tid && ct.id === tid) ||
          (tcode && String(ct.code || '').toUpperCase().trim() === tcode) ||
          (tname && String(ct.name || '').toLowerCase().trim() === tname)
      );
      const displayName =
        st.test?.name || catMatch?.name || st.name || st.test?.code || `فحص #${idx + 1}`;
      const price = Number(st.priceAtTime ?? st.test?.price ?? catMatch?.price ?? 0);
      return {
        name: String(displayName),
        price: Number.isFinite(price) && price > 0 ? price : 0,
      };
    });

    const totalGross = Math.max(
      0,
      Number(rawSample.priceTotal ?? (rawSample as any).finalAmount ?? 0) || 0
    );
    const discount = Math.max(0, Number(rawSample.discount ?? 0) || 0);
    const netPayable = Math.max(0, totalGross - discount);
    const paidAmount = Math.max(
      0,
      rawSample.paidAmount !== undefined && rawSample.paidAmount !== null
        ? Number(rawSample.paidAmount) || 0
        : netPayable
    );
    const remainingAmount =
      rawSample.remainingAmount !== undefined &&
      rawSample.remainingAmount !== null &&
      Number.isFinite(Number(rawSample.remainingAmount))
        ? Math.max(0, Number(rawSample.remainingAmount))
        : Math.max(0, netPayable - paidAmount);

    const dateOverride = parseReportDateOverride(
      searchParams.get('reportDate'),
      rawSample.createdAt
    );

    const verifyToken = computeSampleVerifyToken(rawSample.id, rawSample.createdAt);
    const rawBase = String(settings.serverBaseUrl || '').trim();
    const baseUrl = rawBase || 'http://127.0.0.1:8080';

    const html = renderPosThermalReceiptHtml({
      config: effectiveConfig,
      settings,
      sample: rawSample,
      patient,
      tests: mappedTests,
      doctorName: referringDocName,
      cashierName,
      totalGross,
      discount,
      netPayable,
      paidAmount,
      remainingAmount,
      baseUrl,
      verifyToken,
      dateTimeOverride: dateOverride?.date ?? null,
      cspNonce,
      autoprint,
      isEmbedded,
      isPreviewFrame: isPreview && !isEmbed,
      isTestPrint: false,
    });

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${cspNonce}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'none';`,
      },
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر إنشاء الفاتورة الحرارية حالياً', {
      logTag: 'SamplePosReceiptAPI',
    });
  }
}
