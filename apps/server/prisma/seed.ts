import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import path from 'path';
import {
  INITIAL_TESTS_CATALOG,
  CATALOG_SYNC_VERSION,
  LEGACY_TEST_ID_ALIASES,
  computeMissingCatalogTests,
  computeCatalogRangeUpdates,
  toCatalogDbRecord,
  toReferenceRangeDbRecord,
} from '../../../packages/data/src/index';

const defaultDbPath = path.resolve(__dirname, 'lab.db').replace(/\\/g, '/');
process.env.DATABASE_URL = process.env.DATABASE_URL || `file:${defaultDbPath}?connection_limit=1`;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL,
    },
  },
});

async function main() {
  console.log('🌱 Starting comprehensive medical laboratory database seeding...');

  // Idempotent Seeding: NEVER delete or overwrite existing user data
  console.log('🛡️ Preserving existing data and using non-destructive insert-if-missing...');

  // 1. Lab Settings (only create if not configured)
  await prisma.settings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: {
      id: 'singleton',
      labName: 'مختبر الرضا للتحليلات الطبية التخصصية',
      labSubtitle: 'فحوصات مرضية وتطبيقية دقيقة - تشخيص إلكتروني متكامل ومعتمد',
      doctorName: 'د. أحمد الرضا',
      doctorTitle: 'استشاري التحليلات المرضية والمناعة السريرية',
      labLicense: 'MOH-IQ-2026-8842',
      whatsappNumber: '07701234567',
      currency: 'د.ع',
      address: 'بغداد - شارع الأطباء - مقابل المجمع الطبي المركزي',
      phone: '07701234567 / 07801234567',
      reportHeader: 'مختبر الرضا للتحليلات الطبية التخصصية',
      reportFooter: 'هذا التقرير تم إخراجه وتدقيقه إلكترونياً، ويعتبر معتمداً رسمياً ومطابقاً لمواصفات الجودة المخبرية الدولية (ISO 15189).',
    },
  });

  // 2. Staff Accounts
  const ownerPasswordHash = await bcrypt.hash('owner123', 10);
  const techPasswordHash = await bcrypt.hash('tech123', 10);

  await prisma.staff.upsert({
    where: { username: 'owner' },
    update: {},
    create: {
      name: 'د. أحمد الرضا (مدير المختبر)',
      username: 'owner',
      passwordHash: ownerPasswordHash,
      role: 'OWNER',
      phone: '07701112233',
    },
  });

  await prisma.staff.upsert({
    where: { username: 'tech' },
    update: {},
    create: {
      name: 'علي عبد الحسين (تقني مختبر)',
      username: 'tech',
      passwordHash: techPasswordHash,
      role: 'TECHNICIAN',
      phone: '07702223344',
    },
  });

  // 3. Referring Doctors (Idempotent)
  const findOrCreateDoctor = async (data: any) => {
    let doc = await prisma.referringDoctor.findFirst({ where: { name: data.name } });
    if (!doc) {
      doc = await prisma.referringDoctor.create({ data });
    }
    return doc;
  };

  const doc1 = await findOrCreateDoctor({
    name: 'د. علي حسين السعدي',
    phone: '07709876543',
    clinic: 'عيادة الباطنية والسكري - شارع الأطباء',
    specialty: 'أمراض باطنية وسكري وغدد صماء',
    commissionPercent: 10,
  });

  const doc2 = await findOrCreateDoctor({
    name: 'د. مريم فاضل الخفاجي',
    phone: '07801122334',
    clinic: 'مجمع العائلة للنسائية والتوليد',
    specialty: 'نسائية وتوليد وعقم',
    commissionPercent: 15,
  });

  const doc3 = await findOrCreateDoctor({
    name: 'د. مصطفى كمال الزبيدي',
    phone: '07703334455',
    clinic: 'مركز النور الطبي - جراحة الكلى والمسالك',
    specialty: 'جراحة الكلى والمسالك البولية والعقم',
    commissionPercent: 12,
  });

  const doc4 = await findOrCreateDoctor({
    name: 'د. سارة عادل الجبوري',
    phone: '07806667788',
    clinic: 'مجمع ابن سينا التخصصي',
    specialty: 'أمراض الدم والأورام',
    commissionPercent: 10,
  });

  // 4. Test Catalog (Non-destructive full canonical catalog reconciliation)
  console.log(`🧪 Reconciling canonical medical test catalog (${INITIAL_TESTS_CATALOG.length} tests, ${CATALOG_SYNC_VERSION})...`);
  const existingRows = await prisma.testCatalog.findMany({
    select: {
      id: true,
      code: true,
      name: true,
      active: true,
      refRangeLow: true,
      refRangeHigh: true,
      normalMaleLow: true,
      normalMaleHigh: true,
      normalFemaleLow: true,
      normalFemaleHigh: true,
      refRangeText: true,
    },
  });
  const missingTests = computeMissingCatalogTests(existingRows, INITIAL_TESTS_CATALOG);

  const CHUNK_SIZE = 100;
  for (let i = 0; i < missingTests.length; i += CHUNK_SIZE) {
    const batch = missingTests.slice(i, i + CHUNK_SIZE);
    await prisma.$transaction(
      batch.map((t) =>
        prisma.testCatalog.upsert({
          where: { id: t.id },
          update: {},
          create: { id: t.id, ...toCatalogDbRecord(t) },
        })
      )
    );
  }

  for (const t of missingTests) {
    if (Array.isArray((t as any).referenceRanges) && (t as any).referenceRanges.length > 0) {
      for (const rr of (t as any).referenceRanges) {
        const rrId = rr.id || `rr-${t.id}-${rr.sortOrder || 0}`;
        const rrFields = toReferenceRangeDbRecord(rr);
        await (prisma as any).referenceRange.upsert({
          where: { id: rrId },
          update: {},
          create: { id: rrId, testId: t.id, ...rrFields },
        });
      }
    }
  }

  // Reconcile normal ranges for non-user-edited tests
  const existingRanges = await (prisma as any).referenceRange.findMany({
    select: {
      id: true,
      testId: true,
      label: true,
      sex: true,
      ageMin: true,
      ageMax: true,
      ageUnit: true,
      low: true,
      high: true,
      text: true,
      unit: true,
      sortOrder: true,
      isUserEdited: true,
    },
    orderBy: { sortOrder: 'asc' },
  });
  const userEditedTestIds = new Set<string>();
  const existingRangesByTestId = new Map<string, any[]>();
  for (const rr of existingRanges) {
    if (rr.isUserEdited) userEditedTestIds.add(rr.testId);
    const arr = existingRangesByTestId.get(rr.testId) || [];
    arr.push(rr);
    existingRangesByTestId.set(rr.testId, arr);
  }

  const rangeUpdates = computeCatalogRangeUpdates(
    existingRows,
    existingRangesByTestId,
    userEditedTestIds,
    INITIAL_TESTS_CATALOG,
    LEGACY_TEST_ID_ALIASES
  );

  await prisma.$transaction(async (tx: any) => {
    for (const item of rangeUpdates) {
      if (item.scalarChanged) {
        await tx.testCatalog.update({
          where: { id: item.testId },
          data: item.scalarData,
        });
      }
      if (item.rangesChanged) {
        await tx.referenceRange.deleteMany({
          where: { testId: item.testId, isUserEdited: false },
        });
        for (let idx = 0; idx < item.targetRanges.length; idx++) {
          const rr = item.targetRanges[idx];
          const rrId = rr.id || `rr-${item.testId}-${rr.sortOrder ?? idx}`;
          const rrFields = toReferenceRangeDbRecord({ ...rr, sortOrder: rr.sortOrder ?? idx });
          await tx.referenceRange.upsert({
            where: { id: rrId },
            update: { testId: item.testId, ...rrFields, isUserEdited: false },
            create: { id: rrId, testId: item.testId, ...rrFields, isUserEdited: false },
          });
        }
      }
    }
    if (tx.systemKV?.upsert) {
      await tx.systemKV.upsert({
        where: { key: 'catalog:rangesSyncVersion' },
        update: { valueJson: JSON.stringify(CATALOG_SYNC_VERSION) },
        create: {
          key: 'catalog:rangesSyncVersion',
          valueJson: JSON.stringify(CATALOG_SYNC_VERSION),
        },
      });
    }
  });

  console.log(`✅ Catalog reconciled: inserted ${missingTests.length} missing tests, synced ${rangeUpdates.length} normal ranges.`);

  const createdTestsMap: Record<string, any> = {};
  const existingTests = await prisma.testCatalog.findMany({ where: { active: true } });
  for (const t of existingTests) {
    if (t.code && !createdTestsMap[t.code]) {
      createdTestsMap[t.code] = t;
    }
  }
  // 5. Diagnostic Panels (Packages)
  console.log('📦 Seeding diagnostic test panels...');
  const panelsData = [
    {
      name: 'باقة متابعة مرضى السكري المتكاملة (Diabetic Care Panel)',
      description: 'يشمل السكر الصائم والسكر التراكمي',
      price: 20000,
      testCodes: ['FBS', 'HBA1C'],
    },
    {
      name: 'باقة وظائف الكلى والأملاح الشاملة (KFT & Electrolytes Panel)',
      description: 'الكرياتينين، اليوريا، وحمض اليوريك',
      price: 20000,
      testCodes: ['CREAT', 'UREA', 'URIC'],
    },
    {
      name: 'باقة وظائف الكبد والمرارة الكاملة (Complete LFT Panel)',
      description: 'إنزيمات الكبد AST و ALT، الفوسفاتاز القلوي، والبيليروبين الكلي',
      price: 25000,
      testCodes: ['GPT', 'GOT', 'TSB', 'ALP'],
    },
    {
      name: 'باقة دهون الدم وصحة القلب (Lipid & Cardiovascular Panel)',
      description: 'الكوليسترول الكلي، الدهون الثلاثية، الكوليسترول النافع HDL، والكوليسترول الضار LDL',
      price: 25000,
      testCodes: ['CHOL', 'TG', 'HDL', 'LDL'],
    },
    {
      name: 'باقة الغدة الدرقية الكاملة (Thyroid Health Panel)',
      description: 'هرمون المحفز للدرقية TSH، الثايروكسين الحر Free T4، وثلاثي اليود الحر Free T3',
      price: 50000,
      testCodes: ['TSH', 'FT4', 'FT3'],
    },
  ];

  for (const panel of panelsData) {
    const existing = await prisma.testPanel.findFirst({ where: { name: panel.name } });
    if (!existing) {
      const validTestIds = panel.testCodes
        .map((code) => createdTestsMap[code]?.id)
        .filter(Boolean);

      await prisma.testPanel.create({
        data: {
          name: panel.name,
          description: panel.description,
          price: panel.price,
          items: {
            create: validTestIds.map((tId) => ({ testId: tId })),
          },
        },
      });
    }
  }

  // 6. Patients & Samples Data (Protected: only seed if table is completely empty)
  const existingPatientCount = await prisma.patient.count();
  if (existingPatientCount === 0) {
    console.log('👥 Database is empty - seeding initial demo patients, samples, and results...');
  const pat1 = await prisma.patient.create({
    data: { name: 'حيدر عبد الحسين الخفاجي', phone: '07701239988', age: 48, gender: 'ذكر' },
  });
  const pat2 = await prisma.patient.create({
    data: { name: 'زينب جاسم محمد الجبوري', phone: '07804445566', age: 29, gender: 'أنثى' },
  });
  const pat3 = await prisma.patient.create({
    data: { name: 'عمر طارق السامرائي', phone: '07707778899', age: 62, gender: 'ذكر' },
  });
  const pat4 = await prisma.patient.create({
    data: { name: 'نور الهدى كريم التميمي', phone: '07809990011', age: 24, gender: 'أنثى' },
  });

  // Sample 1: Ready with mixed results & abnormal flag
  await prisma.sample.create({
    data: {
      sampleNumber: 1001,
      patientId: pat1.id,
      doctorId: doc1.id,
      status: 'READY',
      isUrgent: false,
      priceTotal: 45000,
      discount: 5000,
      discountPercent: 10,
      paidAmount: 40000,
      remainingAmount: 0,
      paymentMethod: 'نقداً',
      notes: 'المريض صائم منذ 12 ساعة - يعاني من دوار وإرهاق متكرر',
      tests: {
        create: [
          {
            testId: createdTestsMap['CBC'].id,
            priceAtTime: 15000,
            costAtTime: 2500,
            resultValue: '11.2',
            isAbnormal: true,
            isCritical: false,
            interpretation: 'Mild microcytic anemia detected (فقر دم خفيف)',
            refRangeLow: createdTestsMap['CBC'].normalMaleLow,
            refRangeHigh: createdTestsMap['CBC'].normalMaleHigh,
            refRangeText: '13.5 - 17.5',
            unit: 'g/dL',
          },
          {
            testId: createdTestsMap['FBS'].id,
            priceAtTime: 5000,
            costAtTime: 800,
            resultValue: '154',
            isAbnormal: true,
            isCritical: false,
            interpretation: 'Impaired fasting glucose - Diabetic range (ارتفاع سكر الصائم)',
            refRangeLow: 70,
            refRangeHigh: 100,
            refRangeText: '70 - 100',
            unit: 'mg/dL',
          },
          {
            testId: createdTestsMap['HBA1C'].id,
            priceAtTime: 15000,
            costAtTime: 3500,
            resultValue: '7.9',
            isAbnormal: true,
            isCritical: false,
            interpretation: 'Uncontrolled diabetes mellitus (سكر تراكمي غير منتظم)',
            refRangeLow: 4.0,
            refRangeHigh: 5.6,
            refRangeText: '4.0 - 5.6',
            unit: '%',
          },
          {
            testId: createdTestsMap['CREAT'].id,
            priceAtTime: 7000,
            costAtTime: 1200,
            resultValue: '0.9',
            isAbnormal: false,
            isCritical: false,
            interpretation: 'Normal kidney function (وظائف الكلى سليمة)',
            refRangeLow: 0.7,
            refRangeHigh: 1.3,
            refRangeText: '0.7 - 1.3',
            unit: 'mg/dL',
          },
        ],
      },
    },
  });

  // Sample 2: STAT Urgent In-Progress Sample with Thyroid & Fertility
  await prisma.sample.create({
    data: {
      sampleNumber: 1002,
      patientId: pat2.id,
      doctorId: doc2.id,
      status: 'IN_PROGRESS',
      isUrgent: true, // STAT
      priceTotal: 65000,
      discount: 0,
      discountPercent: 0,
      paidAmount: 35000,
      remainingAmount: 30000,
      paymentMethod: 'آجل',
      notes: 'عينة إسعافية عاجلة (STAT) - متبقي 30,000 د.ع عند الاستلام',
      tests: {
        create: [
          {
            testId: createdTestsMap['TSH'].id,
            priceAtTime: 20000,
            costAtTime: 4000,
            resultValue: '8.4',
            isAbnormal: true,
            isCritical: false,
            interpretation: 'Primary Hypothyroidism pattern (قصور نشاط الغدة الدرقية)',
            refRangeLow: 0.4,
            refRangeHigh: 4.2,
            refRangeText: '0.4 - 4.2',
            unit: 'uIU/mL',
          },
          {
            testId: createdTestsMap['PRL'].id,
            priceAtTime: 20000,
            costAtTime: 4000,
            resultValue: null,
            isAbnormal: false,
            isCritical: false,
            refRangeLow: 4.0,
            refRangeHigh: 25.0,
            refRangeText: '4.0 - 25.0',
            unit: 'ng/mL',
          },
          {
            testId: createdTestsMap['VITD'].id,
            priceAtTime: 25000,
            costAtTime: 5500,
            resultValue: null,
            isAbnormal: false,
            isCritical: false,
            refRangeLow: 30,
            refRangeHigh: 100,
            refRangeText: '30 - 100',
            unit: 'ng/mL',
          },
        ],
      },
    },
  });

  // Sample 3: Received sample awaiting technician entry
  await prisma.sample.create({
    data: {
      sampleNumber: 1003,
      patientId: pat3.id,
      doctorId: doc3.id,
      status: 'RECEIVED',
      isUrgent: false,
      priceTotal: 40000,
      discount: 0,
      paidAmount: 40000,
      remainingAmount: 0,
      paymentMethod: 'نقداً',
      notes: 'فحوصات البروستات والمسالك البولية',
      tests: {
        create: [
          {
            testId: createdTestsMap['PSA-TOT'].id,
            priceAtTime: 25000,
            costAtTime: 5000,
            refRangeLow: 0,
            refRangeHigh: 4.0,
            refRangeText: '< 4.0',
            unit: 'ng/mL',
          },
          {
            testId: createdTestsMap['GUE'].id,
            priceAtTime: 5000,
            costAtTime: 800,
            refRangeText: 'Normal',
            unit: '',
          },
          {
            testId: createdTestsMap['CREAT'].id,
            priceAtTime: 7000,
            costAtTime: 1200,
            refRangeLow: 0.7,
            refRangeHigh: 1.3,
            refRangeText: '0.7 - 1.3',
            unit: 'mg/dL',
          },
        ],
      },
    },
  });

  // 7. Dedicated Debtors
  console.log('💳 Seeding debtors and accounts...');
  const debtor1 = await prisma.debtor.create({
    data: {
      name: 'مستشفى الشفاء التخصصي (حساب توريد فحوصات)',
      phone: '07705554433',
      notes: 'تسوية حساب شهرية كل يوم 1 من الشهر',
      transactions: {
        create: [
          { type: 'DEBT', amount: 350000, notes: 'تحاليل عينات باقة القلب والأورام' },
          { type: 'PAYMENT', amount: 150000, notes: 'دفعة تحصيل نقدية رقم وصل 402' },
        ],
      },
    },
  });

  const debtor2 = await prisma.debtor.create({
    data: {
      name: 'عيادة د. علي السعدي (حساب الفحوصات العاجلة)',
      phone: '07709876543',
      notes: 'حساب تحاليل مرضى العيادة الآجلة',
      transactions: {
        create: [
          { type: 'DEBT', amount: 120000, notes: 'فحوصات سكري وغدد صماء' },
          { type: 'PAYMENT', amount: 70000, notes: 'تسديد دفعة نقدية' },
        ],
      },
    },
  });

  // 8. Reagents & Inventory Items with Smart Expiry Radar
  console.log('🧪 Seeding inventory and reagents...');
  const today = new Date();
  const expiredDate = new Date(today.getTime() - 20 * 24 * 60 * 60 * 1000); // Expired 20 days ago
  const expiringSoonDate = new Date(today.getTime() + 12 * 24 * 60 * 60 * 1000); // Expiring in 12 days
  const safeDate1 = new Date(today.getTime() + 150 * 24 * 60 * 60 * 1000); // 5 months
  const safeDate2 = new Date(today.getTime() + 280 * 24 * 60 * 60 * 1000); // 9 months

  await prisma.inventoryItem.createMany({
    data: [
      {
        name: 'محلول كاشف صورة الدم CBC Reagent 3-Part Pack',
        unit: 'عبوة 20 لتر',
        quantity: 4,
        reorderThreshold: 2,
        expiryDate: safeDate1,
        costPerUnit: 140000,
        lotNumber: 'LOT-CBC-2026-A',
        supplier: 'شركة الأمل للأجهزة والحلول الطبية',
      },
      {
        name: 'كاسيتات فحص السكر التراكمي HbA1c Cartridges',
        unit: 'صندوق (50 فحص)',
        quantity: 2,
        reorderThreshold: 4,
        expiryDate: expiringSoonDate, // Warning: < 30 days!
        costPerUnit: 90000,
        lotNumber: 'LOT-A1C-982',
        supplier: 'الوكيل العلمي المعتمد',
      },
      {
        name: 'محلول معايرة ومراقبة الجودة TSH Calibrator Kit',
        unit: 'كيت معايرة 10 مل',
        quantity: 1,
        reorderThreshold: 2,
        expiryDate: expiredDate, // Expired alert!
        costPerUnit: 95000,
        lotNumber: 'LOT-TSH-CAL-EX',
        supplier: 'شركة بايوتيك للتشخيص المناعي',
      },
      {
        name: 'كاشف فحص وظائف الكلى Creatinine Reagent Kit (Jaffe Method)',
        unit: 'صندوق (200 فحص)',
        quantity: 6,
        reorderThreshold: 2,
        expiryDate: safeDate2,
        costPerUnit: 65000,
        lotNumber: 'LOT-CREAT-2026-X',
        supplier: 'مذخر بغداد للمستلزمات المخبرية',
      },
      {
        name: 'أنابيب سحب الدم البنفسجية K3-EDTA Tubes 3ml',
        unit: 'باكيت 100 أنبوب',
        quantity: 18,
        reorderThreshold: 5,
        expiryDate: safeDate2,
        costPerUnit: 16000,
        lotNumber: 'LOT-TB-EDTA-88',
        supplier: 'شركة النقاء للمستهلكات الطبية',
      },
      {
        name: 'أنابيب سحب الدم الصفراء مع جل وفصل Gel & Clot Activator 5ml',
        unit: 'باكيت 100 أنبوب',
        quantity: 22,
        reorderThreshold: 8,
        expiryDate: safeDate2,
        costPerUnit: 18000,
        lotNumber: 'LOT-TB-GEL-91',
        supplier: 'شركة النقاء للمستهلكات الطبية',
      },
      {
        name: 'شرائط فحص الإدرار العام Urine Reagent 10-Parameter Strips',
        unit: 'عبوة 100 شريط',
        quantity: 3,
        reorderThreshold: 4,
        expiryDate: expiringSoonDate,
        costPerUnit: 22000,
        lotNumber: 'LOT-URN-10P',
        supplier: 'مذخر الشفاء',
      },
    ],
  });

  // 9. Operational Expenses
  console.log('💰 Seeding expenses and financial logs...');
  await prisma.expense.createMany({
    data: [
      { description: 'إيجار مقر المختبر الشهري', amount: 750000, category: 'إيجار' },
      { description: 'شراء شحنة كواشف ومستلزمات سحب دم', amount: 380000, category: 'كواشف ومواد' },
      { description: 'صيانة دورية ومعايرة جهاز CBC والتحليل الآلي', amount: 75000, category: 'صيانة' },
      { description: 'فاتورة الكهرباء والمولد الخاص بالمختبر', amount: 150000, category: 'كهرباء ووقود' },
      { description: 'شراء أوراق تقارير حرارية ورولات باركود', amount: 45000, category: 'قرطاسية ومطبوعات' },
    ],
  });

  // 10. Quarterly Archived Historical Sample (Delta Check demonstration)
  await prisma.resultArchive.create({
    data: {
      periodLabel: 'Q4 2025 (أكتوبر - ديسمبر)',
      quarter: 4,
      year: 2025,
      patientName: 'حيدر عبد الحسين الخفاجي',
      sampleNum: 880,
      testSummary: 'CBC, FBS, HbA1c, Creatinine',
      resultsJson: JSON.stringify([
        { testName: 'صورة الدم الكاملة (CBC)', result: '12.8 g/dL', isAbnormal: false, unit: 'g/dL' },
        { testName: 'سكر الدم الصائم (FBS)', result: '185 mg/dL', isAbnormal: true, unit: 'mg/dL' },
        { testName: 'السكر التراكمي (HbA1c)', result: '8.8 %', isAbnormal: true, unit: '%' },
        { testName: 'الكرياتينين (Creatinine)', result: '1.0 mg/dL', isAbnormal: false, unit: 'mg/dL' },
      ]),
      sampleDate: new Date('2025-11-20'),
    },
  });
  } else {
    console.log(`🔒 Existing patient records found (${existingPatientCount} patients). Skipped demo patient/sample seed to protect real data.`);
  }

  console.log('✨ Comprehensive medical laboratory seeding completed successfully!');
}

main()
  .catch((e) => {
    console.error('❌ Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
