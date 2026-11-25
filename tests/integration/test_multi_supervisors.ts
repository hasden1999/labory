import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-multi-sup-'));
const sourceDb = path.resolve(process.cwd(), 'apps', 'server', 'prisma', 'lab.db');
const tempDb = path.join(tempDir, 'lab.db');
if (fs.existsSync(sourceDb)) {
  fs.copyFileSync(sourceDb, tempDb);
}
process.env.LABRYO_DATA_DIR = tempDir;
process.env.DATABASE_URL = `file:${tempDb.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;

async function run() {
  console.log('🧪 Running Multi-Supervisor Settings & Print Integration Suite...');

  const { getStore, getStoreAsync, updateSettings } = await import('../../apps/web/src/lib/serverStore');
  await getStoreAsync();
  const { GET: getSettingsRoute, POST: postSettingsRoute } = await import('../../apps/web/src/app/api/settings/route');
  const { GET: getNetworkStatusRoute } = await import('../../apps/web/src/app/api/network/status/route');
  const { GET: getPrintRoute } = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { GET: getBlankRoute } = await import('../../apps/web/src/app/api/templates/blank/print/route');

  // 1. POST /api/settings with 2 supervisors
  const postRes = await postSettingsRoute(
    new Request('http://127.0.0.1:8080/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        labName: 'مختبر النخبة التخصصي',
        headerMode: 'DIGITAL',
        reportTemplate: 'CLASSIC',
        headerStyle: 'default',
        showDoctorInfo: true,
        useLetterheadBackground: false,
        supervisors: [
          { name: 'د. أحمد الرضا', title: 'استشاري التحليلات المرضية' },
          { name: 'د. سارة محمد', title: 'أخصائية الأحياء المجهرية' },
        ],
      }),
    })
  );
  assert.strictEqual(postRes.status, 200);
  const posted = await postRes.json();
  assert.strictEqual(posted.doctorName, 'د. أحمد الرضا');
  assert.strictEqual(posted.doctorTitle, 'استشاري التحليلات المرضية');
  assert.strictEqual(posted.supervisors.length, 2);

  // 2. GET /api/settings returns both supervisors
  const getRes = await getSettingsRoute();
  assert.strictEqual(getRes.status, 200);
  const fetched = await getRes.json();
  assert.strictEqual(fetched.supervisors.length, 2);
  assert.strictEqual(fetched.supervisors[1].name, 'د. سارة محمد');
  assert.strictEqual(fetched.supervisors[1].title, 'أخصائية الأحياء المجهرية');

  // 3. Legacy single-field update preserves second supervisor
  updateSettings({ doctorName: 'د. أحمد الرضا (محدّث)' });
  const afterLegacy = getStore().settings;
  assert.strictEqual(afterLegacy.supervisors?.length, 2);
  assert.strictEqual(afterLegacy.supervisors?.[0].name, 'د. أحمد الرضا (محدّث)');
  assert.strictEqual(afterLegacy.supervisors?.[1].name, 'د. سارة محمد');

  // 4. GET /api/network/status exposes supervisors in labIdentity
  const netRes = await getNetworkStatusRoute(new Request('http://127.0.0.1:8080/api/network/status') as any);
  assert.strictEqual(netRes.status, 200);
  const netData = await netRes.json();
  assert.strictEqual(netData.labIdentity.supervisors.length, 2);

  // 5. Sample Print Route renders both supervisors & specialties
  const store = getStore();
  const sampleId = 'multi-sup-sample-1';
  store.samples.push({
    id: sampleId,
    sampleNumber: 9101,
    patientId: 'pat-ms-1',
    patient: { id: 'pat-ms-1', name: 'Test Patient', age: 32, gender: 'MALE', phone: '' },
    doctor: { id: 'doc-1', name: 'Direct' },
    status: 'READY',
    createdAt: new Date().toISOString(),
    priceTotal: 10000,
    discount: 0,
    paidAmount: 10000,
    remainingAmount: 0,
    tests: [
      {
        id: 'st-ms-glu',
        testId: 't-glu',
        test: { id: 't-glu', name: 'Fasting Blood Sugar', code: 'FBS', unit: 'mg/dL', refRangeLow: 70, refRangeHigh: 100, refRangeText: '70 - 100' },
        resultValue: '95',
      },
    ],
  } as any);

  const printRes = await getPrintRoute(
    new Request(`http://127.0.0.1:8080/api/samples/${sampleId}/print?force=true`),
    { params: { id: sampleId } }
  );
  assert.strictEqual(printRes.status, 200);
  const printHtml = await printRes.text();
  assert.ok(printHtml.includes('د. أحمد الرضا (محدّث)'), 'Print route must include first supervisor');
  assert.ok(printHtml.includes('د. سارة محمد'), 'Print route must include second supervisor');
  assert.ok(printHtml.includes('أخصائية الأحياء المجهرية'), 'Print route must include second supervisor specialty');

  // 6. Blank Form Route renders both supervisors in header and footer signatures
  const blankRes = await getBlankRoute(
    new Request('http://127.0.0.1:8080/api/templates/blank/print?mode=blank') as any
  );
  assert.strictEqual(blankRes.status, 200);
  const blankHtml = await blankRes.text();
  assert.ok(blankHtml.includes('د. أحمد الرضا (محدّث)'), 'Blank form must include first supervisor');
  assert.ok(blankHtml.includes('د. سارة محمد'), 'Blank form must include second supervisor');
  assert.ok(blankHtml.includes('Signature / Stamp'), 'Blank form footer must render multi-supervisor signatures');

  // 7. Removing primary supervisor promotes second supervisor
  updateSettings({
    supervisors: [{ name: 'د. سارة محمد', title: 'أخصائية الأحياء المجهرية' }],
  });
  assert.strictEqual(getStore().settings.doctorName, 'د. سارة محمد');
  assert.strictEqual(getStore().settings.doctorTitle, 'أخصائية الأحياء المجهرية');

  console.log('✅ All Multi-Supervisor Integration checks passed!');
  try {
    const { prisma } = await import('../../apps/web/src/lib/prisma');
    await prisma.$disconnect();
  } catch {}
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Multi-Supervisor Integration test failed:', err);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
  process.exit(1);
});
