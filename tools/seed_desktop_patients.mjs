#!/usr/bin/env node
/**
 * Labryo desktop data seeder (additive, live-safe).
 *
 * Adds realistic Arabic patients + samples + tests + financial ledger rows to an
 * existing Labryo SQLite database (the desktop app's lab.db by default).
 * It never drops or recreates tables and never deletes existing rows.
 *
 * Usage (PowerShell):
 *   node tools/seed_desktop_patients.mjs --patients 100000
 *   node tools/seed_desktop_patients.mjs --db "D:\path\lab.db" --patients 1000 --no-backup
 *
 * Options:
 *   --db <path>        Target SQLite database (default: %APPDATA%\@lab-manager\desktop\data\lab.db)
 *   --patients <n>     Number of NEW patients to add (default: 100000)
 *   --no-backup        Skip the automatic VACUUM INTO backup
 *   --no-samples       Add patients only
 *   --no-financial     Do not write FinancialTransaction / DailyFinancialSummary rows
 *   --no-debts         Do not create Debtor / DebtRecord rows for unpaid balances
 *   --no-expenses      Do not create Expense / EXPENSE transaction rows
 *   --help             Show this help
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const DAY_MS = 86_400_000;

function printHelp() {
  console.log(
    [
      'Labryo desktop data seeder (additive)',
      '',
      '  node tools/seed_desktop_patients.mjs --patients 100000',
      '  node tools/seed_desktop_patients.mjs --db "C:\\path\\lab.db" --patients 1000 --no-backup',
      '',
      'Options:',
      '  --db <path>      Target SQLite database (default: %APPDATA%\\@lab-manager\\desktop\\data\\lab.db)',
      '  --patients <n>   Number of NEW patients to add (default: 100000)',
      '  --no-backup      Skip the automatic VACUUM INTO backup',
      '  --no-samples     Add patients only',
      '  --no-financial   Skip FinancialTransaction / DailyFinancialSummary rows',
      '  --no-debts       Skip Debtor / DebtRecord rows',
      '  --no-expenses    Skip Expense / EXPENSE rows',
      '',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const out = {
    db: null,
    patients: 100000,
    backup: true,
    samples: true,
    financial: true,
    debts: true,
    expenses: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else if (a === '--db') {
      out.db = argv[++i];
    } else if (a.startsWith('--db=')) {
      out.db = a.slice(5);
    } else if (a === '--patients') {
      out.patients = Number(argv[++i]);
    } else if (a.startsWith('--patients=')) {
      out.patients = Number(a.slice('--patients='.length));
    } else if (a === '--no-backup') {
      out.backup = false;
    } else if (a === '--no-samples') {
      out.samples = false;
    } else if (a === '--no-financial') {
      out.financial = false;
    } else if (a === '--no-debts') {
      out.debts = false;
    } else if (a === '--no-expenses') {
      out.expenses = false;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (!Number.isFinite(out.patients) || out.patients <= 0) {
    throw new Error('--patients must be a positive integer.');
  }
  if (!out.db) {
    const roaming = process.env.APPDATA;
    if (!roaming) throw new Error('APPDATA is not set; pass --db explicitly.');
    out.db = path.join(roaming, '@lab-manager', 'desktop', 'data', 'lab.db');
  }
  return out;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .toLowerCase()
    .trim();
}

function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^0-9]/g, '');
  return digits.length > 0 ? digits : null;
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isElectronicMethod(method) {
  const m = String(method || '').trim();
  const low = m.toLowerCase();
  return (
    low.includes('zain') ||
    low.includes('card') ||
    low.includes('pos') ||
    low.includes('transfer') ||
    low.includes('electronic') ||
    m.includes('زين') ||
    m.includes('بطاقة') ||
    m.includes('تحويل')
  );
}

function formatDuration(ms) {
  const sec = Math.max(0, ms / 1000);
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${Math.round(sec % 60)}s`;
}

const MALE_FIRST_NAMES = [
  'علي', 'محمد', 'حسين', 'أحمد', 'عباس', 'مصطفى', 'حسن', 'جعفر', 'كاظم', 'عمر',
  'يوسف', 'كرار', 'حيدر', 'سجاد', 'أمير', 'مرتضى', 'صادق', 'منتظر', 'مهدي', 'رياض',
  'وسام', 'زيد', 'إبراهيم', 'خالد', 'عبد الله', 'قاسم', 'ناصر', 'سيف', 'طه', 'أنور',
  'عمار', 'باقر', 'جواد', 'عبد الحسين', 'عبد الرزاق', 'فاضل', 'ليث', 'مؤمل', 'نزار', 'هيثم',
];

const FEMALE_FIRST_NAMES = [
  'زينب', 'فاطمة', 'مريم', 'نور', 'رقية', 'فاطمة الزهراء', 'سارة', 'هدى', 'بتول', 'آمنة',
  'أسماء', 'رنا', 'رغد', 'شهد', 'دعاء', 'آلاء', 'إسراء', 'حوراء', 'زهراء', 'علياء',
  'ندى', 'سجى', 'ملك', 'جنى', 'ريم', 'أميرة', 'تبارك', 'تقى', 'خديجة', 'دينا',
  'رسل', 'زهرة', 'سندس', 'شيماء', 'صفاء', 'عذراء', 'غفران', 'كوثر', 'لينا', 'مروة',
];

const MIDDLE_NAMES = [
  'عبد الله', 'كاظم', 'علي', 'حسن', 'محمود', 'رشيد', 'سلمان', 'فاضل', 'جبار', 'طالب',
  'حاتم', 'خالد', 'عبد الحسين', 'عبد الرزاق', 'ناصر', 'مهدي', 'صباح', 'جليل', 'قاسم', 'هادي',
  'عادل', 'وليد', 'سعد', 'رياض', 'باقر', 'جواد', 'عقيل', 'منير', 'نعمة', 'ياسر',
];

const LAST_NAMES = [
  'العلي', 'الموسوي', 'الربيعي', 'الشمري', 'التميمي', 'الساعدي', 'الجبوري', 'الدليمي', 'الخفاجي', 'العامري',
  'الحسيني', 'الكعبي', 'الزبيدي', 'البياتي', 'الطائي', 'العبيدي', 'المشهداني', 'الجنابي', 'الفتلاوي', 'الأسدي',
  'المياحي', 'الوائلي', 'الحسناوي', 'الشرع', 'السوداني', 'الكناني', 'الزيدي', 'الحسني', 'العزاوي', 'الرفاعي',
];

const ADDRESSES = [
  'بغداد - الكرادة', 'بغداد - مدينة الصدر', 'بغداد - الحبيبية', 'بغداد - الشعلة', 'بغداد - المنصور',
  'البصرة - العشار', 'البصرة - الزبير', 'النجف - حي السلام', 'كربلاء - حي الحسين', 'الديوانية - المركز',
  'السماوة - المركز', 'الحلة - المركز', 'الموصل - الجامعة', 'أربيل - عينكاوا', 'السليمانية - سالم',
  'الناصرية - الحسين', 'العمارة - المركز', 'الكوت - المركز', 'الرمادي - المركز', 'بعقوبة - المركز',
];

const EXPENSE_TEMPLATES = [
  { description: 'شراء كواشف ومحاليل مخبرية', category: 'كواشف ومواد', min: 45000, max: 150000 },
  { description: 'صيانة أجهزة المختبر', category: 'صيانة', min: 20000, max: 80000 },
  { description: 'قرطاسية ومطبوعات', category: 'قرطاسية ومطبوعات', min: 10000, max: 40000 },
  { description: 'وقود المولد الكهربائي', category: 'كهرباء ووقود', min: 15000, max: 60000 },
  { description: 'رواتب الكادر المختبري', category: 'رواتب', min: 80000, max: 180000 },
  { description: 'إيجار المختبر الشهري', category: 'إيجار', min: 100000, max: 250000 },
];

function assertTableExists(db, table) {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!row) throw new Error(`Target database is missing table "${table}".`);
}

function checkAppIsClosed(dbPath) {
  const lockPath = `${dbPath}.lock`;
  if (!fs.existsSync(lockPath)) return;
  let lock = null;
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch {
    return;
  }
  const pid = Number(lock && lock.pid);
  if (!Number.isInteger(pid) || pid <= 0) return;
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch (err) {
    alive = err && err.code !== 'ESRCH';
  }
  if (alive) {
    throw new Error(
      `البرنامج قيد التشغيل (PID ${pid}). أغلق Labryo LIMS بالكامل ثم أعد تشغيل أداة الحقن.`
    );
  }
  console.log(`ℹ️  Lock file belongs to dead PID ${pid}; the desktop app is closed.`);
}

function backupDatabase(db, dbPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(repoRoot, 'backups', `pre-seed-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });
  const destination = path.join(backupDir, 'lab.db');
  const sqlPath = destination.replace(/\\/g, '/').replace(/'/g, "''");
  db.exec(`VACUUM INTO '${sqlPath}';`);

  const backup = new DatabaseSync(destination, { readOnly: true });
  const quick = backup.prepare('PRAGMA quick_check').all().map((r) => Object.values(r)[0]);
  const counts = backup
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM "Patient") AS patients,
         (SELECT COUNT(*) FROM "Sample") AS samples,
         (SELECT COUNT(*) FROM "SampleTest") AS sampleTests,
         (SELECT COUNT(*) FROM "FinancialTransaction") AS transactions;`
    )
    .get();
  backup.close();

  const ok = quick.length === 1 && String(quick[0]).toLowerCase() === 'ok';
  fs.writeFileSync(
    path.join(backupDir, 'README.txt'),
    [
      'نسخة احتياطية كاملة قبل حقن بيانات تجريبية',
      `التاريخ: ${new Date().toISOString()}`,
      `قاعدة المصدر: ${dbPath}`,
      `فحص السلامة: ${quick.join(', ')}`,
      `المريضات/المرضى: ${counts.patients}`,
      `العينات: ${counts.samples}`,
      `الفحوصات: ${counts.sampleTests}`,
      `الحركات المالية: ${counts.transactions}`,
      '',
      'للاستعادة:',
      '1) أغلق برنامج Labryo LIMS بالكامل.',
      '2) احتفظ بنسخة من ملفات data\\lab.db و lab.db-wal و lab.db-shm الحالية.',
      '3) انسخ ملف lab.db من هذا المجلد فوق ملف data\\lab.db.',
      '4) احذف lab.db-wal و lab.db-shm ثم شغّل البرنامج.',
      '',
    ].join('\n'),
    'utf8'
  );

  if (!ok) {
    throw new Error(`Backup integrity check failed: ${quick.join(', ')}`);
  }
  return { backupDir, destination, quick, counts };
}

function createStatements(db) {
  return {
    patient: db.prepare(
      `INSERT INTO "Patient" (
         "id","name","normalizedName","phone","normalizedPhone","age","birthDate",
         "birthDateEstimated","gender","referringDoctorId","referringDoctorName","address",
         "isDeleted","createdAt","updatedAt"
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?);`
    ),
    sample: db.prepare(
      `INSERT INTO "Sample" (
         "id","sampleNumber","patientId","doctorId","referringDoctorName","status","isUrgent",
         "priceTotal","discount","discountPercent","paidAmount","remainingAmount","paymentStatus",
         "paymentMethod","createdById","collectionTime","deliveredAt","isDeleted","createdAt","updatedAt"
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?);`
    ),
    sampleTest: db.prepare(
      `INSERT INTO "SampleTest" (
         "id","sampleId","testId","resultValue","isAbnormal","status","priceAtTime","costAtTime",
         "refRangeLow","refRangeHigh","refRangeText","unit","enteredById","enteredAt","createdAt",
         "isCritical","includePrevious","isCalculated","isAutoImported"
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,0,0);`
    ),
    transaction: db.prepare(
      `INSERT INTO "FinancialTransaction" (
         "id","voucherNumber","type","category","amount","paymentMethod","patientId","sampleId",
         "doctorId","createdById","description","notes","createdAt"
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?);`
    ),
    debtor: db.prepare(
      `INSERT OR IGNORE INTO "Debtor" ("id","name","phone","type","patientId","createdAt")
       VALUES (?,?,?,'PATIENT',?,?);`
    ),
    debtRecord: db.prepare(
      `INSERT INTO "DebtRecord" ("id","debtorId","sampleId","type","amount","paymentMethod","notes","createdAt")
       VALUES (?,?,?,'DEBT',?,?,?,?);`
    ),
    expense: db.prepare(
      `INSERT INTO "Expense" (
         "id","voucherNumber","description","amount","category","paymentMethod","staffName","date","createdAt"
       ) VALUES (?,?,?,?,?,?,?,?,?);`
    ),
    summary: db.prepare(
      `INSERT INTO "DailyFinancialSummary" (
         "day","revenue","expenses","refunds","cashTotal","electronicTotal","sampleCount","updatedAt"
       ) VALUES (?,?,?,0,?,?,?,?)
       ON CONFLICT("day") DO UPDATE SET
         "revenue" = "revenue" + excluded."revenue",
         "expenses" = "expenses" + excluded."expenses",
         "cashTotal" = "cashTotal" + excluded."cashTotal",
         "electronicTotal" = "electronicTotal" + excluded."electronicTotal",
         "sampleCount" = "sampleCount" + excluded."sampleCount",
         "updatedAt" = excluded."updatedAt";`
    ),
    systemKV: db.prepare(
      `INSERT INTO "SystemKV" ("key","valueJson","updatedAt") VALUES (?,?,?)
       ON CONFLICT("key") DO UPDATE SET
         "valueJson" = excluded."valueJson",
         "updatedAt" = excluded."updatedAt";`
    ),
  };
}

function deleteStaleTmpJournal(dbPath) {
  // The legacy JSON journal is unrelated to SQLite; only report it without touching it.
  const journal = path.join(path.dirname(dbPath), 'lab_store.journal.ndjson');
  if (fs.existsSync(journal)) {
    console.log('ℹ️  Legacy JSON journal detected; SQLite is the primary store and will be left untouched.');
  }
}

function run() {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = path.resolve(args.db);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database not found: ${dbPath}`);
  }
  checkAppIsClosed(dbPath);

  console.log(`📂 Target database: ${dbPath}`);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 15000;');
  db.exec('PRAGMA foreign_keys = ON;');

  for (const table of [
    'Patient',
    'Sample',
    'SampleTest',
    'TestCatalog',
    'ReferringDoctor',
    'FinancialTransaction',
    'DailyFinancialSummary',
  ]) {
    assertTableExists(db, table);
  }
  if (args.debts) {
    assertTableExists(db, 'Debtor');
    assertTableExists(db, 'DebtRecord');
  }
  if (args.expenses) assertTableExists(db, 'Expense');

  const before = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM "Patient") AS patients,
         (SELECT COUNT(*) FROM "Sample") AS samples,
         (SELECT COUNT(*) FROM "SampleTest") AS sampleTests,
         (SELECT COUNT(*) FROM "FinancialTransaction") AS transactions;`
    )
    .get();
  const version = db.prepare('PRAGMA user_version;').get();
  console.log(
    `📊 Before: patients=${before.patients}, samples=${before.samples}, tests=${before.sampleTests}, transactions=${before.transactions} (schema v${version.user_version})`
  );

  let backup = null;
  if (args.backup) {
    console.log('💾 Creating a consistent VACUUM INTO backup...');
    backup = backupDatabase(db, dbPath);
    console.log(`✅ Backup: ${backup.destination} (quick_check=${backup.quick.join(', ')})`);
  } else {
    console.log('⚠️  Backup skipped (--no-backup).');
  }

  deleteStaleTmpJournal(dbPath);

  const activeTests = db
    .prepare(
      `SELECT "id","code","name","price","costEstimate","refRangeLow","refRangeHigh","refRangeText","unit","category"
       FROM "TestCatalog" WHERE "active" = 1 AND "price" > 0;`
    )
    .all()
    .map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      price: Number(t.price) || 0,
      costEstimate: Number(t.costEstimate) || 0,
      refRangeLow: t.refRangeLow === null ? null : Number(t.refRangeLow),
      refRangeHigh: t.refRangeHigh === null ? null : Number(t.refRangeHigh),
      refRangeText: t.refRangeText || null,
      unit: t.unit || null,
      category: t.category || 'عام',
    }));
  if (activeTests.length < 2) {
    throw new Error('Need at least two active catalog tests with a price greater than zero.');
  }

  let doctors = db
    .prepare('SELECT "id","name" FROM "ReferringDoctor" WHERE "isActive" = 1;')
    .all()
    .map((d) => ({ id: d.id, name: d.name }));
  if (doctors.length === 0) {
    const insertDoctor = db.prepare(
      `INSERT INTO "ReferringDoctor" ("id","name","commissionPercent","isActive","createdAt")
       VALUES (?,?,?,1,?);`
    );
    const names = ['د. أحمد كريم', 'د. مريم فاضل', 'د. مصطفى كمال', 'د. سارة عادل', 'د. علي حسين'];
    for (let i = 0; i < names.length; i++) {
      const id = `doc-seed-${Date.now().toString(36)}-${i + 1}`;
      insertDoctor.run(id, names[i], 10, Date.now());
      doctors.push({ id, name: names[i] });
    }
    console.log(`➕ Added ${doctors.length} demo referring doctors.`);
  }

  const testsByCategory = new Map();
  for (const test of activeTests) {
    if (!testsByCategory.has(test.category)) testsByCategory.set(test.category, []);
    testsByCategory.get(test.category).push(test);
  }
  const categories = [...testsByCategory.values()].filter((list) => list.length > 0);

  const maxSampleRow = db.prepare('SELECT COALESCE(MAX("sampleNumber"), 0) AS m FROM "Sample";').get();
  let nextSampleNumber = Math.max(1000, Number(maxSampleRow.m) || 0) + 1;

  const maxVoucherRow = db
    .prepare(
      `SELECT MAX(v) AS m FROM (
         SELECT COALESCE(MAX("voucherNumber"), 0) AS v FROM "FinancialTransaction"
         UNION ALL SELECT COALESCE(MAX("voucherNumber"), 0) FROM "Expense"
         UNION ALL SELECT COALESCE(MAX("voucherNumber"), 0) FROM "DebtRecord"
       );`
    )
    .get();
  let nextVoucher = Math.max(1000, Number(maxVoucherRow.m) || 0) + 1;

  const seed = (Date.now() ^ Math.imul(args.patients, 2654435761)) >>> 0;
  const rand = mulberry32(seed);
  const now = Date.now();
  const runTag = Date.now().toString(36);
  const statements = createStatements(db);

  const summary = new Map();
  const addSummary = (day, key, amount) => {
    let row = summary.get(day);
    if (!row) {
      row = { revenue: 0, expenses: 0, cashTotal: 0, electronicTotal: 0, sampleCount: 0 };
      summary.set(day, row);
    }
    row[key] += amount;
  };

  const target = Math.trunc(args.patients);
  const BATCH = 500;
  let insertedPatients = 0;
  let insertedSamples = 0;
  let insertedTests = 0;
  let insertedTransactions = 0;
  let insertedExpenses = 0;
  let insertedDebtRecords = 0;
  let maxVoucherUsed = nextVoucher - 1;
  let debtSequence = 0;
  const startedAt = Date.now();

  // -------------------- Expenses (independent of patients) --------------------
  if (args.expenses) {
    const expenseDays = 730;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (let d = 0; d < expenseDays; d++) {
        const count = rand() < 0.1 ? 2 : rand() < 0.55 ? 1 : 0;
        for (let e = 0; e < count; e++) {
          const template = EXPENSE_TEMPLATES[Math.floor(rand() * EXPENSE_TEMPLATES.length)];
          const amount = Math.round((template.min + rand() * (template.max - template.min)) / 500) * 500;
          const createdAt = todayStart.getTime() - d * DAY_MS + (9 + Math.floor(rand() * 9)) * 3_600_000;
          const voucherNumber = nextVoucher++;
          const expenseId = `exp-seed-${runTag}-${insertedExpenses + 1}`;
          const description = `${template.description} #${insertedExpenses + 1}`;
          const paymentMethod = rand() < 0.8 ? 'نقداً' : 'تحويل';
          statements.expense.run(
            expenseId,
            voucherNumber,
            description,
            amount,
            template.category,
            paymentMethod,
            'single_operator',
            createdAt,
            createdAt
          );
          if (args.financial) {
            statements.transaction.run(
              `tx-seed-${runTag}-exp-${insertedExpenses + 1}`,
              voucherNumber,
              'EXPENSE',
              template.category,
              amount,
              paymentMethod,
              null,
              null,
              null,
              'single_operator',
              description,
              `بواسطة: single_operator`,
              createdAt
            );
          }
          addSummary(localDay(createdAt), 'expenses', amount);
          insertedExpenses++;
          if (voucherNumber > maxVoucherUsed) maxVoucherUsed = voucherNumber;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
    console.log(`🧾 Added ${insertedExpenses.toLocaleString()} expense vouchers.`);
  }

  // -------------------- Patients + samples --------------------
  console.log(`🚀 Adding ${target.toLocaleString()} patients...`);
  db.exec('PRAGMA synchronous = OFF;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -131072;');
  db.exec('PRAGMA mmap_size = 0;');

  const finishBatch = (pStart, pEnd) => {
    db.exec('COMMIT');
    insertedPatients += pEnd - pStart;
    if (insertedPatients % 5000 !== 0 && insertedPatients !== target) return;
    const elapsed = Date.now() - startedAt;
    const rate = insertedPatients / Math.max(0.001, elapsed / 1000);
    const remaining = target - insertedPatients;
    const eta = rate > 0 ? remaining / rate : 0;
    console.log(
      `   ${insertedPatients.toLocaleString()}/${target.toLocaleString()} ` +
        `(${((insertedPatients / target) * 100).toFixed(1)}%) | samples=${insertedSamples.toLocaleString()} ` +
        `tests=${insertedTests.toLocaleString()} | ${formatDuration(elapsed)} elapsed | ETA ${formatDuration(eta * 1000)}`
    );
  };

  for (let pStart = 0; pStart < target; pStart += BATCH) {
    const pEnd = Math.min(target, pStart + BATCH);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (let i = pStart; i < pEnd; i++) {
        const patientId = `pat-seed-${runTag}-${String(i + 1).padStart(6, '0')}`;
        const male = rand() < 0.5;
        const first = male
          ? MALE_FIRST_NAMES[Math.floor(rand() * MALE_FIRST_NAMES.length)]
          : FEMALE_FIRST_NAMES[Math.floor(rand() * FEMALE_FIRST_NAMES.length)];
        const middle = MIDDLE_NAMES[Math.floor(rand() * MIDDLE_NAMES.length)];
        const last = LAST_NAMES[Math.floor(rand() * LAST_NAMES.length)];
        const fullName = `${first} ${middle} ${last}`;
        const gender = male ? 'ذكر' : 'أنثى';
        const hasPhone = rand() > 0.03;
        const phonePrefixes = ['0770', '0771', '0772', '0780', '0781', '0782', '0750', '0751'];
        const phone = hasPhone
          ? `${phonePrefixes[i % phonePrefixes.length]}${String(1_000_000 + i).slice(-7)}`
          : null;

        const doctor = rand() < 0.65 ? doctors[Math.floor(rand() * doctors.length)] : null;
        const age = 1 + Math.floor(rand() * 89);
        const birthDate = now - Math.round((age + rand()) * 365.25 * DAY_MS);
        const address = rand() < 0.55 ? ADDRESSES[Math.floor(rand() * ADDRESSES.length)] : null;
        const isToday = i % 250 === 0;
        const patientCreatedAt = isToday
          ? now - Math.floor(rand() * 6 * 3_600_000)
          : now - Math.floor(rand() * 730) * DAY_MS - Math.floor(rand() * DAY_MS);

        statements.patient.run(
          patientId,
          fullName,
          normalizeArabic(fullName),
          phone,
          normalizePhone(phone),
          age,
          birthDate,
          0,
          gender,
          doctor ? doctor.id : null,
          doctor ? doctor.name : null,
          address,
          patientCreatedAt,
          patientCreatedAt
        );

        const sampleRoll = rand();
        const sampleCount =
          sampleRoll < 0.15 ? 1 : sampleRoll < 0.45 ? 2 : sampleRoll < 0.75 ? 3 : sampleRoll < 0.9 ? 4 : 5;

        for (let sOff = 0; sOff < sampleCount; sOff++) {
          const sampleCreatedAt = Math.min(
            now - 60_000,
            patientCreatedAt + Math.floor(rand() * Math.max(1, now - patientCreatedAt))
          );
          const ageDays = (now - sampleCreatedAt) / DAY_MS;
          let status;
          if (ageDays <= 2) {
            const roll = rand();
            status = roll < 0.35 ? 'RECEIVED' : roll < 0.6 ? 'IN_PROGRESS' : roll < 0.85 ? 'READY' : 'COMPLETED';
          } else if (ageDays <= 7) {
            const roll = rand();
            status = roll < 0.15 ? 'IN_PROGRESS' : roll < 0.35 ? 'READY' : roll < 0.8 ? 'COMPLETED' : 'DELIVERED';
          } else {
            status = rand() < 0.35 ? 'DELIVERED' : 'COMPLETED';
          }

          const testRoll = rand();
          const wantedTests =
            testRoll < 0.2 ? 2 : testRoll < 0.55 ? 3 : testRoll < 0.85 ? 4 : Math.min(5, activeTests.length);
          const chosen = new Map();
          const primary = categories[Math.floor(rand() * categories.length)];
          let guard = 0;
          while (chosen.size < wantedTests && guard++ < wantedTests * 20) {
            const pool = rand() < 0.75 ? primary : categories[Math.floor(rand() * categories.length)];
            const test = pool[Math.floor(rand() * pool.length)];
            chosen.set(test.id, test);
          }
          while (chosen.size < wantedTests) {
            const test = activeTests[Math.floor(rand() * activeTests.length)];
            chosen.set(test.id, test);
          }
          const chosenTests = [...chosen.values()];

          const priceTotal = chosenTests.reduce((sum, t) => sum + t.price, 0);
          const discountPercent = rand() < 0.1 ? 5 + Math.floor(rand() * 11) : 0;
          const discount = Math.round((priceTotal * discountPercent) / 100);
          const net = priceTotal - discount;
          const payRoll = rand();
          let paidAmount;
          let paymentStatus;
          let paymentMethod;
          if (payRoll < 0.88) {
            paidAmount = net;
            paymentStatus = 'PAID';
            paymentMethod = rand() < 0.15 ? 'زين كاش' : 'نقداً';
          } else if (payRoll < 0.95) {
            paidAmount = Math.round(net * (0.5 + rand() * 0.3));
            paymentStatus = 'PARTIAL';
            paymentMethod = rand() < 0.2 ? 'زين كاش' : 'نقداً';
          } else {
            paidAmount = 0;
            paymentStatus = 'UNPAID';
            paymentMethod = 'آجل';
          }
          const remainingAmount = net - paidAmount;
          const sampleId = `smp-seed-${runTag}-${String(insertedSamples + 1).padStart(7, '0')}`;
          const sampleNumber = nextSampleNumber++;
          const deliveredAt =
            status === 'DELIVERED'
              ? Math.min(now, sampleCreatedAt + (1 + Math.floor(rand() * 2)) * DAY_MS)
              : null;

          statements.sample.run(
            sampleId,
            sampleNumber,
            patientId,
            doctor ? doctor.id : null,
            doctor ? doctor.name : null,
            status,
            rand() < 0.04 ? 1 : 0,
            priceTotal,
            discount,
            discountPercent,
            paidAmount,
            remainingAmount,
            paymentStatus,
            paymentMethod,
            'single_operator',
            sampleCreatedAt,
            deliveredAt,
            sampleCreatedAt,
            sampleCreatedAt
          );

          for (const test of chosenTests) {
            let testStatus = 'PENDING';
            if (status === 'COMPLETED' || status === 'DELIVERED') testStatus = 'COMPLETED';
            else if (status === 'IN_PROGRESS') testStatus = rand() < 0.5 ? 'COMPLETED' : 'PENDING';
            else if (status === 'READY') testStatus = rand() < 0.9 ? 'COMPLETED' : 'PENDING';

            let resultValue = null;
            let isAbnormal = 0;
            let isCritical = 0;
            if (testStatus === 'COMPLETED') {
              const low = test.refRangeLow;
              const high = test.refRangeHigh;
              if (low !== null && high !== null && Number.isFinite(low) && Number.isFinite(high) && high > low) {
                const roll = rand();
                let value;
                if (roll < 0.82) {
                  value = low + rand() * (high - low);
                } else if (roll < 0.91) {
                  value = high + rand() * Math.max(high * 0.3, 0.5);
                  isCritical = value > high * 2 ? 1 : 0;
                } else {
                  value = Math.max(0, low - rand() * Math.max(low * 0.3, 0.5));
                  isCritical = value < low * 0.4 ? 1 : 0;
                }
                const span = high - low;
                const decimals = span < 1 ? 2 : span < 50 ? 1 : 0;
                resultValue = value.toFixed(decimals);
                isAbnormal = value < low || value > high ? 1 : 0;
              } else if (/negative|non[- ]?reactive|سالب|غير تفاعلي/i.test(String(test.refRangeText || ''))) {
                const positive = rand() < 0.04;
                resultValue = positive ? 'Positive' : 'Negative';
                isAbnormal = positive ? 1 : 0;
              } else if (test.unit) {
                resultValue = (0.5 + rand() * 40).toFixed(1);
              }
            }

            const enteredAt =
              testStatus === 'COMPLETED'
                ? Math.min(now, sampleCreatedAt + Math.floor(rand() * 6 * 3_600_000))
                : null;
            const refRangeText =
              test.refRangeText ||
              (test.refRangeLow !== null && test.refRangeHigh !== null
                ? `${test.refRangeLow} - ${test.refRangeHigh}`
                : null);

            statements.sampleTest.run(
              `st-seed-${runTag}-${insertedTests + 1}`,
              sampleId,
              test.id,
              resultValue,
              isAbnormal,
              testStatus,
              test.price,
              test.costEstimate,
              test.refRangeLow,
              test.refRangeHigh,
              refRangeText,
              test.unit,
              testStatus === 'COMPLETED' ? 'single_operator' : null,
              enteredAt,
              sampleCreatedAt
            );
            insertedTests++;
          }

          if (args.financial && paidAmount > 0) {
            const voucherNumber = nextVoucher++;
            statements.transaction.run(
              `tx-seed-${runTag}-${insertedTransactions + 1}`,
              voucherNumber,
              'INCOME_SAMPLE',
              'فحوصات مخبرية',
              paidAmount,
              paymentMethod,
              patientId,
              sampleId,
              doctor ? doctor.id : null,
              'single_operator',
              `إيراد فحوصات عينة #${sampleNumber} - ${fullName}`,
              `سند قبض #${voucherNumber}`,
              sampleCreatedAt
            );
            insertedTransactions++;
            if (voucherNumber > maxVoucherUsed) maxVoucherUsed = voucherNumber;
          }

          if (args.financial) {
            addSummary(localDay(sampleCreatedAt), 'revenue', paidAmount);
            addSummary(localDay(sampleCreatedAt), 'sampleCount', 1);
            if (paidAmount > 0) {
              if (isElectronicMethod(paymentMethod)) {
                addSummary(localDay(sampleCreatedAt), 'electronicTotal', paidAmount);
              } else {
                addSummary(localDay(sampleCreatedAt), 'cashTotal', paidAmount);
              }
            }
          }

          if (args.debts && remainingAmount > 0) {
            statements.debtor.run(
              `debtor-pat-${patientId}`,
              fullName,
              phone,
              patientId,
              sampleCreatedAt
            );
            statements.debtRecord.run(
              `dbr-seed-${runTag}-${++debtSequence}`,
              `debtor-pat-${patientId}`,
              sampleId,
              remainingAmount,
              paymentMethod,
              `رصيد متبقي من عينة #${sampleNumber}`,
              sampleCreatedAt
            );
            insertedDebtRecords++;
          }

          insertedSamples++;
        }
      }
      finishBatch(pStart, pEnd);
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      const hint = backup ? `\nيمكنك استعادة النسخة الاحتياطية من: ${backup.destination}` : '';
      throw new Error(`Seeding failed inside batch ${pStart + 1}-${pEnd}.${hint}\n${err.stack || err}`);
    }
  }

  // -------------------- Daily summary + counter + maintenance --------------------
  if (args.financial) {
    console.log(`📈 Updating ${summary.size.toLocaleString()} daily financial summary rows...`);
    db.exec('BEGIN IMMEDIATE');
    try {
      const updatedAt = Date.now();
      for (const [day, row] of summary.entries()) {
        statements.summary.run(
          day,
          row.revenue,
          row.expenses,
          row.cashTotal,
          row.electronicTotal,
          row.sampleCount,
          updatedAt
        );
      }
      statements.systemKV.run('counter:lastVoucherNumber', JSON.stringify(maxVoucherUsed), updatedAt);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  console.log('🧹 Running ANALYZE / integrity checks / WAL checkpoint...');
  db.exec('PRAGMA synchronous = FULL;');
  db.exec('ANALYZE;');
  db.exec('PRAGMA optimize;');
  const quick = db.prepare('PRAGMA quick_check;').all().map((r) => Object.values(r)[0]);
  const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
  let ftsIntegrity = 'ok';
  try {
    db.exec(`INSERT INTO patient_fts(patient_fts) VALUES('integrity-check');`);
  } catch (err) {
    ftsIntegrity = `WARN: ${err.message}`;
  }
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();

  const after = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM "Patient") AS patients,
         (SELECT COUNT(*) FROM "Sample") AS samples,
         (SELECT COUNT(*) FROM "SampleTest") AS sampleTests,
         (SELECT COUNT(*) FROM "FinancialTransaction") AS transactions,
         (SELECT COUNT(*) FROM "Debtor") AS debtors,
         (SELECT COUNT(*) FROM "DebtRecord") AS debtRecords,
         (SELECT COUNT(*) FROM "Expense") AS expenses;`
    )
    .get();
  const ftsHits = db
    .prepare('SELECT COUNT(*) AS c FROM patient_fts WHERE patient_fts MATCH ?;')
    .get('"حسين"');

  const elapsed = Date.now() - startedAt;
  console.log('');
  console.log('================ SEED COMPLETE ================');
  console.log(`Patients:      ${Number(before.patients).toLocaleString()} -> ${Number(after.patients).toLocaleString()}`);
  console.log(`Samples:       ${Number(before.samples).toLocaleString()} -> ${Number(after.samples).toLocaleString()}`);
  console.log(`SampleTests:   ${Number(before.sampleTests).toLocaleString()} -> ${Number(after.sampleTests).toLocaleString()}`);
  console.log(`Transactions:  ${Number(before.transactions).toLocaleString()} -> ${Number(after.transactions).toLocaleString()}`);
  console.log(`Debtors:       ${Number(after.debtors).toLocaleString()} | Debt records: ${Number(after.debtRecords).toLocaleString()}`);
  console.log(`Expenses:      ${Number(after.expenses).toLocaleString()}`);
  console.log(`FTS "حسين":   ${Number(ftsHits.c).toLocaleString()} matches`);
  console.log(`Duration:      ${formatDuration(elapsed)}`);
  console.log(`quick_check:   ${quick.join(', ')}`);
  console.log(`foreign_keys:  ${fkIssues.length === 0 ? 'ok' : `${fkIssues.length} issues`}`);
  console.log(`fts integrity: ${ftsIntegrity}`);
  if (backup) console.log(`Backup:        ${backup.destination}`);
  console.log('===============================================');

  db.close();

  if (quick.length !== 1 || String(quick[0]).toLowerCase() !== 'ok') {
    throw new Error(`Post-seed quick_check failed: ${quick.join(', ')}`);
  }
  if (fkIssues.length > 0) {
    throw new Error(`Post-seed foreign_key_check found ${fkIssues.length} issue(s).`);
  }
}

try {
  run();
} catch (err) {
  console.error('');
  console.error('❌ Seeding failed:', err.message || err);
  process.exit(1);
}
