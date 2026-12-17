/**
 * Unit & Forensic Integrity Suite for `tools/anonymize-db.mjs`
 *
 * Self-contained: provisions an isolated SQLite DB in os.tmpdir(), seeds synthetic PHI/secrets
 * across ALL 28 Prisma models + patient_fts + SystemKV, executes `node tools/anonymize-db.mjs`,
 * and verifies zero residual PHI bytes, FTS5 rebuild, strict SystemKV allowlist, valid ConfigLock
 * SHA-256 checksum, and 100% verbatim preservation of catalog/reference/visual settings.
 *
 * Run with: npx tsx tests/unit/anonymizeDb.test.ts
 */
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const ROOT = path.resolve(__dirname, '..', '..');
const ANONYMIZE_SCRIPT = path.join(ROOT, 'tools', 'anonymize-db.mjs');

function pushSchemaToDb(dbPath: string): void {
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
  const dbUrl = prepareSqliteFixture(dbPath);
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      windowsHide: true,
    }
  );
}

function makePrisma(dbPath: string): PrismaClient {
  const normalized = path.resolve(dbPath).replace(/\\/g, '/');
  return new PrismaClient({
    datasources: { db: { url: `file:${normalized}?connection_limit=1&busy_timeout=10000` } },
    log: ['error'],
  });
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function run() {
  console.log('==================================================================');
  console.log('🧪 ANONYMIZE-DB FORENSIC ZERO-PHI UNIT SUITE');
  console.log('==================================================================\n');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-anon-test-'));
  const srcDbPath = path.join(tmpRoot, 'customer_live.db');
  const outDbPath = path.join(tmpRoot, 'customer_anon.db');
  const snapInPath = path.join(tmpRoot, 'config_lock_snapshot.json');
  const snapOutPath = path.join(tmpRoot, 'config_lock_snapshot.anon.json');

  // Distinctive unique sensitive tokens to assert 0 residual bytes in output file
  const SECRETS_AND_PHI = {
    patientName: 'زياد عبدالكريم العبيدي',
    patientPhone: '07718844991',
    patientAddress: 'بغداد المنصور شارع 14 رمضان بناية 99',
    patientCompany: 'شركة النخيل الأهلية الخاصة',
    doctorName: 'د. حيدر سلمان الجبوري',
    doctorPhone: '07809911223',
    doctorClinic: 'عيادة الجبوري التخصصية للباطنية',
    staffName: 'مصطفى كاظم الحسيني',
    staffUsername: 'mustafa_admin_99',
    staffEmail: 'mustafa.hussaini@reallab.iq',
    staffPassHash: 'scrypt$REAL_SECRET_SALT_99887766$REAL_HASH_AABBCCDD11223344',
    staffPinHash: 'pinhash$TOP_SECRET_PIN_774411',
    unknownKvVal: 'SECRET_UNLISTED_TOKEN_XYZ987',
    labName: 'مختبر النخبة التخصصي الملكي',
    labWhatsapp: '07715566778',
    labPhone: '07815566779',
    labAddress: 'بغداد الكرادة داخل مجاور مستشفى السعدون',
    labLogoFake: 'data:image/png;base64,REAL_LAB_LOGO_SECRET_PAYLOAD_AAAA11112222',
    licenseHwid: 'HWID-REAL-CUSTOMER-99442211',
    licenseSig: 'LIC2-REAL-ED25519-SECRET-SIGNATURE-AABBCCDD',
    deviceName: 'Mindray-Branch-AlMansour-01',
    deviceApiKey: 'devkey-real-secret-token-44556677',
    deviceIp: '10.44.88.123',
    incomingBarcode: 'BC-REAL-99887766',
    rawFrame: 'P|1||PAT99||AlObaidi^Ziyad||19890514|M|||07718844991',
    debtorName: 'سعدون جاسم الدليمي',
    debtorPhone: '07723344556',
    expenseDesc: 'راتب الموظف مصطفى كاظم لشهر تشرين',
    auditDetail: '{"patient":"زياد عبدالكريم العبيدي","secretNote":"PRIVATE_AUDIT_99"}',
    sessionId: 'sess-live-hijackable-token-88776655',
    outboxPhone: '9647718844991',
    outboxIdemp: 'wa-idemp-9647718844991-sample-501',
    outboxMediaBase64: 'JVBERi0xLjQKREAL_PATIENT_PDF_BASE64_SECRET_9999',
    archiveSummary: 'تقرير المريض زياد عبدالكريم العبيدي - CBC + FBS',
    criticalCaller: 'المختبري سجاد كريم',
  };

  const EXPECTED_VISUAL_EXTENDED = {
    reportTemplate: 'EXECUTIVE',
    cbcLayoutTemplate: 'CLASSIC_5PART',
    headerMode: 'DIGITAL',
    paperSize: 'A5',
    topMarginMm: 22,
    bottomMarginMm: 18,
    leftMarginMm: 14,
    rightMarginMm: 14,
    primaryColor: '#7c3aed',
    secondaryColor: '#0f766e',
    fontFamily: 'Cairo',
    fontSize: 'LARGE',
    groupingStyle: 'specialty',
    printRangeScope: 'APPLICABLE_ONLY',
    favoriteTestIds: ['t-fbs', 't-custom-1'],
    cbcConfig: { template: 'CLASSIC_5PART', showHistograms: true, customOrder: ['WBC', 'HGB'] },
    cbcRangeMode: 'GENERAL',
    cbcDemographicMatrix: { general: { hgb: { min: 11.5, max: 16.5 } } },
    printerPrefs: { silentPrint: true, copies: 2, paperSize: 'A5' },
    authMode: 'MULTI_USER',
    tableColumns: [{ id: 'testName', label: 'Test', visible: true, align: 'left' }],
    isConfigured: true,
    settingsRevision: 9,
  };

  try {
    console.log('▶ [1/4] Provisioning & seeding isolated SQLite DB with PHI across all 28 models + FTS5...');
    pushSchemaToDb(srcDbPath);
    const seed = makePrisma(srcDbPath);
    await seed.$connect();

    // Enable WAL to verify anonymizer folds WAL frames safely without mutating source
    await seed.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await seed.$queryRawUnsafe('PRAGMA foreign_keys = ON;');

    // Create FTS5 virtual table + triggers matching dbMigration.ts:487-516
    await seed.$executeRawUnsafe(
      `CREATE VIRTUAL TABLE IF NOT EXISTS "patient_fts" USING fts5("name", "normalizedName", "phone", content='Patient', content_rowid='rowid', tokenize='trigram');`
    );

    // Non-PHI structural tables (MUST be preserved 100% verbatim)
    await seed.specialty.create({
      data: { id: 'spec-1', nameEn: 'Clinical Chemistry', nameAr: 'الكيمياء', sortOrder: 1 },
    });
    await seed.testGroup.create({
      data: { id: 'grp-1', specialtyId: 'spec-1', nameEn: 'Glucose', nameAr: 'السكر', sortOrder: 1 },
    });
    await seed.testCatalog.createMany({
      data: [
        {
          id: 't-fbs',
          code: 'FBS',
          name: 'Fasting Blood Sugar',
          arabicName: 'سكر صائم',
          category: 'الكيمياء السريرية والسكري',
          price: 12500,
          costEstimate: 1500,
          refRangeLow: 65,
          refRangeHigh: 95,
          refRangeText: '65 - 95 (Custom)',
          unit: 'mg/dL',
          active: true,
          specialtyId: 'spec-1',
          groupId: 'grp-1',
          sortOrder: 1,
        },
        {
          id: 't-custom-1',
          code: 'CUST-1',
          name: 'Custom Hormone Panel',
          category: 'قسم خاص للعيادة',
          price: 35000,
          unit: 'ng/mL',
          active: true,
        },
      ],
    });
    await seed.referenceRange.create({
      data: {
        id: 'rr-fbs-custom-1',
        testId: 't-fbs',
        label: 'Adults Fasting',
        sex: 'any',
        ageMin: 18,
        ageMax: 99,
        ageUnit: 'years',
        low: 65,
        high: 95,
        text: '65 - 95',
        unit: 'mg/dL',
        isUserEdited: true,
        sortOrder: 0,
      },
    });
    await seed.testPanel.create({
      data: { id: 'pan-1', name: 'Diabetes Check', description: 'Basic', price: 20000 },
    });
    await seed.testPanelItem.create({
      data: { id: 'pi-1', panelId: 'pan-1', testId: 't-fbs' },
    });
    await seed.dailyFinancialSummary.create({
      data: { day: '2026-11-20', revenue: 50000, expenses: 10000, cashTotal: 50000, sampleCount: 3 },
    });

    // PHI/PII/Secret tables
    await seed.staff.create({
      data: {
        id: 'st-1',
        name: SECRETS_AND_PHI.staffName,
        username: SECRETS_AND_PHI.staffUsername,
        email: SECRETS_AND_PHI.staffEmail,
        passwordHash: SECRETS_AND_PHI.staffPassHash,
        role: 'OWNER',
        phone: '07701122334',
      },
    });
    await seed.referringDoctor.create({
      data: {
        id: 'doc-1',
        name: SECRETS_AND_PHI.doctorName,
        phone: SECRETS_AND_PHI.doctorPhone,
        clinic: SECRETS_AND_PHI.doctorClinic,
        specialty: 'Internal Medicine',
        commissionPercent: 10,
      },
    });
    await seed.patient.create({
      data: {
        id: 'pat-1',
        name: SECRETS_AND_PHI.patientName,
        normalizedName: 'زياد عبدالكريم العبيدي',
        phone: SECRETS_AND_PHI.patientPhone,
        normalizedPhone: SECRETS_AND_PHI.patientPhone,
        age: 37,
        birthDate: new Date('1989-05-14T00:00:00.000Z'),
        gender: 'ذكر',
        referringDoctorId: 'doc-1',
        referringDoctorName: SECRETS_AND_PHI.doctorName,
        companyName: SECRETS_AND_PHI.patientCompany,
        address: SECRETS_AND_PHI.patientAddress,
        notes: 'مريض سكري من النوع الثاني',
      },
    });
    await seed.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);

    await seed.sample.create({
      data: {
        id: 'smp-1',
        sampleNumber: 5001,
        patientId: 'pat-1',
        doctorId: 'doc-1',
        referringDoctorName: SECRETS_AND_PHI.doctorName,
        companyName: SECRETS_AND_PHI.patientCompany,
        priceTotal: 12500,
        paidAmount: 10000,
        remainingAmount: 2500,
        notes: 'عينة صباحية للمريض زياد',
        rejectionNotes: 'تم رفض الانبوب الاول',
        rejectedBy: SECRETS_AND_PHI.staffName,
        criticalCallLogsJson: JSON.stringify([
          {
            id: 'cc-1',
            sampleId: 'smp-1',
            testName: 'FBS',
            resultValue: '420',
            physicianName: SECRETS_AND_PHI.doctorName,
            physicianPhone: SECRETS_AND_PHI.doctorPhone,
            callerName: SECRETS_AND_PHI.criticalCaller,
            calledAt: '2026-11-20T08:00:00.000Z',
            readBackConfirmed: true,
            notes: 'أُبلغ الطبيب هاتفياً',
          },
        ]),
      },
    });
    await seed.sampleTest.create({
      data: {
        id: 'st-row-1',
        sampleId: 'smp-1',
        testId: 't-fbs',
        resultValue: '104.5',
        status: 'COMPLETED',
        notes: `اتصل على ${SECRETS_AND_PHI.patientPhone}`,
        interpretation: `خاص بالمريض ${SECRETS_AND_PHI.patientName}`,
        technicianNotes: `دقق بواسطة ${SECRETS_AND_PHI.staffName}`,
        importedFrom: SECRETS_AND_PHI.deviceName,
        priceAtTime: 12500,
      },
    });
    await seed.labDevice.create({
      data: {
        id: 'dev-1',
        name: SECRETS_AND_PHI.deviceName,
        brand: 'Mindray',
        model: 'BC-30',
        ipAddress: SECRETS_AND_PHI.deviceIp,
        apiKey: SECRETS_AND_PHI.deviceApiKey,
        filePath: 'C:\\Users\\RealLab\\exports',
        notes: 'الجهاز الرئيسي بالمختبر',
      },
    });
    await seed.deviceTestMapping.create({
      data: {
        id: 'dtm-1',
        deviceId: 'dev-1',
        deviceTestCode: 'GLU',
        deviceTestName: 'Glucose',
        testCatalogId: 't-fbs',
        unit: 'mg/dL',
        multiplier: 1.0,
      },
    });
    await seed.incomingResult.create({
      data: {
        id: 'inc-1',
        deviceId: 'dev-1',
        deviceName: SECRETS_AND_PHI.deviceName,
        sampleNumber: 5001,
        sampleBarcode: SECRETS_AND_PHI.incomingBarcode,
        patientName: SECRETS_AND_PHI.patientName,
        testCode: 'GLU',
        resultValue: '104.5',
        rawFrame: SECRETS_AND_PHI.rawFrame,
      },
    });
    await seed.deviceRawLog.create({
      data: {
        id: 'drl-1',
        deviceId: 'dev-1',
        message: SECRETS_AND_PHI.rawFrame,
        rawPayload: SECRETS_AND_PHI.rawFrame,
        error: `Failed for ${SECRETS_AND_PHI.patientName}`,
      },
    });
    await seed.debtor.create({
      data: {
        id: 'deb-1',
        name: SECRETS_AND_PHI.debtorName,
        phone: SECRETS_AND_PHI.debtorPhone,
        notes: 'حساب آجل خاص',
        patientId: 'pat-1',
      },
    });
    await seed.debtRecord.create({
      data: {
        id: 'dr-1',
        debtorId: 'deb-1',
        sampleId: 'smp-1',
        type: 'DEBT',
        amount: 2500,
        notes: `كفالة ${SECRETS_AND_PHI.doctorName}`,
      },
    });
    await seed.financialTransaction.create({
      data: {
        id: 'ft-1',
        voucherNumber: 1001,
        type: 'INCOME_SAMPLE',
        amount: 10000,
        patientId: 'pat-1',
        sampleId: 'smp-1',
        debtorId: 'deb-1',
        doctorId: 'doc-1',
        description: `قبض من ${SECRETS_AND_PHI.patientName}`,
        notes: `هاتف ${SECRETS_AND_PHI.patientPhone}`,
      },
    });
    await seed.cashDrawerShift.create({
      data: {
        id: 'sh-1',
        shiftNumber: 1,
        startingCash: 50000,
        notes: `استلام من ${SECRETS_AND_PHI.staffName}`,
      },
    });
    await seed.inventoryItem.create({
      data: {
        id: 'inv-1',
        name: 'Glucose Reagent',
        unit: 'Kit',
        quantity: 12,
        reorderThreshold: 3,
        supplier: 'مذخر الرافدين الطبي - بغداد',
        costPerUnit: 25000,
      },
    });
    await seed.inventoryTransaction.create({
      data: {
        id: 'invtx-1',
        itemId: 'inv-1',
        type: 'IN',
        quantity: 5,
        notes: `سلمها ${SECRETS_AND_PHI.staffName}`,
      },
    });
    await seed.expense.create({
      data: {
        id: 'exp-1',
        description: SECRETS_AND_PHI.expenseDesc,
        amount: 500000,
        staffName: SECRETS_AND_PHI.staffName,
      },
    });
    await seed.resultArchive.create({
      data: {
        id: 'arc-1',
        periodLabel: 'Q4 2026',
        quarter: 4,
        year: 2026,
        patientName: SECRETS_AND_PHI.patientName,
        sampleNum: 5001,
        testSummary: SECRETS_AND_PHI.archiveSummary,
        resultsJson: JSON.stringify([
          {
            testName: 'FBS',
            value: '104.5',
            patientName: SECRETS_AND_PHI.patientName,
            notes: `ملاحظة ${SECRETS_AND_PHI.doctorName}`,
          },
        ]),
        sampleDate: new Date('2026-11-20T00:00:00.000Z'),
      },
    });
    await seed.license.create({
      data: {
        id: 'lic-1',
        hardwareId: SECRETS_AND_PHI.licenseHwid,
        signature: SECRETS_AND_PHI.licenseSig,
        expiryDate: new Date('2099-12-31T00:00:00.000Z'),
        tier: 'LIFETIME',
      },
    });

    const fullExtended = {
      ...EXPECTED_VISUAL_EXTENDED,
      labName: SECRETS_AND_PHI.labName,
      doctorName: SECRETS_AND_PHI.doctorName,
      whatsappNumber: SECRETS_AND_PHI.labWhatsapp,
      phone: SECRETS_AND_PHI.labPhone,
      address: SECRETS_AND_PHI.labAddress,
      logoUrl: SECRETS_AND_PHI.labLogoFake,
      watermarkImage: SECRETS_AND_PHI.labLogoFake,
      customLetterheadUrl: SECRETS_AND_PHI.labLogoFake,
      supervisors: [{ name: SECRETS_AND_PHI.doctorName, title: 'مدير المختبر' }],
    };

    await seed.settings.create({
      data: {
        id: 'singleton',
        labName: SECRETS_AND_PHI.labName,
        doctorName: SECRETS_AND_PHI.doctorName,
        whatsappNumber: SECRETS_AND_PHI.labWhatsapp,
        phone: SECRETS_AND_PHI.labPhone,
        address: SECRETS_AND_PHI.labAddress,
        logoUrl: SECRETS_AND_PHI.labLogoFake,
        enableWatermark: true,
        reportTemplate: 'EXECUTIVE',
        cbcLayoutTemplate: 'CLASSIC_5PART',
        showPanicFlags: false,
        showClinicalComments: true,
        showReferenceRanges: true,
        fontFamily: 'Cairo',
        fontSize: 'LARGE',
        printRangeScope: 'APPLICABLE_ONLY',
        groupingStyle: 'specialty',
        logoWidthMm: 42,
        logoAlign: 'center',
        logoOffsetXMm: 3,
        logoOffsetYMm: -1.5,
        extendedJson: JSON.stringify(fullExtended),
      },
    });

    await seed.auditLog.create({
      data: {
        id: 'aud-1',
        action: 'UPDATE',
        entity: 'PATIENT',
        entityId: 'pat-1',
        details: SECRETS_AND_PHI.auditDetail,
        userId: 'st-1',
        userName: SECRETS_AND_PHI.staffName,
        ipAddress: '192.168.1.55',
      },
    });
    await seed.session.create({
      data: {
        id: SECRETS_AND_PHI.sessionId,
        userId: 'st-1',
        userName: SECRETS_AND_PHI.staffName,
        role: 'OWNER',
        ipAddress: '192.168.1.55',
        userAgent: 'Mozilla/5.0 RealCustomerPC',
        expiresAt: new Date('2026-12-31T00:00:00.000Z'),
      },
    });
    await seed.outboxJob.create({
      data: {
        id: 'ob-1',
        channel: 'WHATSAPP_RESULT',
        payloadJson: JSON.stringify({
          kind: 'WHATSAPP_RESULT',
          phone: SECRETS_AND_PHI.outboxPhone,
          sampleId: 'smp-1',
          sampleNumber: 5001,
          patientName: SECRETS_AND_PHI.patientName,
          items: [
            {
              type: 'document',
              mimeType: 'application/pdf',
              caption: `نتائج المريض ${SECRETS_AND_PHI.patientName}`,
              fileName: `Ziyad_${SECRETS_AND_PHI.patientPhone}.pdf`,
              mediaBase64: SECRETS_AND_PHI.outboxMediaBase64,
            },
          ],
        }),
        lastError: `Failed to send to ${SECRETS_AND_PHI.outboxPhone}@s.whatsapp.net`,
        sampleId: 'smp-1',
        idempotencyKey: SECRETS_AND_PHI.outboxIdemp,
      },
    });

    const lockPayload = {
      settings: {
        labName: SECRETS_AND_PHI.labName,
        whatsappNumber: SECRETS_AND_PHI.labWhatsapp,
        logoUrl: SECRETS_AND_PHI.labLogoFake,
        reportTemplate: 'EXECUTIVE',
        fontFamily: 'Cairo',
        logoWidthMm: 42,
        extended: fullExtended,
      },
      catalogLocks: {
        userCategoryEditedIds: ['t-custom-1'],
        userRangeEditedIds: ['t-fbs'],
        userDeletedIds: [],
      },
      lockedTests: [],
    };
    const lockEnvelope = {
      version: 1,
      capturedAt: '2026-11-27T10:00:00.000Z',
      appVersion: '2.5.2',
      checksum: crypto.createHash('sha256').update(JSON.stringify(lockPayload)).digest('hex'),
      payload: lockPayload,
    };
    fs.writeFileSync(snapInPath, JSON.stringify(lockEnvelope, null, 2), 'utf8');

    await seed.systemKV.createMany({
      data: [
        { key: 'migration:v146', valueJson: JSON.stringify({ version: 148, completedAt: '2026-11-20T00:00:00Z' }) },
        { key: 'catalog:userRangeEditedIds', valueJson: JSON.stringify(['t-fbs']) },
        { key: 'app:lastBootedVersion', valueJson: JSON.stringify('2.5.2') },
        { key: 'counter:lastVoucherNumber', valueJson: JSON.stringify(1001) },
        { key: 'license:firstRunDate', valueJson: JSON.stringify('2026-01-01T00:00:00.000Z') },
        {
          key: 'license:meta',
          valueJson: JSON.stringify({
            isActivated: true,
            hardwareId: SECRETS_AND_PHI.licenseHwid,
            licenseKey: SECRETS_AND_PHI.licenseSig,
            labName: SECRETS_AND_PHI.labName,
          }),
        },
        { key: 'license:tamperSeal', valueJson: JSON.stringify('REAL-TAMPER-SEAL-999') },
        {
          key: 'cbc:histograms:smp-1',
          valueJson: JSON.stringify({ wbc: [1, 2, 3], deviceName: SECRETS_AND_PHI.deviceName }),
        },
        { key: 'config:lockSnapshot', valueJson: JSON.stringify(lockEnvelope) },
        { key: 'staff:pin:st-1', valueJson: JSON.stringify(SECRETS_AND_PHI.staffPinHash) },
        { key: 'custom:unknownSecret', valueJson: JSON.stringify(SECRETS_AND_PHI.unknownKvVal) },
      ],
    });

    const preCatalog = await seed.testCatalog.findMany({ orderBy: { id: 'asc' } });
    const preRanges = await seed.referenceRange.findMany({ orderBy: { id: 'asc' } });
    const prePanels = await seed.testPanel.findMany({ orderBy: { id: 'asc' } });
    const prePanelItems = await seed.testPanelItem.findMany({ orderBy: { id: 'asc' } });
    const preSpecialties = await seed.specialty.findMany({ orderBy: { id: 'asc' } });
    const preGroups = await seed.testGroup.findMany({ orderBy: { id: 'asc' } });
    const preMappings = await seed.deviceTestMapping.findMany({ orderBy: { id: 'asc' } });
    const preDaily = await seed.dailyFinancialSummary.findMany({ orderBy: { day: 'asc' } });

    await seed.$disconnect();
    const srcHashBefore = sha256File(srcDbPath);

    // -------------------------------------------------------------------
    // 2. Verify in-place guard refuses --in === --out
    // -------------------------------------------------------------------
    console.log('▶ [2/4] Verifying --in === --out safety guard...');
    const sameRes = spawnSync(
      process.execPath,
      [ANONYMIZE_SCRIPT, '--in', srcDbPath, '--out', srcDbPath],
      { cwd: ROOT, encoding: 'utf8', windowsHide: true }
    );
    assert.notStrictEqual(sameRes.status, 0, 'Script MUST refuse in-place anonymization when --in === --out');
    assert.strictEqual(sha256File(srcDbPath), srcHashBefore, 'Source DB must remain byte-identical');
    console.log('   ✅ In-place guard rejected --in === --out and left source DB untouched');

    // -------------------------------------------------------------------
    // 3. Execute anonymize-db.mjs
    // -------------------------------------------------------------------
    console.log('▶ [3/4] Running tools/anonymize-db.mjs on seeded customer DB...');
    const runRes = spawnSync(
      process.execPath,
      [
        ANONYMIZE_SCRIPT,
        '--in',
        srcDbPath,
        '--out',
        outDbPath,
        '--snapshot-in',
        snapInPath,
        '--snapshot-out',
        snapOutPath,
        '--json',
      ],
      { cwd: ROOT, encoding: 'utf8', windowsHide: true }
    );
    assert.strictEqual(
      runRes.status,
      0,
      `anonymize-db.mjs failed (exit ${runRes.status}):\nSTDOUT:\n${runRes.stdout}\nSTDERR:\n${runRes.stderr}`
    );
    assert.strictEqual(sha256File(srcDbPath), srcHashBefore, 'Source DB must remain 100% untouched');
    assert.ok(fs.existsSync(outDbPath), 'Output anonymized DB must exist');
    assert.ok(fs.existsSync(snapOutPath), 'Output anonymized snapshot must exist');

    const summary = JSON.parse(runRes.stdout);
    assert.strictEqual(summary.quickCheck.toLowerCase(), 'ok');
    assert.strictEqual(summary.foreignKeyErrors, 0);
    assert.strictEqual(summary.ftsRebuilt, true);
    assert.strictEqual(summary.residualPhiHits.length, 0);
    assert.strictEqual(summary.systemKvDeleted, 2, 'staff:pin:st-1 and custom:unknownSecret must be deleted');
    assert.strictEqual(summary.snapshotScrubbed, true);

    // -------------------------------------------------------------------
    // 4. Independent forensic verification on anonymized output DB
    // -------------------------------------------------------------------
    console.log('▶ [4/4] Independently verifying zero residual PHI bytes, FTS5, SystemKV & verbatim preservation...');
    const outBytes = fs.readFileSync(outDbPath);
    for (const [label, secret] of Object.entries(SECRETS_AND_PHI)) {
      const idx = outBytes.indexOf(Buffer.from(secret, 'utf8'));
      assert.strictEqual(idx, -1, `FORENSIC LEAK: "${label}" bytes still present in anonymized SQLite file!`);
    }
    console.log(`   ✅ Binary scan confirmed 0/${Object.keys(SECRETS_AND_PHI).length} PHI/secret tokens in output DB bytes`);

    const anon = makePrisma(outDbPath);
    await anon.$connect();

    // Integrity pragmas
    const qc: any[] = await anon.$queryRawUnsafe('PRAGMA quick_check;');
    assert.strictEqual(String(qc?.[0]?.quick_check).toLowerCase(), 'ok');
    const fk: any[] = await anon.$queryRawUnsafe('PRAGMA foreign_key_check;');
    assert.strictEqual(fk.length, 0);

    // Sessions & unlisted SystemKV deleted
    assert.strictEqual(await anon.session.count(), 0, 'Session table must be empty');
    const kvRows = await anon.systemKV.findMany();
    const kvKeys = new Set(kvRows.map((r) => r.key));
    assert.strictEqual(kvKeys.has('staff:pin:st-1'), false, 'staff:pin:* must be deleted');
    assert.strictEqual(kvKeys.has('custom:unknownSecret'), false, 'Unlisted SystemKV key must be deleted');
    assert.strictEqual(kvKeys.has('migration:v146'), true);
    assert.strictEqual(kvKeys.has('catalog:userRangeEditedIds'), true);
    assert.strictEqual(kvKeys.has('app:lastBootedVersion'), true);
    assert.strictEqual(kvKeys.has('counter:lastVoucherNumber'), true);
    assert.strictEqual(kvKeys.has('license:firstRunDate'), true);
    assert.strictEqual(kvKeys.has('cbc:histograms:smp-1'), true);

    // ConfigLock SHA-256 recomputed cleanly (both DB SystemKV & sidecar file)
    const kvSnapRow = kvRows.find((r) => r.key === 'config:lockSnapshot');
    assert.ok(kvSnapRow, 'config:lockSnapshot must be preserved');
    for (const rawEnv of [kvSnapRow.valueJson, fs.readFileSync(snapOutPath, 'utf8')]) {
      const env = JSON.parse(rawEnv);
      const expectedChecksum = crypto
        .createHash('sha256')
        .update(JSON.stringify(env.payload))
        .digest('hex');
      assert.strictEqual(env.checksum, expectedChecksum, 'Scrubbed config:lockSnapshot SHA-256 checksum must validate');
      assert.strictEqual(env.payload.settings.reportTemplate, 'EXECUTIVE');
      assert.strictEqual(env.payload.settings.logoWidthMm, 42);
      assert.notStrictEqual(env.payload.settings.labName, SECRETS_AND_PHI.labName);
    }

    // Specific #19 §5 fields scrubbed
    const anonDev = await anon.labDevice.findUniqueOrThrow({ where: { id: 'dev-1' } });
    assert.ok(anonDev.name.startsWith('Analyzer Device #'));
    assert.ok(anonDev.apiKey.startsWith('anon-dev-key-'));

    const anonInc = await anon.incomingResult.findUniqueOrThrow({ where: { id: 'inc-1' } });
    assert.strictEqual(anonInc.deviceName, 'Analyzer Device');
    assert.ok(anonInc.sampleBarcode?.startsWith('ANON-BC-'));
    assert.strictEqual(anonInc.rawFrame, null);

    const anonSt = await anon.sampleTest.findUniqueOrThrow({ where: { id: 'st-row-1' } });
    assert.strictEqual(anonSt.importedFrom, 'Analyzer Device');

    const anonOutbox = await anon.outboxJob.findUniqueOrThrow({ where: { id: 'ob-1' } });
    assert.ok(anonOutbox.idempotencyKey?.startsWith('anon-idemp-'));
    const parsedOutbox = JSON.parse(anonOutbox.payloadJson);
    assert.strictEqual(parsedOutbox.phone, '9647700000000');
    assert.strictEqual(parsedOutbox.items[0].mediaBase64, undefined);

    const anonArc = await anon.resultArchive.findUniqueOrThrow({ where: { id: 'arc-1' } });
    assert.ok(anonArc.testSummary.startsWith('ملخص فحوصات أرشيف #'));

    // FTS5 search works on anonymized patient and returns 0 for original name
    const ftsAnon: any[] = await anon.$queryRawUnsafe(
      `SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH '"تجريبي"';`
    );
    assert.strictEqual(ftsAnon.length, 1, 'FTS5 search must find anonymized patient');
    const ftsOrig: any[] = await anon.$queryRawUnsafe(
      `SELECT rowid FROM "patient_fts" WHERE "patient_fts" MATCH '"العبيدي"';`
    );
    assert.strictEqual(ftsOrig.length, 0, 'FTS5 search must return 0 for original patient name');

    // Verbatim preservation of structural/catalog tables & visual Settings
    assert.deepStrictEqual(await anon.testCatalog.findMany({ orderBy: { id: 'asc' } }), preCatalog);
    assert.deepStrictEqual(await anon.referenceRange.findMany({ orderBy: { id: 'asc' } }), preRanges);
    assert.deepStrictEqual(await anon.testPanel.findMany({ orderBy: { id: 'asc' } }), prePanels);
    assert.deepStrictEqual(await anon.testPanelItem.findMany({ orderBy: { id: 'asc' } }), prePanelItems);
    assert.deepStrictEqual(await anon.specialty.findMany({ orderBy: { id: 'asc' } }), preSpecialties);
    assert.deepStrictEqual(await anon.testGroup.findMany({ orderBy: { id: 'asc' } }), preGroups);
    assert.deepStrictEqual(await anon.deviceTestMapping.findMany({ orderBy: { id: 'asc' } }), preMappings);
    assert.deepStrictEqual(await anon.dailyFinancialSummary.findMany({ orderBy: { day: 'asc' } }), preDaily);

    const anonSettings = await anon.settings.findUniqueOrThrow({ where: { id: 'singleton' } });
    assert.strictEqual(anonSettings.reportTemplate, 'EXECUTIVE');
    assert.strictEqual(anonSettings.cbcLayoutTemplate, 'CLASSIC_5PART');
    assert.strictEqual(anonSettings.showPanicFlags, false);
    assert.strictEqual(anonSettings.fontFamily, 'Cairo');
    assert.strictEqual(anonSettings.fontSize, 'LARGE');
    assert.strictEqual(anonSettings.printRangeScope, 'APPLICABLE_ONLY');
    assert.strictEqual(anonSettings.groupingStyle, 'specialty');
    assert.strictEqual(anonSettings.logoWidthMm, 42);
    assert.strictEqual(anonSettings.logoAlign, 'center');
    assert.strictEqual(anonSettings.logoOffsetXMm, 3);
    assert.strictEqual(anonSettings.logoOffsetYMm, -1.5);

    const anonExt = JSON.parse(anonSettings.extendedJson || '{}');
    for (const [k, expectedVal] of Object.entries(EXPECTED_VISUAL_EXTENDED)) {
      assert.deepStrictEqual(anonExt[k], expectedVal, `Settings.extendedJson.${k} must be preserved verbatim`);
    }

    await anon.$disconnect();
    console.log('   ✅ FTS5 rebuilt, strict SystemKV allowlist enforced, ConfigLock SHA-256 valid, catalog & visual settings 100% preserved!');
    console.log('\n==================================================================');
    console.log('✅ ALL ANONYMIZE-DB ASSERTIONS PASSED!');
    console.log('==================================================================');
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ ANONYMIZE-DB TEST FAILED:', err);
    process.exit(1);
  });
