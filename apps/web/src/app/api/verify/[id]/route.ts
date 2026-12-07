import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber } from '../../../../lib/repos';
import { safeApiErrorResponse } from '../../../../lib/safeApiError';
import {
  redactSensitiveVerifyTestName,
  verifySampleVerifyToken,
} from '../../../../lib/verifyToken';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const targetId = (params.id || '').trim();
    if (!targetId) {
      return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
    }

    const reqUrl = new URL(request.url, 'http://127.0.0.1');
    const providedToken = (reqUrl.searchParams.get('t') || '').trim();
    const isNumericOnly = /^\d+$/.test(targetId);

    // AUD-127: Block sequential numeric sample enumeration — any numeric ID strictly requires a valid HMAC `?t=` token
    if (isNumericOnly && !providedToken) {
      return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
    }

    const sample = await lookupSampleByIdOrNumber(targetId);
    if (!sample) {
      return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
    }

    const tokenValid = providedToken
      ? verifySampleVerifyToken(String(sample.id), sample.createdAt, providedToken)
      : false;

    // Require valid HMAC token for all numeric lookups AND reject any forged/mismatched `?t=` token on CUID lookups
    if (isNumericOnly && !tokenValid) {
      return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
    }
    if (providedToken && !tokenValid) {
      return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
    }

    // Mask patient name explicitly here to ensure it doesn't leak
    const patientName = sample.patient?.name || 'مريض';
    const nameParts = String(patientName).trim().split(/\s+/).filter(Boolean);
    const maskedName = nameParts.map((p: string) => p.charAt(0) + '.').join(' ');

    const rawTests = Array.isArray(sample.tests) ? sample.tests : [];
    const completedCount = rawTests.filter(
      (t: any) => t?.status === 'COMPLETED' || t?.status === 'VERIFIED'
    ).length;

    // AUD-127: Minimize public payload & redact clinically sensitive test names
    return NextResponse.json({
      verified: true,
      signatureVerified: tokenValid,
      id: sample.id,
      sampleNumber: sample.sampleNumber,
      reportVersion: Number(sample.reportVersion || 1),
      patient: {
        name: maskedName,
      },
      status: sample.status,
      createdAt: sample.createdAt,
      doctor: {
        name: sample.doctor?.name || '',
      },
      testsCount: rawTests.length,
      completedCount,
      tests: rawTests.map((t: any) => ({
        test: { name: redactSensitiveVerifyTestName(t.test?.name || t.testCode || 'Test') },
        status: t.status || 'COMPLETED',
      })),
    });
  } catch (err: any) {
    return safeApiErrorResponse(err, 'تعذر التحقق من نتيجة العينة حالياً', { logTag: 'VerifySampleAPI' });
  }
}
