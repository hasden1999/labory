import crypto from 'node:crypto';
import { getSettingsSql } from '../../../../lib/repos';
import { enforceApiRbac } from '../../../../lib/rbacPolicy';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import {
  applyPosReceiptQueryOverrides,
  readPosReceiptConfig,
} from '../../../../lib/posReceiptConfig';
import { renderPosThermalReceiptHtml } from '../../../../lib/posReceiptHtml';
import { computeSampleVerifyToken } from '../../../../lib/verifyToken';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await enforceApiRbac(request, {
      routePath: '/api/pos-receipt/test-print',
      method: 'GET',
    });
    if (!guard.ok) return guard.response;

    const cspNonce = crypto.randomBytes(16).toString('base64');
    const { searchParams } = new URL(request.url);
    const autoprint =
      searchParams.get('autoprint') === 'true' || searchParams.get('autoprint') === '1';
    const isEmbed =
      searchParams.get('embed') === '1' || searchParams.get('embed') === 'true';
    const isPreview =
      searchParams.get('preview') === '1' || searchParams.get('preview') === 'true';
    const isEmbedded = isEmbed || isPreview;

    const settingsRaw = await getSettingsSql();
    const settings = settingsRaw || ({} as any);
    const baseConfig = readPosReceiptConfig(settings);
    const effectiveConfig = applyPosReceiptQueryOverrides(baseConfig, searchParams);

    const now = new Date();
    const sampleTests = [
      { name: 'CBC (Complete Blood Count)', price: 10000 },
      { name: 'HbA1c (Glycated Hemoglobin)', price: 15000 },
      { name: 'Lipid Profile (Full)', price: 20000 },
    ];
    const totalGross = 45000;
    const discount = 5000;
    const netPayable = 40000;
    const paidAmount = 25000;
    const remainingAmount = 15000;

    const testSampleId = 'test-pos-receipt-1001';
    const sampleStub = {
      id: testSampleId,
      sampleNumber: 1001,
      createdAt: now.toISOString(),
      tests: sampleTests.map((t, i) => ({
        id: `test-st-${i + 1}`,
        test: { name: t.name, code: i === 0 ? 'CBC' : i === 1 ? 'HbA1c' : 'LIPID' },
        resultValue: '',
      })),
    };
    const patientStub = {
      name: 'أحمد علي حسن (فاتورة تجريبية)',
      age: 34,
      gender: 'MALE',
      phone: '07701234567',
    };

    const cashierName =
      guard.user && !guard.user.virtual ? String(guard.user.name || '').trim() : 'موظف الاستقبال';
    const verifyToken = computeSampleVerifyToken(testSampleId, now);
    const rawBase = String(settings.serverBaseUrl || '').trim();
    const baseUrl = rawBase || 'http://127.0.0.1:8080';

    const html = renderPosThermalReceiptHtml({
      config: effectiveConfig,
      settings,
      sample: sampleStub,
      patient: patientStub,
      tests: sampleTests,
      doctorName: 'د. سارة محمود الكعبي',
      cashierName,
      totalGross,
      discount,
      netPayable,
      paidAmount,
      remainingAmount,
      baseUrl,
      verifyToken,
      cspNonce,
      autoprint,
      isEmbedded,
      isPreviewFrame: isPreview && !isEmbed,
      isTestPrint: true,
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
    return safeApiErrorResponse(err, 'تعذر إنشاء فاتورة المعايرة التجريبية', {
      logTag: 'PosReceiptTestPrintAPI',
    });
  }
}
