import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  renderPrintHeader,
  renderPatientMetaBox,
  escapeHtml,
  type PatientMetaBoxParams,
} from '../../apps/web/src/app/api/samples/[id]/print/PrintHeader';
import { renderPrintBodyPages } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';
import { generatePuppeteerPdf } from '../../apps/web/src/lib/puppeteerPdfGenerator';
import { closeSharedBrowser } from '../../apps/web/src/lib/puppeteerLauncher';
import { shutdownDbCleanly } from '../../apps/web/src/lib/prisma';

async function runPdfGoldenTest() {
  console.log('🧪 [Golden Test] Testing Production Web PrintHeader + PrintBody + Puppeteer PDF Pipeline...');

  const artifactsDir =
    process.env.UPDATE_GOLDEN === '1'
      ? path.resolve(__dirname, 'artifacts')
      : process.env.LABRYO_GOLDEN_DIR || path.resolve(__dirname, 'artifacts');
  if (!fs.existsSync(artifactsDir)) {
    fs.mkdirSync(artifactsDir, { recursive: true });
  }

  const testSampleId = 'golden-pdf-render-sample';
  const sampleSettings = {
    labName: 'مختبر الرضا للتحليلات الطبية التخصصية',
    labSubtitle: 'فحوصات مرضية وتطبيقية دقيقة',
    address: 'بغداد - شارع الأطباء - مقابل المجمع الطبي',
    phone: '07701234567',
    doctorName: 'د. أحمد الرضا',
    doctorTitle: 'استشاري التحليلات المرضية',
    reportTemplate: 'CLASSIC',
    headerMode: 'DIGITAL',
    topMarginMm: 12,
    bottomMarginMm: 12,
    leftMarginMm: 10,
    rightMarginMm: 10,
    primaryColor: '#0284c7',
    enableQrCode: true,
    showBarcode: true,
    showReferenceRanges: true,
    showPanicFlags: true,
    groupByCategory: true,
    paperSize: 'A4' as const,
  };

  const goldenSample: any = {
    id: testSampleId,
    sampleNumber: 1001,
    patientId: 'pat-golden-pdf-1',
    patient: {
      id: 'pat-golden-pdf-1',
      name: 'علي حسن كاظم',
      age: 35,
      gender: 'MALE',
      phone: '07701234567',
    },
    doctorId: null,
    doctor: { id: 'doc-1', name: 'د. سمير علي', specialty: 'الباطنية' },
    referringDoctorName: 'د. سمير علي',
    status: 'READY',
    isUrgent: false,
    priceTotal: 35000,
    discount: 0,
    discountPercent: 0,
    paidAmount: 35000,
    remainingAmount: 0,
    paymentMethod: 'CASH',
    createdAt: '2026-10-01T10:30:00.000Z',
    tests: [
      {
        id: 'st-hb',
        sampleId: testSampleId,
        testId: 't-hb',
        resultValue: '14.2',
        status: 'COMPLETED',
        isAbnormal: false,
        test: {
          id: 't-hb',
          code: 'HB',
          name: 'Hemoglobin (Hb)',
          category: 'Hematology & Coagulation',
          unit: 'g/dL',
          refRangeLow: 13.0,
          refRangeHigh: 17.5,
          refRangeText: '13.0 - 17.5',
          price: 5000,
        },
      },
      {
        id: 'st-fbs',
        sampleId: testSampleId,
        testId: 't-fbs',
        resultValue: '145',
        status: 'COMPLETED',
        isAbnormal: true,
        test: {
          id: 't-fbs',
          code: 'FBS',
          name: 'Fasting Blood Sugar (FBS)',
          category: 'Clinical Chemistry',
          unit: 'mg/dL',
          refRangeLow: 70,
          refRangeHigh: 100,
          refRangeText: '70 - 100',
          price: 5000,
        },
      },
      {
        id: 'st-creat',
        sampleId: testSampleId,
        testId: 't-creat',
        resultValue: '0.9',
        status: 'COMPLETED',
        isAbnormal: false,
        test: {
          id: 't-creat',
          code: 'CREAT',
          name: 'Serum Creatinine',
          category: 'Renal Function & Electrolytes',
          unit: 'mg/dL',
          refRangeLow: 0.6,
          refRangeHigh: 1.2,
          refRangeText: '0.6 - 1.2',
          price: 6000,
        },
      },
    ],
  };

  // 1. Direct verification of production PrintHeader.ts + PrintBody.ts rendering
  const headerParams = {
    settings: sampleSettings,
    safeLabName: escapeHtml(sampleSettings.labName),
    safeLabSubtitle: escapeHtml(sampleSettings.labSubtitle),
    safeAddress: escapeHtml(sampleSettings.address),
    safePhone: escapeHtml(sampleSettings.phone),
    safeDocName: escapeHtml(sampleSettings.doctorName),
    safeDocTitle: escapeHtml(sampleSettings.doctorTitle),
    safeLicense: '',
    sampleNumber: goldenSample.sampleNumber,
    template: 'CLASSIC',
    primaryCol: '#0284c7',
    paperSize: 'A4' as const,
  };
  const headerHtml = renderPrintHeader(headerParams);
  assert.ok(headerHtml.includes('مختبر الرضا للتحليلات الطبية التخصصية'), 'PrintHeader must render Arabic labName');

  const patientBoxParams: PatientMetaBoxParams = {
    showPatientBox: true,
    safePatientName: escapeHtml(goldenSample.patient.name),
    safeDoctorName: escapeHtml(goldenSample.referringDoctorName),
    clinicalAge: '35 Years',
    gender: 'Male',
    sampleNumber: goldenSample.sampleNumber,
    primaryCol: '#0284c7',
    createdAt: goldenSample.createdAt,
    settings: sampleSettings,
    paperSize: 'A4',
  };
  const patientBoxHtml = renderPatientMetaBox(patientBoxParams);
  assert.ok(patientBoxHtml.includes('علي حسن كاظم'), 'PatientMetaBox must render Arabic patientName');

  const bodyPages = renderPrintBodyPages({
    sample: goldenSample,
    store: { tests: goldenSample.tests.map((t: any) => t.test), specialties: [], testGroups: [] },
    settings: sampleSettings,
    sectionParam: 'all',
    template: 'CLASSIC',
    primaryCol: '#0284c7',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#f1f5f9',
    headerTextColor: '#0f172a',
    testNameFontSize: 11,
    resultValueFontSize: 11,
    unitFontSize: 10,
    refRangeFontSize: 10,
    resultValueFontWeight: 'bold',
    customCellPadding: '4px 6px',
    tableRowBorders: true,
    tableZebraStriping: true,
    visibleColumns: [
      { id: 'testName', label: 'Test Name', visible: true, align: 'left' },
      { id: 'result', label: 'Result', visible: true, align: 'center' },
      { id: 'unit', label: 'Unit', visible: true, align: 'center' },
      { id: 'refRange', label: 'Reference Range', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize: 'A4',
    containerClass: 'report-card paper-a4',
    renderWatermark: () => '',
    renderFooter: () => '<div class="report-footer">Verified Report</div>',
    safePatientName: escapeHtml(goldenSample.patient.name),
    safeDoctorName: escapeHtml(goldenSample.referringDoctorName),
    safeLabName: escapeHtml(sampleSettings.labName),
    safeFooter: 'Verified Report',
    clinicalAge: '35 Years',
    patient: goldenSample.patient,
    doctor: goldenSample.doctor,
    headerParams,
    patientBoxParams: patientBoxParams as any,
  });
  assert.ok(bodyPages.length >= 1, 'PrintBody must emit at least one rendered report page');
  assert.ok(bodyPages[0].includes('145'), 'PrintBody must render abnormal FBS value (145)');
  assert.ok(bodyPages[0].includes('0.9'), 'PrintBody must render normal Creatinine value (0.9)');

  // 2. End-to-end production PDF render via generatePuppeteerPdf() (print/route.ts -> Puppeteer)
  const g = globalThis as any;
  const prevLabStore = g.__labStore;
  g.__labStore = {
    samples: [goldenSample],
    tests: goldenSample.tests.map((t: any) => t.test),
    settings: sampleSettings,
  };

  try {
    const pdfBuffer = await generatePuppeteerPdf(
      testSampleId,
      `http://127.0.0.1:8080/api/samples/${testSampleId}/print`,
      { paperSize: 'A4' }
    );
    assert.ok(Buffer.isBuffer(pdfBuffer), 'Result must be a Node.js Buffer');
    assert.ok(pdfBuffer.length > 10000, `PDF size must be realistic (>10KB), received ${pdfBuffer.length} bytes`);

    const header = pdfBuffer.slice(0, 8).toString('utf8');
    assert.ok(header.startsWith('%PDF-1.'), `Buffer must start with %PDF-1., received ${header}`);

    const targetPath = path.join(artifactsDir, 'golden_sample_report.pdf');
    fs.writeFileSync(targetPath, pdfBuffer);
    console.log(
      `✅ [Golden Test] Production Web Print + Puppeteer PDF successfully rendered and verified (${pdfBuffer.length} bytes saved to ${targetPath}).`
    );
  } finally {
    if (prevLabStore === undefined) delete g.__labStore;
    else g.__labStore = prevLabStore;
    await closeSharedBrowser().catch(() => {});
    await shutdownDbCleanly().catch(() => {});
  }
}

runPdfGoldenTest().catch((err) => {
  console.error('❌ [Golden Test] PDF render test failed:', err);
  process.exit(1);
});
