import { NextResponse } from 'next/server';
import { lookupSampleByIdOrNumber } from '../../../../lib/repos';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const targetId = (params.id || '').trim();
  // Security Guard (SEC-007): Prevent trivial sequential enumeration by matching unique UUID or 6+ digit numbers
  const isNumericOnly = /^\d+$/.test(targetId);
  if (!targetId || (isNumericOnly && targetId.length < 6)) {
    return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
  }

  const sample = await lookupSampleByIdOrNumber(targetId);

  if (!sample) {
    return NextResponse.json({ error: 'لم يتم العثور على نتيجة العينة' }, { status: 404 });
  }

  // Mask patient name explicitly here to ensure it doesn't leak
  const patientName = sample.patient?.name || 'مريض';
  const nameParts = patientName.split(' ');
  const maskedName = nameParts.map((p: string) => p.charAt(0) + '.').join(' ');

  return NextResponse.json({
    id: sample.id,
    sampleNumber: sample.sampleNumber,
    patient: {
      name: maskedName,
      gender: sample.patient?.gender || 'MALE',
    },
    status: sample.status,
    createdAt: sample.createdAt,
    doctor: {
      name: sample.doctor?.name || '',
    },
    tests: sample.tests
      ? sample.tests.map((t: any) => ({
          test: { name: t.test?.name || t.testCode || 'Test' },
          status: t.status || 'COMPLETED',
        }))
      : [],
  });
}
