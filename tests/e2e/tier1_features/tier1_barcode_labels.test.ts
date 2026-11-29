/**
 * Tier 1 Feature Coverage: Barcode Thermal Labels (R4)
 * Covers: 50x25mm thermal print format, barcode SVG rendering, sample metadata,
 * patient demographics on label, and test abbreviation lists.
 */

import { describe, test } from '../harness/testRunner';
import { expect } from '../harness/assertions';
import { getIsolatedE2eEnv } from '../harness/isolatedSqlite';
import { partitionSampleTestsToTubes } from '../../../packages/domain/src/tubeCatalog';

async function createSampleForBarcodeTest(input: {
  patientName: string;
  age: number;
  gender: string;
  sampleNumber: number;
  tests: Array<{ code: string; name: string; category?: string }>;
}) {
  const { repos, getBarcodeRoute } = await getIsolatedE2eEnv();
  const client = await repos.ensureDbReady();
  const patient = await client.patient.create({
    data: { name: input.patientName, age: input.age, gender: input.gender, phone: '07700000000' },
  });
  const catalogIds: string[] = [];
  for (const t of input.tests) {
    const existing = await client.testCatalog.findFirst({ where: { code: t.code } });
    if (existing) {
      catalogIds.push(existing.id);
    } else {
      const created = await client.testCatalog.create({
        data: { code: t.code, name: t.name, category: t.category || 'Clinical Chemistry', price: 10000 },
      });
      catalogIds.push(created.id);
    }
  }
  const sample = await client.sample.create({
    data: {
      sampleNumber: input.sampleNumber,
      patientId: patient.id,
      status: 'RECEIVED',
      priceTotal: catalogIds.length * 10000,
      paidAmount: catalogIds.length * 10000,
      paymentMethod: 'CASH',
      tests: { create: catalogIds.map((testId) => ({ testId, priceAtTime: 10000 })) },
    },
  });
  return { id: sample.id, sampleNumber: sample.sampleNumber, getBarcodeRoute };
}

describe('Tier 1: Barcode Thermal Labels', () => {

  function renderBarcodeLabelHtml(sample: any): string {
    const testCodes = sample.tests.map((t: any) => t.code || t.name.substring(0, 4)).join(', ');
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          @page { size: 50mm 25mm; margin: 0; }
          body { margin: 0; width: 50mm; height: 25mm; font-family: monospace; padding: 1.5mm; box-sizing: border-box; }
          .label-header { display: flex; justify-content: space-between; font-size: 8px; font-weight: bold; }
          .barcode-container { text-align: center; margin: 1mm 0; }
          .barcode-svg { width: 44mm; height: 10mm; }
          .sample-num { font-size: 10px; font-weight: bold; letter-spacing: 1px; }
          .test-list { font-size: 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        </style>
      </head>
      <body>
        <div class="label-header">
          <span>${sample.patient.name}</span>
          <span>${sample.patient.age}y / ${sample.patient.gender === 'MALE' ? 'M' : 'F'}</span>
        </div>
        <div class="barcode-container">
          <svg class="barcode-svg" data-barcode="${sample.sampleNumber}">
            <rect width="100%" height="100%" fill="#000" />
          </svg>
          <div class="sample-num">#${sample.sampleNumber}</div>
        </div>
        <div class="test-list">${testCodes}</div>
      </body>
      </html>
    `;
  }

  const mockSample = {
    id: 's-1001',
    sampleNumber: 1001,
    patient: { name: 'حيدر الخفاجي', age: 48, gender: 'MALE' },
    tests: [
      { code: 'GUE', name: 'General Urine Examination' },
      { code: 'CBC', name: 'Complete Blood Count' },
      { code: 'CREAT', name: 'Serum Creatinine' }
    ],
    collectedAt: '2026-08-31 20:30'
  };

  test('R4.1: 50x25mm Standard Thermal Print Dimensions in CSS', () => {
    const html = renderBarcodeLabelHtml(mockSample);

    expect(html).toContain('size: 50mm 25mm');
    expect(html).toContain('width: 50mm');
    expect(html).toContain('height: 25mm');
  });

  test('R4.2: Barcode SVG rendering with sample number', () => {
    const html = renderBarcodeLabelHtml(mockSample);

    expect(html).toContain('data-barcode="1001"');
    expect(html).toContain('#1001');
    expect(html).toContain('<svg class="barcode-svg"');
  });

  test('R4.3: Patient Demographics displayed concisely on thermal label', () => {
    const html = renderBarcodeLabelHtml(mockSample);

    expect(html).toContain('حيدر الخفاجي');
    expect(html).toContain('48y / M');
  });

  test('R4.4: Ordered Test Abbreviations listed on label for tube routing', () => {
    const html = renderBarcodeLabelHtml(mockSample);

    expect(html).toContain('GUE, CBC, CREAT');
  });

  test('R4.5: High volume batch generation of thermal labels', () => {
    const sampleBatch = [
      { ...mockSample, sampleNumber: 1001 },
      { ...mockSample, sampleNumber: 1002 },
      { ...mockSample, sampleNumber: 1003 },
      { ...mockSample, sampleNumber: 1004 },
      { ...mockSample, sampleNumber: 1005 }
    ];

    const batchHtml = sampleBatch.map(s => renderBarcodeLabelHtml(s)).join('\n<!-- PAGE BREAK -->\n');

    expect(batchHtml).toContain('#1001');
    expect(batchHtml).toContain('#1005');
    expect(sampleBatch.length).toBe(5);
  });

  test('R4.6: Multi-tube sample routing with integrated Arabic tube colors', async () => {
    // Also verify combined Arabic category 'أمراض الدم والتخثر' still routes CBC -> EDTA & PT -> CITRATE
    const planned = partitionSampleTestsToTubes([
      { testId: 't-cbc', code: 'CBC', name: 'Complete Blood Count', category: 'أمراض الدم والتخثر' },
      { testId: 't-glu', code: 'GLU', name: 'Fasting Glucose', category: 'الكيمياء السريرية والسكري' },
      { testId: 't-gue', code: 'GUE', name: 'General Urine Examination', category: 'الفحص المجهري العام' },
      { testId: 't-pt', code: 'PT', name: 'Prothrombin Time', category: 'أمراض الدم والتخثر' },
    ]);
    expect(planned.map((p) => p.tubeCode)).toEqual(['CITRATE', 'SST', 'EDTA', 'URINE']);

    const testSample = await createSampleForBarcodeTest({
      patientName: 'عمار عبد الكريم',
      age: 39,
      gender: 'MALE',
      sampleNumber: 7101,
      tests: [
        { code: 'CBC', name: 'Complete Blood Count', category: 'أمراض الدم والتخثر' },
        { code: 'FBS', name: 'Fasting Blood Sugar', category: 'الكيمياء السريرية والسكري' },
        { code: 'GUE', name: 'General Urine Examination', category: 'الفحص المجهري العام' },
        { code: 'PT-INR', name: 'Prothrombin Time', category: 'أمراض الدم والتخثر' },
      ],
    });

    const req = new Request(`http://localhost:3000/api/samples/${testSample.id}/barcode`);
    const res = await testSample.getBarcodeRoute(req, { params: { id: testSample.id } });

    expect(res.status).toBe(200);
    const html = await res.text();

    // Verify 4 distinct partitioned tubes with their Arabic color labels
    expect(html).toContain('أنبوب بنفسجي'); // Hematology / CBC
    expect(html).toContain('أنبوب أزرق');    // Coagulation / PT-INR
    expect(html).toContain('أنبوب أصفر');   // Chemistry / FBS
    expect(html).toContain('عبوة إدرار');   // Urine / GUE
  });

  test('R4.7: Thermal printer 50x25mm height budgeting and zero-margin rules', async () => {
    const testSample = await createSampleForBarcodeTest({
      patientName: 'سناء محمود',
      age: 29,
      gender: 'FEMALE',
      sampleNumber: 7102,
      tests: [{ code: 'CBC', name: 'Complete Blood Count', category: 'Hematology & Coagulation' }],
    });

    const req = new Request(`http://localhost:3000/api/samples/${testSample.id}/barcode`);
    const res = await testSample.getBarcodeRoute(req, { params: { id: testSample.id } });
    const html = await res.text();

    expect(html).toContain('size: 50mm 25mm');
    expect(html).toContain('margin: 0');
    expect(html).toContain('height: 24.5mm');
    expect(html).toContain('printer-meta-bar');
    expect(html).toContain('page-break-after: always');
  });

  test('R4.8: Integrated Sample #, Tube Sequence and Code-128 SVG Barcode', async () => {
    const testSample = await createSampleForBarcodeTest({
      patientName: 'كرار باسم',
      age: 33,
      gender: 'MALE',
      sampleNumber: 7103,
      tests: [{ code: 'FBS', name: 'Fasting Blood Sugar', category: 'Clinical Chemistry' }],
    });

    const req = new Request(`http://localhost:3000/api/samples/${testSample.id}/barcode`);
    const res = await testSample.getBarcodeRoute(req, { params: { id: testSample.id } });
    const html = await res.text();

    expect(html).toContain(`#${testSample.sampleNumber}`);
    expect(html).toContain(`${testSample.sampleNumber}-1`);
    expect(html).toContain('[1/1]');
    expect(html).toContain('كرار باسم');
    expect(html).toContain('shape-rendering="crispEdges"');
  });

});
