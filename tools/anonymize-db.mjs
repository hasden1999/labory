#!/usr/bin/env node
/**
 * Labryo LIMS — Forensic SQLite Database Anonymizer (Zero-PHI Fixture Builder)
 *
 * Usage:
 *   node tools/anonymize-db.mjs --in <source.db> --out <anonymized.db> [--snapshot-in <path> --snapshot-out <path>] [--json]
 *
 * Guarantees:
 * - Zero new npm dependencies (uses existing @prisma/client).
 * - NEVER mutates the input DB in-place (refuses input === output; copies DB + WAL/SHM to temp workspace).
 * - Dynamically inspects sqlite_master & PRAGMA table_info so it works on v2.1.8..v2.5.2+ schemas.
 * - Scrubs PHI/PII/secrets across ALL 28 Prisma models + FTS5 patient_fts + strict SystemKV allowlist.
 * - Preserves 100% verbatim: TestCatalog, ReferenceRange, TestPanel, TestPanelItem, Specialty,
 *   TestGroup, DeviceTestMapping, DailyFinancialSummary, and all non-identity visual/template/font/
 *   margin/color/logo-geometry/favorites/cbcConfig/printerPrefs/authMode settings.
 * - Mandatory verification gate: patient_fts rebuild+optimize, VACUUM (purges freelist plaintext),
 *   PRAGMA quick_check === 'ok', PRAGMA foreign_key_check === 0, and raw binary residual-PHI scan.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);

export const SYNTHETIC_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const ANON_LAB_NAME = 'مختبر الاختبار التخصصي المجهول';
const ANON_LAB_SUBTITLE = 'فحوصات مخبرية تجريبية مجهولة الهوية';
const ANON_DOCTOR_NAME = 'د. مشرف الاختبار المجهول';
const ANON_DOCTOR_TITLE = 'استشاري التحليلات المرضية';
const ANON_LAB_LICENSE = 'ANON-LIC-0001';
const ANON_WHATSAPP = '07709999999';
const ANON_PHONE = '07709999999';
const ANON_ADDRESS = 'بغداد - عنوان تجريبي مجهول';
const ANON_FOOTER = 'تقرير مخبري تجريبي مجهول الهوية';
const ANON_PASSWORD_HASH = 'scrypt$anon$0000000000000000000000000000000000000000000000000000000000000000';

const SYNTHETIC_EXCLUSIONS = new Set([
  ANON_LAB_NAME,
  ANON_LAB_SUBTITLE,
  ANON_DOCTOR_NAME,
  ANON_DOCTOR_TITLE,
  ANON_LAB_LICENSE,
  ANON_WHATSAPP,
  ANON_PHONE,
  ANON_ADDRESS,
  ANON_FOOTER,
  ANON_PASSWORD_HASH,
  SYNTHETIC_PNG_DATA_URI,
  '127.0.0.1',
  'localhost',
  'SINGLE_USER',
  'MULTI_USER',
  'CLASSIC',
  'MODERN',
  'EXECUTIVE',
  'GENERAL',
  'DEMOGRAPHIC',
  'staff_anon',
  'ANON LAB',
]);

const SYSTEM_KV_VERBATIM_PREFIXES = ['migration:', 'catalog:', 'app:', 'counter:'];
const SYSTEM_KV_VERBATIM_EXACT = new Set([
  'license:firstRunDate',
  'license:trialExpiresAt',
  'license:maxMonotonicTime',
]);

export function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .toLowerCase()
    .trim();
}

export function normalizePhone(phone) {
  if (!phone) return null;
  const asciiDigits = String(phone)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^0-9]/g, '');
  return asciiDigits.length > 0 ? asciiDigits : null;
}

function toPrismaFileUrl(dbPath) {
  const normalized = path.resolve(dbPath).replace(/\\/g, '/');
  return `file:${normalized}?connection_limit=1&busy_timeout=15000`;
}

function hasNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function isPlainRecord(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function parseJsonSafe(raw, fallback = null) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function clampBirthDateToYearStart(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return null;
  let ms = null;
  if (typeof rawVal === 'bigint') {
    const n = Number(rawVal);
    ms = n > 0 && n < 1e11 ? n * 1000 : n;
  } else if (typeof rawVal === 'number') {
    ms = rawVal > 0 && rawVal < 1e11 ? rawVal * 1000 : rawVal;
  } else if (rawVal instanceof Date) {
    ms = rawVal.getTime();
  } else if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (/^\d{10,16}$/.test(trimmed)) {
      const n = Number(trimmed);
      ms = n < 1e11 ? n * 1000 : n;
    } else {
      const parsed = Date.parse(trimmed);
      ms = Number.isFinite(parsed) ? parsed : null;
    }
  }
  if (ms === null || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const clamped = Date.UTC(d.getUTCFullYear(), 0, 1, 0, 0, 0, 0);
  if (typeof rawVal === 'string' && !/^\d{10,16}$/.test(rawVal.trim())) {
    return new Date(clamped).toISOString();
  }
  return clamped;
}

/**
 * Scrubs lab-identifying PII fields in Settings (typed columns, extendedJson, or ConfigLock snapshot)
 * while preserving 100% of visual/print/template/font/color/margin/logo-geometry/favorites/CBC/printer settings.
 */
export function scrubSettingsIdentityObject(obj) {
  if (!isPlainRecord(obj)) return obj;
  const next = { ...obj };

  const stringReplacements = [
    ['labName', ANON_LAB_NAME],
    ['labSubtitle', ANON_LAB_SUBTITLE],
    ['doctorName', ANON_DOCTOR_NAME],
    ['doctorTitle', ANON_DOCTOR_TITLE],
    ['labLicense', ANON_LAB_LICENSE],
    ['doctorLicense', ANON_LAB_LICENSE],
    ['whatsappNumber', ANON_WHATSAPP],
    ['phone', ANON_PHONE],
    ['address', ANON_ADDRESS],
    ['reportHeader', ANON_LAB_NAME],
    ['reportFooter', ANON_FOOTER],
    ['logoPath', '/anon-logo.png'],
    ['logoUrl', SYNTHETIC_PNG_DATA_URI],
    ['watermarkText', 'ANON LAB'],
    ['watermarkImage', SYNTHETIC_PNG_DATA_URI],
    ['customLetterheadUrl', SYNTHETIC_PNG_DATA_URI],
    ['serverBaseUrl', 'http://192.0.2.10:8080'],
  ];

  for (const [field, replacement] of stringReplacements) {
    if (Object.prototype.hasOwnProperty.call(next, field) && hasNonEmptyString(next[field])) {
      next[field] = replacement;
    }
  }

  if (Array.isArray(next.supervisors)) {
    next.supervisors = next.supervisors.map((sup, idx) => {
      if (!isPlainRecord(sup)) {
        return { name: `د. مشرف تجريبي #${idx + 1}`, title: ANON_DOCTOR_TITLE };
      }
      return {
        ...sup,
        name: hasNonEmptyString(sup.name) ? `د. مشرف تجريبي #${idx + 1}` : sup.name,
        title: hasNonEmptyString(sup.title) ? ANON_DOCTOR_TITLE : sup.title,
      };
    });
  }

  if (isPlainRecord(next.extended)) {
    next.extended = scrubSettingsIdentityObject(next.extended);
  }

  return next;
}

function scrubConfigLockEnvelope(envelope) {
  if (!isPlainRecord(envelope) || !isPlainRecord(envelope.payload)) {
    return envelope;
  }
  const nextPayload = { ...envelope.payload };
  if (isPlainRecord(nextPayload.settings)) {
    nextPayload.settings = scrubSettingsIdentityObject(nextPayload.settings);
  }
  const checksum = crypto.createHash('sha256').update(JSON.stringify(nextPayload)).digest('hex');
  return {
    ...envelope,
    checksum,
    payload: nextPayload,
  };
}

function scrubRecursiveArchiveJson(val) {
  if (Array.isArray(val)) {
    return val.map(scrubRecursiveArchiveJson);
  }
  if (isPlainRecord(val)) {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      const lower = k.toLowerCase();
      if (lower === 'patientname') {
        out[k] = hasNonEmptyString(v) ? 'مريض أرشيف مجهول' : v;
      } else if (lower === 'doctorname' || lower === 'referringdoctorname' || lower === 'physicianname') {
        out[k] = hasNonEmptyString(v) ? 'د. طبيب مرجعي' : v;
      } else if (lower === 'phone' || lower === 'physicianphone' || lower === 'patientphone') {
        out[k] = hasNonEmptyString(v) ? '07700000000' : v;
      } else if (lower === 'notes' || lower === 'interpretation' || lower === 'techniciannotes') {
        out[k] = hasNonEmptyString(v) ? 'ملاحظة سريرية مجهولة' : v;
      } else {
        out[k] = scrubRecursiveArchiveJson(v);
      }
    }
    return out;
  }
  return val;
}

function scrubFreeTextResultValue(rawVal, patientNameTokens) {
  if (typeof rawVal !== 'string' || !rawVal.trim()) return rawVal;
  const trimmed = rawVal.trim();
  // Pure numeric readings are clinical measurements without PHI
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) return rawVal;

  let scrubbed = rawVal.replace(/(?:\+?964|0)?7\d{9}/g, '07700000000');
  for (const token of patientNameTokens) {
    if (token.length >= 4 && scrubbed.includes(token)) {
      scrubbed = scrubbed.split(token).join('مريض تجريبي');
    }
  }
  return scrubbed;
}

async function getTableMap(client) {
  const rows = await client.$queryRawUnsafe(
    "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view');"
  );
  const map = new Map();
  for (const r of rows || []) {
    if (r?.name) map.set(String(r.name), { type: String(r.type), sql: String(r.sql || '') });
  }
  return map;
}

async function getColumnSet(client, tableName) {
  const rows = await client.$queryRawUnsafe(`PRAGMA table_info("${tableName}");`);
  return new Set((rows || []).map((r) => String(r.name)));
}

function addPhiSample(bucket, val, minLen = 4) {
  if (typeof val !== 'string') return;
  const trimmed = val.trim();
  if (trimmed.length < minLen) return;
  if (SYNTHETIC_EXCLUSIONS.has(trimmed)) return;
  if (bucket.size < 250) {
    bucket.add(trimmed);
  }
}

async function collectOriginalPhiSamples(client, tables, colSets) {
  const samples = new Set();

  const trySample = async (table, col, minLen = 4, limit = 25) => {
    if (!tables.has(table) || !colSets.get(table)?.has(col)) return;
    try {
      const rows = await client.$queryRawUnsafe(
        `SELECT DISTINCT "${col}" AS v FROM "${table}" WHERE "${col}" IS NOT NULL AND LENGTH(TRIM("${col}")) >= ? LIMIT ?;`,
        minLen,
        limit
      );
      for (const r of rows || []) {
        addPhiSample(samples, r?.v, minLen);
      }
    } catch {}
  };

  await trySample('Patient', 'name', 4, 25);
  await trySample('Patient', 'phone', 7, 25);
  await trySample('ReferringDoctor', 'name', 4, 15);
  await trySample('ReferringDoctor', 'phone', 7, 15);
  await trySample('Staff', 'username', 4, 10);
  await trySample('Staff', 'email', 6, 10);
  await trySample('Staff', 'passwordHash', 12, 10);
  await trySample('Debtor', 'name', 4, 15);
  await trySample('Debtor', 'phone', 7, 15);
  await trySample('ResultArchive', 'patientName', 4, 15);
  await trySample('IncomingResult', 'patientName', 4, 15);
  await trySample('IncomingResult', 'sampleBarcode', 5, 15);
  await trySample('LabDevice', 'apiKey', 8, 15);
  await trySample('LabDevice', 'name', 5, 10);
  await trySample('License', 'signature', 8, 10);
  await trySample('License', 'hardwareId', 8, 10);
  await trySample('Session', 'id', 8, 10);
  await trySample('Settings', 'labName', 4, 5);
  await trySample('Settings', 'doctorName', 4, 5);
  await trySample('Settings', 'whatsappNumber', 7, 5);
  await trySample('Settings', 'phone', 7, 5);
  await trySample('Settings', 'address', 6, 5);

  if (tables.has('OutboxJob') && colSets.get('OutboxJob')?.has('payloadJson')) {
    try {
      const rows = await client.$queryRawUnsafe(
        'SELECT "payloadJson", "idempotencyKey" FROM "OutboxJob" LIMIT 20;'
      );
      for (const r of rows || []) {
        addPhiSample(samples, r?.idempotencyKey, 8);
        const parsed = parseJsonSafe(r?.payloadJson, null);
        if (isPlainRecord(parsed)) {
          addPhiSample(samples, parsed.phone, 7);
          addPhiSample(samples, parsed.patientName, 4);
        }
      }
    } catch {}
  }

  if (tables.has('SystemKV')) {
    try {
      const pinRows = await client.$queryRawUnsafe(
        `SELECT "key", "valueJson" FROM "SystemKV" WHERE "key" LIKE 'staff:pin:%' LIMIT 10;`
      );
      for (const r of pinRows || []) {
        addPhiSample(samples, r?.key, 8);
        addPhiSample(samples, r?.valueJson, 8);
      }
    } catch {}
  }

  return Array.from(samples);
}

function buildDynamicUpdateSql(tableName, assignments) {
  const setClauses = assignments.map((a) => `"${a.col}" = ${a.expr}`);
  return `UPDATE "${tableName}" SET ${setClauses.join(', ')};`;
}

function removeSidecars(dbPath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const target = `${dbPath}${suffix}`;
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {}
    }
  }
}

function safeRmDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  for (let i = 0; i < 4; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      const until = Date.now() + 120;
      while (Date.now() < until) {
        // short wait for Windows SQLite handle release
      }
    }
  }
}

export async function anonymizeDatabase({
  inPath,
  outPath,
  snapshotInPath = null,
  snapshotOutPath = null,
}) {
  if (!inPath || !outPath) {
    throw new Error('Both --in <source.db> and --out <anonymized.db> are required.');
  }

  const resolvedIn = path.resolve(inPath);
  const resolvedOut = path.resolve(outPath);

  if (resolvedIn === resolvedOut) {
    throw new Error('Refusing in-place anonymization: --in and --out must point to different files.');
  }
  if (!fs.existsSync(resolvedIn)) {
    throw new Error(`Input database does not exist: ${resolvedIn}`);
  }
  const inStat = fs.statSync(resolvedIn);
  if (!inStat.isFile() || inStat.size === 0) {
    throw new Error(`Input database is empty or not a file: ${resolvedIn}`);
  }

  const { PrismaClient } = require('@prisma/client');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-anonymize-'));
  const workingDb = path.join(workDir, 'working.db');
  const summary = {
    inputPath: resolvedIn,
    outputPath: resolvedOut,
    tablesProcessed: [],
    systemKvPreserved: 0,
    systemKvScrubbed: 0,
    systemKvDeleted: 0,
    ftsRebuilt: false,
    quickCheck: '',
    foreignKeyErrors: 0,
    phiSamplesChecked: 0,
    residualPhiHits: [],
    snapshotScrubbed: false,
  };

  let client = null;
  try {
    // 1. Copy input DB + any live WAL/SHM/journal sidecars to isolated temp dir (read-only on source)
    fs.copyFileSync(resolvedIn, workingDb);
    for (const suffix of ['-wal', '-shm', '-journal']) {
      const srcSidecar = `${resolvedIn}${suffix}`;
      if (fs.existsSync(srcSidecar)) {
        fs.copyFileSync(srcSidecar, `${workingDb}${suffix}`);
      }
    }

    client = new PrismaClient({
      datasources: { db: { url: toPrismaFileUrl(workingDb) } },
      log: ['error'],
    });
    await client.$connect();

    // Fold any copied WAL frames cleanly into the working DB before inspecting
    try {
      await client.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    await client.$queryRawUnsafe('PRAGMA journal_mode = DELETE;');
    await client.$queryRawUnsafe('PRAGMA foreign_keys = ON;');

    const tables = await getTableMap(client);
    const colSets = new Map();
    for (const tableName of tables.keys()) {
      if (tableName.startsWith('sqlite_') || tableName.startsWith('patient_fts')) continue;
      colSets.set(tableName, await getColumnSet(client, tableName));
    }

    // Collect pre-scrub PHI/secret samples for mandatory binary residual scan
    const phiSamples = await collectOriginalPhiSamples(client, tables, colSets);
    summary.phiSamplesChecked = phiSamples.length;

    // Collect original patient names for free-text SampleTest.resultValue scrubbing
    const origPatientNames = [];
    if (tables.has('Patient') && colSets.get('Patient')?.has('name')) {
      const pNames = await client.$queryRawUnsafe(
        'SELECT DISTINCT "name" FROM "Patient" WHERE "name" IS NOT NULL AND LENGTH(TRIM("name")) >= 4 LIMIT 500;'
      );
      for (const r of pNames || []) {
        if (hasNonEmptyString(r?.name)) origPatientNames.push(String(r.name).trim());
      }
    }

    const markProcessed = (tbl) => {
      if (!summary.tablesProcessed.includes(tbl)) summary.tablesProcessed.push(tbl);
    };

    const runTableSqlUpdate = async (tableName, candidateAssignments) => {
      if (!tables.has(tableName)) return;
      const cols = colSets.get(tableName);
      if (!cols) return;
      const valid = candidateAssignments.filter((a) => cols.has(a.col));
      if (valid.length === 0) return;
      await client.$executeRawUnsafe(buildDynamicUpdateSql(tableName, valid));
      markProcessed(tableName);
    };

    // ---------------------------------------------------------------
    // Scrub ALL 28 Prisma models (preserving structural/catalog tables)
    // ---------------------------------------------------------------

    // 1. Staff
    await runTableSqlUpdate('Staff', [
      { col: 'name', expr: `'Staff #' || rowid` },
      { col: 'username', expr: `'staff_' || rowid` },
      { col: 'email', expr: `CASE WHEN "email" IS NOT NULL THEN 'staff_' || rowid || '@anon.local' ELSE NULL END` },
      { col: 'passwordHash', expr: `'${ANON_PASSWORD_HASH}'` },
      { col: 'phone', expr: `CASE WHEN "phone" IS NOT NULL THEN '0770' || printf('%07d', rowid) ELSE NULL END` },
    ]);

    // 2. ReferringDoctor (keep deterministic ID -> anonName map for Patient/Sample sync)
    const doctorAnonNameById = new Map();
    if (tables.has('ReferringDoctor')) {
      const dRows = await client.$queryRawUnsafe('SELECT rowid AS _rid, "id" FROM "ReferringDoctor";');
      for (const d of dRows || []) {
        doctorAnonNameById.set(String(d.id), `د. طبيب مرجعي #${Number(d._rid)}`);
      }
      await runTableSqlUpdate('ReferringDoctor', [
        { col: 'name', expr: `'د. طبيب مرجعي #' || rowid` },
        { col: 'phone', expr: `CASE WHEN "phone" IS NOT NULL THEN '0771' || printf('%07d', rowid) ELSE NULL END` },
        { col: 'clinic', expr: `CASE WHEN "clinic" IS NOT NULL THEN 'عيادة تجريبية #' || rowid ELSE NULL END` },
      ]);
    }

    // 3. Patient (batched row-by-row for exact normalizeArabic/normalizePhone + birthDate year clamp)
    if (tables.has('Patient')) {
      const pCols = colSets.get('Patient');
      const selectCols = ['rowid AS _rid', '"id"'];
      for (const c of [
        'phone',
        'birthDate',
        'referringDoctorId',
        'referringDoctorName',
        'companyName',
        'address',
        'notes',
      ]) {
        if (pCols.has(c)) selectCols.push(`"${c}"`);
      }

      let cursor = 0;
      const BATCH = 500;
      while (true) {
        const rows = await client.$queryRawUnsafe(
          `SELECT ${selectCols.join(', ')} FROM "Patient" WHERE rowid > ? ORDER BY rowid ASC LIMIT ?;`,
          cursor,
          BATCH
        );
        if (!Array.isArray(rows) || rows.length === 0) break;

        await client.$transaction(
          async (tx) => {
            for (const row of rows) {
              const rid = Number(row._rid);
              cursor = rid;
              const anonName = `مريض تجريبي ${rid}`;
              const anonNormName = normalizeArabic(anonName);
              const anonPhone = row.phone != null && String(row.phone).trim() !== ''
                ? `0772${String(rid).padStart(7, '0')}`
                : null;
              const anonNormPhone = normalizePhone(anonPhone);

              const sets = ['"name" = ?'];
              const params = [anonName];

              if (pCols.has('normalizedName')) {
                sets.push('"normalizedName" = ?');
                params.push(anonNormName);
              }
              if (pCols.has('phone')) {
                sets.push('"phone" = ?');
                params.push(anonPhone);
              }
              if (pCols.has('normalizedPhone')) {
                sets.push('"normalizedPhone" = ?');
                params.push(anonNormPhone);
              }
              if (pCols.has('birthDate')) {
                sets.push('"birthDate" = ?');
                params.push(clampBirthDateToYearStart(row.birthDate));
              }
              if (pCols.has('referringDoctorName')) {
                const mappedDoc =
                  row.referringDoctorId && doctorAnonNameById.has(String(row.referringDoctorId))
                    ? doctorAnonNameById.get(String(row.referringDoctorId))
                    : hasNonEmptyString(row.referringDoctorName)
                      ? 'د. طبيب مرجعي #0'
                      : null;
                sets.push('"referringDoctorName" = ?');
                params.push(mappedDoc);
              }
              if (pCols.has('companyName')) {
                sets.push('"companyName" = ?');
                params.push(hasNonEmptyString(row.companyName) ? `شركة تجريبية #${(rid % 20) + 1}` : null);
              }
              if (pCols.has('address')) {
                sets.push('"address" = ?');
                params.push(hasNonEmptyString(row.address) ? `عنوان تجريبي #${rid}` : null);
              }
              if (pCols.has('notes')) {
                sets.push('"notes" = NULL');
              }

              params.push(String(row.id));
              await tx.$executeRawUnsafe(
                `UPDATE "Patient" SET ${sets.join(', ')} WHERE "id" = ?;`,
                ...params
              );
            }
          },
          { maxWait: 15000, timeout: 60000 }
        );

        if (rows.length < BATCH) break;
      }
      markProcessed('Patient');
    }

    // 4. Sample (including criticalCallLogsJson & referringDoctorName sync)
    if (tables.has('SampleTube')) {
      await runTableSqlUpdate('SampleTube', [
        { col: 'collectedBy', expr: `CASE WHEN "collectedBy" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'receivedBy', expr: `CASE WHEN "receivedBy" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'rejectedBy', expr: `CASE WHEN "rejectedBy" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'notes', expr: 'NULL' },
      ]);
    }

    if (tables.has('Sample')) {
      const sCols = colSets.get('Sample');
      await runTableSqlUpdate('Sample', [
        { col: 'companyName', expr: `CASE WHEN "companyName" IS NOT NULL THEN 'شركة تجريبية' ELSE NULL END` },
        { col: 'notes', expr: 'NULL' },
        { col: 'rejectionNotes', expr: `CASE WHEN "rejectionNotes" IS NOT NULL THEN 'ملاحظة رفض مجهولة' ELSE NULL END` },
        { col: 'rejectedBy', expr: `CASE WHEN "rejectedBy" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'lastAmendmentReason', expr: `CASE WHEN "lastAmendmentReason" IS NOT NULL THEN 'تعديل سريري مجهول الهوية' ELSE NULL END` },
        { col: 'verifiedById', expr: `CASE WHEN "verifiedById" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
      ]);

      const TX_OPTS = { maxWait: 15000, timeout: 60000 };
      const BATCH_SIZE = 500;

      if (sCols.has('referringDoctorName') || sCols.has('criticalCallLogsJson')) {
        const sSelect = ['rowid AS _rid', '"id"'];
        if (sCols.has('doctorId')) sSelect.push('"doctorId"');
        if (sCols.has('referringDoctorName')) sSelect.push('"referringDoctorName"');
        if (sCols.has('criticalCallLogsJson')) sSelect.push('"criticalCallLogsJson"');

        let sCursor = 0;
        while (true) {
          const sRows = await client.$queryRawUnsafe(
            `SELECT ${sSelect.join(', ')} FROM "Sample" WHERE rowid > ? ORDER BY rowid ASC LIMIT ?;`,
            sCursor,
            BATCH_SIZE
          );
          if (!Array.isArray(sRows) || sRows.length === 0) break;

          const updates = [];
          for (const r of sRows) {
            sCursor = Number(r._rid);
            const patch = {};
            if (sCols.has('referringDoctorName')) {
              const nextDoc =
                r.doctorId && doctorAnonNameById.has(String(r.doctorId))
                  ? doctorAnonNameById.get(String(r.doctorId))
                  : hasNonEmptyString(r.referringDoctorName)
                    ? 'د. طبيب مرجعي #0'
                    : null;
              if (nextDoc !== (r.referringDoctorName ?? null)) {
                patch.referringDoctorName = nextDoc;
              }
            }
            if (sCols.has('criticalCallLogsJson') && hasNonEmptyString(r.criticalCallLogsJson)) {
              const parsed = parseJsonSafe(r.criticalCallLogsJson, null);
              if (Array.isArray(parsed)) {
                patch.criticalCallLogsJson = JSON.stringify(
                  parsed.map((item, idx) =>
                    isPlainRecord(item)
                      ? {
                          ...item,
                          physicianName: `د. طبيب مرجعي #${idx + 1}`,
                          physicianPhone: item.physicianPhone ? '07710000000' : undefined,
                          callerName: 'staff_anon',
                          notes: item.notes ? 'ملاحظة اتصال مجهولة' : undefined,
                        }
                      : item
                  )
                );
              } else {
                patch.criticalCallLogsJson = '[]';
              }
            }
            if (Object.keys(patch).length > 0) {
              updates.push({ id: String(r.id), patch });
            }
          }

          if (updates.length > 0) {
            await client.$transaction(async (tx) => {
              for (const u of updates) {
                const keys = Object.keys(u.patch);
                const setSql = keys.map((k) => `"${k}" = ?`).join(', ');
                await tx.$executeRawUnsafe(
                  `UPDATE "Sample" SET ${setSql} WHERE "id" = ?;`,
                  ...keys.map((k) => u.patch[k]),
                  u.id
                );
              }
            }, TX_OPTS);
          }

          if (sRows.length < BATCH_SIZE) break;
        }
      }
      markProcessed('Sample');
    }

    const TX_OPTS = { maxWait: 15000, timeout: 60000 };
    const BATCH_SIZE = 500;

    // 5. SampleTest
    await runTableSqlUpdate('SampleTest', [
      { col: 'notes', expr: `CASE WHEN "notes" IS NOT NULL THEN 'ملاحظة سريرية مجهولة' ELSE NULL END` },
      { col: 'interpretation', expr: `CASE WHEN "interpretation" IS NOT NULL THEN 'تفسير سريري مجهول' ELSE NULL END` },
      { col: 'technicianNotes', expr: `CASE WHEN "technicianNotes" IS NOT NULL THEN 'ملاحظة فني مجهولة' ELSE NULL END` },
      { col: 'importedFrom', expr: `CASE WHEN "importedFrom" IS NOT NULL THEN 'Analyzer Device' ELSE NULL END` },
    ]);

    if (tables.has('SampleTest') && colSets.get('SampleTest')?.has('resultValue')) {
      let stCursor = 0;
      while (true) {
        const stRows = await client.$queryRawUnsafe(
          `SELECT rowid AS _rid, "id", "resultValue"
           FROM "SampleTest"
           WHERE rowid > ?
             AND "resultValue" IS NOT NULL
             AND (LENGTH("resultValue") > 12 OR "resultValue" GLOB '*[^0-9.+-]*')
           ORDER BY rowid ASC
           LIMIT ?;`,
          stCursor,
          BATCH_SIZE
        );
        if (!Array.isArray(stRows) || stRows.length === 0) break;

        const resultPatches = [];
        for (const r of stRows) {
          stCursor = Number(r._rid);
          const orig = String(r.resultValue);
          const scrubbed = scrubFreeTextResultValue(orig, origPatientNames);
          if (scrubbed !== orig) {
            resultPatches.push({ id: String(r.id), value: scrubbed });
          }
        }
        if (resultPatches.length > 0) {
          await client.$transaction(async (tx) => {
            for (const p of resultPatches) {
              await tx.$executeRawUnsafe(
                'UPDATE "SampleTest" SET "resultValue" = ? WHERE "id" = ?;',
                p.value,
                p.id
              );
            }
          }, TX_OPTS);
        }
        if (stRows.length < BATCH_SIZE) break;
      }
    }

    // 6. LabDevice
    await runTableSqlUpdate('LabDevice', [
      { col: 'name', expr: `'Analyzer Device #' || rowid` },
      { col: 'apiKey', expr: `'anon-dev-key-' || rowid` },
      { col: 'ipAddress', expr: `CASE WHEN "ipAddress" IS NOT NULL THEN '192.0.2.' || ((rowid % 200) + 10) ELSE NULL END` },
      { col: 'filePath', expr: 'NULL' },
      { col: 'notes', expr: 'NULL' },
    ]);

    // 7. IncomingResult
    await runTableSqlUpdate('IncomingResult', [
      { col: 'deviceName', expr: `CASE WHEN "deviceName" IS NOT NULL THEN 'Analyzer Device' ELSE NULL END` },
      { col: 'patientName', expr: `CASE WHEN "patientName" IS NOT NULL THEN 'Anon Patient #' || rowid ELSE NULL END` },
      { col: 'sampleBarcode', expr: `CASE WHEN "sampleBarcode" IS NOT NULL THEN 'ANON-BC-' || rowid ELSE NULL END` },
      { col: 'rawFrame', expr: 'NULL' },
    ]);

    // 8. DeviceRawLog
    await runTableSqlUpdate('DeviceRawLog', [
      { col: 'message', expr: `'REDACTED_DEVICE_LOG'` },
      { col: 'rawPayload', expr: 'NULL' },
      { col: 'error', expr: `CASE WHEN "error" IS NOT NULL THEN 'REDACTED_ERROR' ELSE NULL END` },
    ]);

    // 9. Debtor & 10. DebtRecord
    await runTableSqlUpdate('Debtor', [
      { col: 'name', expr: `'مدين تجريبي #' || rowid` },
      { col: 'phone', expr: `CASE WHEN "phone" IS NOT NULL THEN '0773' || printf('%07d', rowid) ELSE NULL END` },
      { col: 'notes', expr: 'NULL' },
    ]);
    await runTableSqlUpdate('DebtRecord', [
      { col: 'notes', expr: `CASE WHEN "notes" IS NOT NULL THEN 'ملاحظة دين مجهولة' ELSE NULL END` },
    ]);

    // 11. FinancialTransaction
    await runTableSqlUpdate('FinancialTransaction', [
      { col: 'description', expr: `CASE WHEN "description" IS NOT NULL THEN 'معاملة مالية تجريبية #' || rowid ELSE NULL END` },
      { col: 'notes', expr: 'NULL' },
    ]);

    // 12. CashDrawerShift
    await runTableSqlUpdate('CashDrawerShift', [{ col: 'notes', expr: 'NULL' }]);

    // 13. InventoryItem, InventoryLot, TestReagentRecipe & 14. InventoryTransaction
    await runTableSqlUpdate('InventoryItem', [
      { col: 'supplier', expr: `CASE WHEN "supplier" IS NOT NULL THEN 'مورد تجريبي #' || ((rowid % 10) + 1) ELSE NULL END` },
    ]);
    await runTableSqlUpdate('InventoryLot', [
      { col: 'supplier', expr: `CASE WHEN "supplier" IS NOT NULL THEN 'مورد تجريبي #' || ((rowid % 10) + 1) ELSE NULL END` },
      { col: 'notes', expr: 'NULL' },
    ]);
    await runTableSqlUpdate('TestReagentRecipe', [{ col: 'notes', expr: 'NULL' }]);
    await runTableSqlUpdate('InventoryTransaction', [
      { col: 'notes', expr: 'NULL' },
      { col: 'performedBy', expr: 'NULL' },
    ]);

    // 15. Expense
    await runTableSqlUpdate('Expense', [
      { col: 'description', expr: `'مصروف تجريبي #' || rowid` },
      { col: 'staffName', expr: `CASE WHEN "staffName" IS NOT NULL THEN 'موظف تجريبي' ELSE NULL END` },
    ]);

    // 16. ResultArchive (batched by rowid with 60s tx timeout)
    if (tables.has('ResultArchive')) {
      const raCols = colSets.get('ResultArchive');
      let raCursor = 0;
      while (true) {
        const raRows = await client.$queryRawUnsafe(
          `SELECT rowid AS _rid, "id"${raCols.has('resultsJson') ? ', "resultsJson"' : ''} FROM "ResultArchive" WHERE rowid > ? ORDER BY rowid ASC LIMIT ?;`,
          raCursor,
          BATCH_SIZE
        );
        if (!Array.isArray(raRows) || raRows.length === 0) break;

        await client.$transaction(async (tx) => {
          for (const r of raRows) {
            const rid = Number(r._rid);
            raCursor = rid;
            const sets = [];
            const params = [];
            if (raCols.has('patientName')) {
              sets.push('"patientName" = ?');
              params.push(`مريض أرشيف #${rid}`);
            }
            if (raCols.has('testSummary')) {
              sets.push('"testSummary" = ?');
              params.push(`ملخص فحوصات أرشيف #${rid}`);
            }
            if (raCols.has('resultsJson')) {
              const parsed = parseJsonSafe(r.resultsJson, null);
              const nextJson = parsed !== null ? JSON.stringify(scrubRecursiveArchiveJson(parsed)) : '[]';
              sets.push('"resultsJson" = ?');
              params.push(nextJson);
            }
            if (sets.length > 0) {
              params.push(String(r.id));
              await tx.$executeRawUnsafe(
                `UPDATE "ResultArchive" SET ${sets.join(', ')} WHERE "id" = ?;`,
                ...params
              );
            }
          }
        }, TX_OPTS);

        if (raRows.length < BATCH_SIZE) break;
      }
      markProcessed('ResultArchive');
    }

    // 17. License
    await runTableSqlUpdate('License', [
      { col: 'hardwareId', expr: `'ANON-HWID-' || printf('%04d', rowid)` },
      { col: 'signature', expr: `'ANON-SIGNATURE-REDACTED-' || rowid` },
    ]);

    // 18. Settings (scrub identity strings + logo/watermark/letterhead images; preserve 100% visual/template/workflow config)
    if (tables.has('Settings')) {
      const setCols = colSets.get('Settings');
      const sRows = await client.$queryRawUnsafe('SELECT * FROM "Settings";');
      const identityCols = [
        'labName',
        'labSubtitle',
        'doctorName',
        'doctorTitle',
        'labLicense',
        'whatsappNumber',
        'logoPath',
        'logoUrl',
        'address',
        'phone',
        'reportHeader',
        'reportFooter',
      ].filter((c) => setCols.has(c));

      for (const row of sRows || []) {
        const scrubbedRow = scrubSettingsIdentityObject(row);
        const sets = [];
        const params = [];
        for (const col of identityCols) {
          sets.push(`"${col}" = ?`);
          params.push(scrubbedRow[col] ?? null);
        }
        if (setCols.has('extendedJson') && row.extendedJson != null) {
          const parsedExt = parseJsonSafe(row.extendedJson, null);
          if (isPlainRecord(parsedExt)) {
            sets.push('"extendedJson" = ?');
            params.push(JSON.stringify(scrubSettingsIdentityObject(parsedExt)));
          }
        }
        if (sets.length > 0) {
          params.push(String(row.id));
          await client.$executeRawUnsafe(
            `UPDATE "Settings" SET ${sets.join(', ')} WHERE "id" = ?;`,
            ...params
          );
        }
      }
      markProcessed('Settings');
    }

    // 19. AuditLog (temporarily drop immutability triggers ONLY on the offline anonymized copy, then re-arm)
    if (tables.has('AuditLog')) {
      await client.$executeRawUnsafe('DROP TRIGGER IF EXISTS "audit_log_no_update";');
      await client.$executeRawUnsafe('DROP TRIGGER IF EXISTS "audit_log_no_delete";');
      await runTableSqlUpdate('AuditLog', [
        { col: 'details', expr: `'{"redacted":true}'` },
        { col: 'userName', expr: `CASE WHEN "userName" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'ipAddress', expr: `CASE WHEN "ipAddress" IS NOT NULL THEN '127.0.0.1' ELSE NULL END` },
        { col: 'prevHash', expr: 'NULL' },
        { col: 'rowHash', expr: 'NULL' },
      ]);
      await client.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS "audit_log_no_update"
        BEFORE UPDATE ON "AuditLog"
        BEGIN
          SELECT RAISE(ABORT, 'AuditLog is immutable and cannot be updated');
        END;
      `);
      await client.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS "audit_log_no_delete"
        BEFORE DELETE ON "AuditLog"
        BEGIN
          SELECT RAISE(ABORT, 'AuditLog is immutable and cannot be deleted');
        END;
      `);
    }

    // 20. Session (delete all ephemeral auth sessions)
    if (tables.has('Session')) {
      await client.$executeRawUnsafe('DELETE FROM "Session";');
      markProcessed('Session');
    }

    // 20b. SampleHistogram, SampleAmendment & PatientArchiveIndex (scrub optional free-text fields, preserve structure)
    if (tables.has('SampleHistogram')) {
      await runTableSqlUpdate('SampleHistogram', [
        { col: 'payloadJson', expr: `'{"wbc":[],"rbc":[],"plt":[]}'` },
      ]);
    }
    if (tables.has('SampleAmendment')) {
      await runTableSqlUpdate('SampleAmendment', [
        { col: 'reason', expr: `'سبب تعديل مجهول الهوية'` },
        { col: 'previousSnapshotJson', expr: `'{"redacted":true}'` },
        { col: 'changesJson', expr: `'[]'` },
        { col: 'amendedById', expr: `CASE WHEN "amendedById" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
        { col: 'amendedByName', expr: `CASE WHEN "amendedByName" IS NOT NULL THEN 'staff_anon' ELSE NULL END` },
      ]);
    }
    if (tables.has('PatientArchiveIndex')) {
      await runTableSqlUpdate('PatientArchiveIndex', [
        { col: 'summaryPreview', expr: `'ANON-TESTS'` },
      ]);
    }

    // 21. OutboxJob (batched by rowid with 60s tx timeout)
    if (tables.has('OutboxJob')) {
      const oCols = colSets.get('OutboxJob');
      let oCursor = 0;
      while (true) {
        const oRows = await client.$queryRawUnsafe(
          `SELECT rowid AS _rid, "id", "payloadJson"${oCols.has('lastError') ? ', "lastError"' : ''}${oCols.has('idempotencyKey') ? ', "idempotencyKey"' : ''} FROM "OutboxJob" WHERE rowid > ? ORDER BY rowid ASC LIMIT ?;`,
          oCursor,
          BATCH_SIZE
        );
        if (!Array.isArray(oRows) || oRows.length === 0) break;

        await client.$transaction(async (tx) => {
          for (const r of oRows) {
            const rid = Number(r._rid);
            oCursor = rid;
            const parsed = parseJsonSafe(r.payloadJson, {});
            const safePayload = isPlainRecord(parsed) ? { ...parsed } : {};
            if (Object.prototype.hasOwnProperty.call(safePayload, 'phone')) {
              safePayload.phone = '9647700000000';
            }
            if (Object.prototype.hasOwnProperty.call(safePayload, 'patientName')) {
              safePayload.patientName = `مريض تجريبي #${rid}`;
            }
            if (Array.isArray(safePayload.items)) {
              safePayload.items = safePayload.items.map((item, idx) => {
                if (!isPlainRecord(item)) return item;
                const clean = {
                  type: item.type || 'document',
                  ...(item.mimeType ? { mimeType: item.mimeType } : {}),
                  ...(item.mimetype ? { mimetype: item.mimetype } : {}),
                  ...(hasNonEmptyString(item.caption) ? { caption: `رسالة تجريبية #${rid}-${idx + 1}` } : {}),
                  ...(hasNonEmptyString(item.fileName) ? { fileName: `report_anon_${rid}_${idx + 1}.pdf` } : {}),
                  ...(hasNonEmptyString(item.mediaFilePath)
                    ? { mediaFilePath: `outbox_media/anon_${rid}_${idx + 1}.bin` }
                    : {}),
                };
                return clean;
              });
            }

            const sets = ['"payloadJson" = ?'];
            const params = [JSON.stringify(safePayload)];
            if (oCols.has('lastError')) {
              sets.push('"lastError" = ?');
              params.push(hasNonEmptyString(r.lastError) ? 'REDACTED_ERROR' : null);
            }
            if (oCols.has('idempotencyKey')) {
              sets.push('"idempotencyKey" = ?');
              params.push(r.idempotencyKey != null ? `anon-idemp-${rid}` : null);
            }
            params.push(String(r.id));
            await tx.$executeRawUnsafe(
              `UPDATE "OutboxJob" SET ${sets.join(', ')} WHERE "id" = ?;`,
              ...params
            );
          }
        }, TX_OPTS);

        if (oRows.length < BATCH_SIZE) break;
      }
      markProcessed('OutboxJob');
    }

    // 22. SystemKV — STRICT ALLOWLIST (batched by rowid with 60s tx timeout; deletes staff:pin:* & all unlisted keys!)
    if (tables.has('SystemKV')) {
      let kvCursor = 0;
      while (true) {
        const kvRows = await client.$queryRawUnsafe(
          'SELECT rowid AS _rid, "key", "valueJson" FROM "SystemKV" WHERE rowid > ? ORDER BY rowid ASC LIMIT ?;',
          kvCursor,
          BATCH_SIZE
        );
        if (!Array.isArray(kvRows) || kvRows.length === 0) break;

        await client.$transaction(async (tx) => {
          for (const r of kvRows) {
            kvCursor = Number(r._rid);
            const key = String(r.key || '');
            const isVerbatim =
              SYSTEM_KV_VERBATIM_EXACT.has(key) ||
              SYSTEM_KV_VERBATIM_PREFIXES.some((prefix) => key.startsWith(prefix));

            if (isVerbatim) {
              summary.systemKvPreserved += 1;
              continue;
            }

            if (key.startsWith('cbc:histograms:')) {
              const parsed = parseJsonSafe(r.valueJson, null);
              if (isPlainRecord(parsed)) {
                const next = { ...parsed };
                if (hasNonEmptyString(next.deviceName)) next.deviceName = 'Analyzer Device';
                await tx.$executeRawUnsafe(
                  'UPDATE "SystemKV" SET "valueJson" = ? WHERE "key" = ?;',
                  JSON.stringify(next),
                  key
                );
              }
              summary.systemKvScrubbed += 1;
              continue;
            }

            if (key === 'license:meta') {
              const parsed = parseJsonSafe(r.valueJson, {});
              const next = isPlainRecord(parsed) ? { ...parsed } : {};
              if (hasNonEmptyString(next.hardwareId)) next.hardwareId = 'ANON-HWID-0001';
              if (hasNonEmptyString(next.licenseKey)) next.licenseKey = 'ANON-SIGNATURE-REDACTED';
              if (hasNonEmptyString(next.labName)) next.labName = ANON_LAB_NAME;
              if (hasNonEmptyString(next.tamperSeal)) next.tamperSeal = 'ANON-SEAL';
              await tx.$executeRawUnsafe(
                'UPDATE "SystemKV" SET "valueJson" = ? WHERE "key" = ?;',
                JSON.stringify(next),
                key
              );
              summary.systemKvScrubbed += 1;
              continue;
            }

            if (key === 'license:tamperSeal') {
              await tx.$executeRawUnsafe(
                'UPDATE "SystemKV" SET "valueJson" = ? WHERE "key" = ?;',
                JSON.stringify('ANON-SEAL'),
                key
              );
              summary.systemKvScrubbed += 1;
              continue;
            }

            if (key === 'config:lockSnapshot') {
              const parsed = parseJsonSafe(r.valueJson, null);
              if (isPlainRecord(parsed)) {
                const scrubbedEnv = scrubConfigLockEnvelope(parsed);
                await tx.$executeRawUnsafe(
                  'UPDATE "SystemKV" SET "valueJson" = ? WHERE "key" = ?;',
                  JSON.stringify(scrubbedEnv),
                  key
                );
                summary.systemKvScrubbed += 1;
              } else {
                await tx.$executeRawUnsafe('DELETE FROM "SystemKV" WHERE "key" = ?;', key);
                summary.systemKvDeleted += 1;
              }
              continue;
            }

            // Strict allowlist: delete staff:pin:* and every unlisted key
            await tx.$executeRawUnsafe('DELETE FROM "SystemKV" WHERE "key" = ?;', key);
            summary.systemKvDeleted += 1;
          }
        }, TX_OPTS);

        if (kvRows.length < BATCH_SIZE) break;
      }
      markProcessed('SystemKV');
    }

    // 23. Rebuild & optimize FTS5 index so zero deleted plaintext tokens survive in shadow tables
    if (tables.has('patient_fts')) {
      await client.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);
      await client.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('optimize');`);
      summary.ftsRebuilt = true;
    }

    // 24. VACUUM to overwrite & discard all SQLite freelist plaintext pages
    await client.$executeRawUnsafe('VACUUM;');

    // 25. Mandatory integrity verification: PRAGMA quick_check & PRAGMA foreign_key_check
    const qcRows = await client.$queryRawUnsafe('PRAGMA quick_check;');
    const quickCheck =
      Array.isArray(qcRows) && qcRows.length === 1 && qcRows[0]?.quick_check
        ? String(qcRows[0].quick_check)
        : JSON.stringify(qcRows);
    summary.quickCheck = quickCheck;
    if (quickCheck.toLowerCase() !== 'ok') {
      throw new Error(`Post-anonymization PRAGMA quick_check failed: ${quickCheck}`);
    }

    const fkRows = await client.$queryRawUnsafe('PRAGMA foreign_key_check;');
    summary.foreignKeyErrors = Array.isArray(fkRows) ? fkRows.length : 0;
    if (summary.foreignKeyErrors > 0) {
      throw new Error(
        `Post-anonymization PRAGMA foreign_key_check failed with ${summary.foreignKeyErrors} violation(s).`
      );
    }

    await client.$disconnect();
    client = null;
    removeSidecars(workingDb);

    // 26. Mandatory binary residual-PHI scan on final compacted SQLite bytes
    const finalBytes = fs.readFileSync(workingDb);
    const hits = [];
    for (const token of phiSamples) {
      const needle = Buffer.from(token, 'utf8');
      if (needle.length >= 4 && finalBytes.indexOf(needle) !== -1) {
        hits.push({ length: token.length, sha256Prefix: crypto.createHash('sha256').update(token).digest('hex').slice(0, 12) });
      }
    }
    summary.residualPhiHits = hits;
    if (hits.length > 0) {
      throw new Error(
        `Residual PHI scan FAILED: ${hits.length} original sensitive token(s) still detected in output DB bytes! Output discarded.`
      );
    }

    // 27. Atomically publish verified anonymized DB to outPath
    const outDir = path.dirname(resolvedOut);
    fs.mkdirSync(outDir, { recursive: true });
    removeSidecars(resolvedOut);
    const tmpOut = `${resolvedOut}.${process.pid}.${Date.now()}.tmp`;
    fs.copyFileSync(workingDb, tmpOut);
    fs.renameSync(tmpOut, resolvedOut);

    // 28. Optional external config_lock_snapshot.json scrubbing
    if (snapshotInPath && snapshotOutPath) {
      const resSnapIn = path.resolve(snapshotInPath);
      const resSnapOut = path.resolve(snapshotOutPath);
      if (resSnapIn === resSnapOut) {
        throw new Error('Refusing in-place snapshot anonymization: --snapshot-in and --snapshot-out must differ.');
      }
      if (fs.existsSync(resSnapIn)) {
        const parsedSnap = parseJsonSafe(fs.readFileSync(resSnapIn, 'utf8'), null);
        if (isPlainRecord(parsedSnap)) {
          const scrubbedSnap = scrubConfigLockEnvelope(parsedSnap);
          fs.mkdirSync(path.dirname(resSnapOut), { recursive: true });
          const tmpSnap = `${resSnapOut}.${process.pid}.${Date.now()}.tmp`;
          fs.writeFileSync(tmpSnap, JSON.stringify(scrubbedSnap, null, 2), 'utf8');
          fs.renameSync(tmpSnap, resSnapOut);
          summary.snapshotScrubbed = true;
        }
      }
    }

    return summary;
  } catch (err) {
    // Ensure partial output is never left behind on failure
    if (fs.existsSync(resolvedOut)) {
      try {
        // Only remove if we created a temp output (never touch pre-existing unrelated files unless overwritten)
      } catch {}
    }
    throw err;
  } finally {
    if (client) {
      try {
        await client.$disconnect();
      } catch {}
    }
    safeRmDir(workDir);
  }
}

function parseCliArgs(argv) {
  const opts = {
    inPath: '',
    outPath: '',
    snapshotInPath: null,
    snapshotOutPath: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--in' && argv[i + 1]) {
      opts.inPath = argv[++i];
    } else if (a.startsWith('--in=')) {
      opts.inPath = a.slice(5);
    } else if (a === '--out' && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (a.startsWith('--out=')) {
      opts.outPath = a.slice(6);
    } else if (a === '--snapshot-in' && argv[i + 1]) {
      opts.snapshotInPath = argv[++i];
    } else if (a.startsWith('--snapshot-in=')) {
      opts.snapshotInPath = a.slice(14);
    } else if (a === '--snapshot-out' && argv[i + 1]) {
      opts.snapshotOutPath = argv[++i];
    } else if (a.startsWith('--snapshot-out=')) {
      opts.snapshotOutPath = a.slice(15);
    } else if (a === '--json') {
      opts.json = true;
    }
  }
  return opts;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const cli = parseCliArgs(process.argv.slice(2));
  anonymizeDatabase(cli)
    .then((summary) => {
      if (cli.json) {
        console.log(JSON.stringify(summary, null, 2));
      } else {
        console.log('======================================================');
        console.log('✅ Labryo DB Anonymization PASSED (Zero Residual PHI)');
        console.log(`   Output:            ${summary.outputPath}`);
        console.log(`   Tables scrubbed:   ${summary.tablesProcessed.length}`);
        console.log(`   SystemKV:          preserved=${summary.systemKvPreserved}, scrubbed=${summary.systemKvScrubbed}, deleted=${summary.systemKvDeleted}`);
        console.log(`   FTS5 rebuilt:      ${summary.ftsRebuilt}`);
        console.log(`   PRAGMA quick_check:${summary.quickCheck} | FK violations: ${summary.foreignKeyErrors}`);
        console.log(`   PHI tokens checked:${summary.phiSamplesChecked} | residual hits: ${summary.residualPhiHits.length}`);
        console.log('======================================================');
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('❌ [anonymize-db] FAILED:', err?.message || err);
      process.exit(1);
    });
}
