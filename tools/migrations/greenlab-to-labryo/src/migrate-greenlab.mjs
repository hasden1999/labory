/**
 * Portable Green Lab System (.accdb) -> Labryo LIMS (SQLite lab.db) Migration Engine
 *
 * Zero external runtime dependencies when bundled with esbuild into migrate-greenlab.cjs.
 * Runs via installed Labryo Electron binary (ELECTRON_RUN_AS_NODE=1) using Labryo's bundled @prisma/client.
 *
 * Safety guarantees:
 * - Read-only access to source .accdb
 * - Preserves License, Staff, Session, Settings branding/letterhead/templates, and all non-migrated Labryo records
 * - Idempotent (re-running cleanly replaces prior `gl-*` migrated rows without duplicates)
 * - Atomic SQLite transaction + PRAGMA quick_check + FTS5 patient_fts rebuild + ConfigLock refresh
 */

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import MDBReader from 'mdb-reader';

// ---------- CLI Parsing ----------
function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1];
      if (val && !val.startsWith('--')) {
        args[key] = val;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

// ---------- Normalization Helpers (Exact match with Labryo dbMigration.ts) ----------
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
  const asciiDigits = String(phone)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^0-9]/g, '');
  return asciiDigits.length > 0 ? asciiDigits : null;
}

function cleanStr(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function cleanSingleLine(val) {
  return cleanStr(val).replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function toNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function isAbsentWord(val) {
  const s = cleanSingleLine(val).toLowerCase();
  return !s || s === 'absent' || s === 'nil' || s === 'none' || s === 'not detected' || s === 'not seen' || s === 'no sample' || s === '-';
}

function normKey(s) {
  return cleanSingleLine(s).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
}

function stripParenthetical(s) {
  return cleanSingleLine(s).replace(/\([^)]*\)/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  const s = String(v).replace(/\u0000/g, '').replace(/'/g, "''");
  return `'${s}'`;
}

async function batchInsert(tx, table, columns, rows, chunkSize = 150, mode = 'INSERT OR REPLACE') {
  if (!rows.length) return;
  const colList = columns.map((c) => `"${c}"`).join(', ');
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const valuesSql = slice
      .map((row) => '(' + columns.map((c) => sqlVal(row[c])).join(', ') + ')')
      .join(',\n');
    await tx.$executeRawUnsafe(`${mode} INTO "${table}" (${colList}) VALUES\n${valuesSql};`);
  }
}

// ---------- Green Lab Category -> Labryo Canonical English Section ----------
function mapCategoryToLabryoSection(mainCat, subCat, testName) {
  const sub = cleanSingleLine(subCat).toLowerCase();
  const main = cleanSingleLine(mainCat).toLowerCase();
  const nm = cleanSingleLine(testName).toLowerCase();

  if (sub.includes('liver') || nm.includes('bilirubin') || nm.includes('sgpt') || nm.includes('sgot') || nm.includes('alk.phosphatase')) {
    return 'Liver Function';
  }
  if (sub.includes('kidney') || sub.includes('renal') || sub.includes('electrolyte')) {
    return 'Renal Function & Electrolytes';
  }
  if (sub.includes('lipid') || nm.includes('cholesterol') || nm.includes('triglyceride')) {
    return 'Lipid Profile';
  }
  if (sub.includes('diabetes') || nm.includes('glucose') || nm.includes('hba1c') || nm.includes('homa') || nm.includes('insulin')) {
    return 'Clinical Chemistry & Diabetes';
  }
  if (sub.includes('vitamin')) return 'Vitamins & Minerals';
  if (sub.includes('tumor') || nm.includes('psa') || nm.includes('cea') || nm.includes('ca 125') || nm.includes('ca 19')) {
    return 'Tumor Markers';
  }
  if (sub.includes('thyroid') || sub.includes('fertility') || sub.includes('hormone') || main.includes('hormone')) {
    return 'Thyroid & Hormones';
  }
  if (sub.includes('pregnancy') || nm.includes('pregnancy') || nm.includes('beta-hcg')) {
    return 'Pregnancy & Fertility';
  }
  if (sub.includes('coag') || nm.includes('prothrombin') || nm.includes('ptt') || nm.includes('d-dimer')) {
    return 'Hematology & Coagulation';
  }
  if (main.includes('haematology') || main.includes('hematology')) return 'Hematology & Coagulation';
  if (main.includes('immunology') || sub.includes('serology') || sub.includes('autoimmun')) return 'Immunology & Serology';
  if (nm.includes('culture') || nm.includes('swab')) return 'Microbiology & Culture';
  if (main.includes('microbiology')) return 'General Microscopy';
  if (main.includes('biochemistry')) return 'Clinical Chemistry & Diabetes';
  return 'Clinical Chemistry & Diabetes';
}

// ---------- Clinical Synonym Lookup (Green Lab -> Labryo Target Codes) ----------
// Keys are normalized Green Lab test names (or stripped base names); values are candidate Labryo codes in priority order.
const CLINICAL_SYNONYM_CODES = {
  'cbc': ['CBC'],
  'urine': ['GUE'],
  'stool': ['GSE'],
  'semen': ['SFA'],
  'prothrombin time': ['COAG-PROFILE', 'PT-INR'],
  'gtt glucose tolerance curve': ['OGTT-CURVE', 'OGTT'],
  'gtt': ['OGTT-CURVE', 'OGTT'],
  'homa ir': ['HOMA-IR', 'HOMA'],
  'blood grouping': ['BG', 'ABO'],
  'widal test': ['WIDAL'],
  'egfr': ['EGFR'],
  'albumin creatinine ratio': ['UACR', 'ACR'],
  'hba1c': ['HBA1C', 'A1C'],
  'hba1c hemoglobin a1c test': ['HBA1C', 'A1C'],
  's uric acid': ['UA', 'URIC'],
  'uric acid': ['UA', 'URIC'],
  'rbg': ['RBS', 'RBG', 'GLU-R'],
  'random blood glucose': ['RBS', 'RBG'],
  'fbg': ['FBS', 'FBG', 'GLU-F'],
  'fasting blood glucose': ['FBS', 'FBG'],
  'fbg fasting blood glucose': ['FBS', 'FBG'],
  '2 hr ppg post prandial glucose': ['GLU-2H', 'PPBS', '2HPP', 'PPG'],
  '2 hr ppg': ['GLU-2H', 'PPBS', '2HPP', 'PPG'],
  'creatinine serume': ['CREAT', 'CR', 'SCR'],
  'creatinine': ['CREAT', 'CR', 'SCR'],
  'cholesterol total': ['CHOL', 'TC', 'CHOL-T'],
  'cholesterol': ['CHOL', 'TC'],
  'ldl cholesterol bad cholesterol': ['LDL', 'LDL-C'],
  'ldl cholesterol': ['LDL', 'LDL-C'],
  'hdl cholesterol good cholesterol': ['HDL', 'HDL-C'],
  'hdl cholesterol': ['HDL', 'HDL-C'],
  'vldl cholesterol': ['VLDL', 'VLDL-C'],
  'triglycerides': ['TG', 'TRIG'],
  'bun blood urea nitrogin': ['BUN'],
  'bun': ['BUN'],
  'urea': ['UREA', 'B-UREA'],
  'blood urea': ['UREA', 'B-UREA'],
  'vitamin d 25 oh vitamin d3': ['VIT-D', 'VITD', '25OHD', 'D3'],
  'vitamin d': ['VIT-D', 'VITD', '25OHD', 'D3'],
  'vitamin b12': ['VIT-B12', 'B12', 'VITB12'],
  'c peptide': ['C-PEP', 'CPEP', 'CPEPTIDE'],
  'tsh thyroid stimuating hormone': ['TSH'],
  'tsh': ['TSH'],
  'total t4 thyroxine': ['T4', 'TT4'],
  'total t4': ['T4', 'TT4'],
  'total t3 tri iodothyronine': ['T3', 'TT3'],
  'total t3': ['T3', 'TT3'],
  'free t4 ft4': ['FT4'],
  'free t4': ['FT4'],
  'free t3 ft3': ['FT3'],
  'free t3': ['FT3'],
  'bilirubin total': ['TSB', 'TBIL', 'T-BIL', 'BIL-T'],
  'bilirubin direct conjugated': ['DIR-BIL', 'DBIL', 'D-BIL', 'BIL-D'],
  'bilirubin indirect unconjugated': ['INDIR-BIL', 'IBIL', 'I-BIL', 'BIL-I'],
  'sgpt alt': ['ALT', 'SGPT', 'GPT'],
  'sgot ast': ['AST', 'SGOT', 'GOT'],
  'alk phosphatase': ['ALP', 'ALKP'],
  'alkaline phosphatase': ['ALP', 'ALKP'],
  'crp titer c reactive protein': ['CRP', 'CRP-Q'],
  'crp': ['CRP'],
  'h pylori ag stool': ['HP-AG', 'H-PYLORI-AG', 'HPYLORI-AG', 'HPYLORI-STOOL'],
  'h pylori in blood': ['HP-AB', 'H-PYLORI-AB'],
  'celiac disease rapid test anti ttg iga in blood': ['TTG-IGA', 'TTG-A'],
  'pregnancy serum': ['PREG-S', 'PREG-SERUM', 'HCG-S', 'PREG'],
  'total beta hcg quantitative': ['BHCG', 'B-HCG', 'HCG-Q'],
  'calcium total': ['CA', 'CALCIUM', 'CA-T'],
  'calcium': ['CA', 'CALCIUM'],
  'magnesium mg': ['MG', 'MAG'],
  'magnesium': ['MG', 'MAG'],
  'phosphorus po4': ['PHOS', 'PO4', 'P'],
  'phosphorus': ['PHOS', 'PO4', 'P'],
  'chloride cl': ['CL', 'CHL'],
  'sodium na': ['NA', 'SODIUM'],
  'potassium k': ['K', 'POTASSIUM'],
  'psa total': ['PSA', 'T-PSA', 'TPSA'],
  'testosterone total': ['TESTO', 'TEST', 'T-TESTO'],
  'prolactin': ['PRL', 'PROLACTIN'],
  'esr': ['ESR'],
  'ptt': ['APTT', 'PTT'],
  'aptt': ['APTT', 'PTT'],
  'ferritin': ['FERR', 'FERRITIN'],
  'total iron fe': ['IRON', 'FE', 'S-IRON'],
  'serum iron': ['IRON', 'FE', 'S-IRON'],
  'iron': ['IRON', 'FE'],
  'tibc': ['TIBC'],
  'folic acid': ['FOLATE', 'FOLIC'],
  'lh': ['LH'],
  'fsh': ['FSH'],
  'estradiol e2': ['E2', 'ESTRADIOL'],
  'progesterone': ['PROG', 'P4'],
  'amh': ['AMH'],
  'anti mullerian hormone': ['AMH'],
  'd dimer': ['DDIMER', 'D-DIMER'],
  'rheumatoid factor': ['RF', 'RA'],
  'anti ccp titer': ['CCP', 'ANTI-CCP'],
  'fob fecal occult blood': ['FOBT', 'STOOL-OCC'],
  'aso titer': ['ASO', 'ASOT'],
  'hbsag': ['HBSAG'],
  'hbs ag': ['HBSAG'],
  'hbs ag rapid test': ['HBSAG'],
  'anti hcv': ['HCV', 'ANTI-HCV'],
  'hiv': ['HIV'],
  'hiv 1 2 ab': ['HIV'],
  'hiv 1 2 ab rapid test': ['HIV'],
  'cardiac troponin i ctn i': ['TROP-I', 'CARD-TNI', 'TNI'],
  'typhoid igg': ['TYPH-IGG', 'TYPHOID-IGG'],
  'typhoid igm': ['TYPH-IGM', 'TYPHOID-IGM'],
  'brucella antibody test': ['BRUCELLA', 'ROSE-BENGAL'],
  'pus culture': ['CULT-PUS', 'PUS-CULTURE', 'CULTURE'],
  'vaginal swab culture': ['CULT-HVS', 'HVS-CULTURE', 'VAG-CULTURE'],
  'insulin': ['INS', 'INSULIN'],
  'fasting insulin': ['INS', 'INSULIN'],
  'total protein': ['TP', 'T-PROT'],
  'albumin': ['ALB', 'ALBUMIN'],
  'ggt': ['GGT'],
  'amylase': ['AMY', 'AMYLASE'],
  'lipase': ['LIP', 'LIPASE'],
  'ldh': ['LDH'],
  'ck': ['CK', 'CPK'],
  'cpk': ['CK', 'CPK'],
  'troponin i': ['TROP-I', 'TNI', 'TROPONIN'],
  'cortisol': ['CORT', 'CORTISOL'],
  'pth': ['PTH'],
  'zinc': ['ZN', 'ZINC'],
};

function buildLabryoCatalogMatcher(labTests) {
  const byId = new Map();
  const byCodeUpper = new Map();
  const byNormName = new Map();
  const byStrippedName = new Map();

  for (const t of labTests) {
    byId.set(t.id, t);
    if (t.code) {
      const cu = String(t.code).trim().toUpperCase();
      if (!byCodeUpper.has(cu)) byCodeUpper.set(cu, t);
    }
    const nn = normKey(t.name);
    if (nn && !byNormName.has(nn)) byNormName.set(nn, t);
    const sn = normKey(stripParenthetical(t.name));
    if (sn && !byStrippedName.has(sn)) byStrippedName.set(sn, t);
  }

  const claimedLabIds = new Set();

  function tryClaim(candidate) {
    if (!candidate) return null;
    if (claimedLabIds.has(candidate.id)) return null;
    claimedLabIds.add(candidate.id);
    return candidate;
  }

  function matchGreenLabTest(gt) {
    const rawName = cleanSingleLine(gt.test);
    const rawSci = cleanSingleLine(gt.scientific);
    const fullNorm = normKey(rawName);
    const baseNorm = normKey(stripParenthetical(rawName));
    const sciNorm = normKey(rawSci);

    // 1. Curated synonym codes (highest precision)
    for (const key of [fullNorm, baseNorm, sciNorm]) {
      if (!key) continue;
      const codes = CLINICAL_SYNONYM_CODES[key];
      if (codes) {
        for (const c of codes) {
          const hit = tryClaim(byCodeUpper.get(c.toUpperCase()));
          if (hit) return { matched: hit, method: 'synonym' };
        }
      }
    }

    // 2. Exact code match (e.g., ESR, TSH, LDH, FSH, LH)
    const upperBase = stripParenthetical(rawName).trim().toUpperCase();
    if (upperBase && upperBase.length <= 16) {
      const hit = tryClaim(byCodeUpper.get(upperBase));
      if (hit) return { matched: hit, method: 'code' };
    }

    // 3. Exact normalized name match
    for (const key of [fullNorm, sciNorm, baseNorm]) {
      if (!key) continue;
      const hit = tryClaim(byNormName.get(key)) || tryClaim(byStrippedName.get(key));
      if (hit) return { matched: hit, method: 'name' };
    }

    return { matched: null, method: 'created' };
  }

  return { matchGreenLabTest, byCodeUpper, byId, claimedLabIds };
}

// ---------- Special Forms Serializers (100% Native Labryo Formats) ----------

function fmtNum(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    return String(Number(v.toFixed(3)));
  }
  return cleanSingleLine(v);
}

function serializeGreenLabCbc(r) {
  const has5Part = [r.netp, r.lymp, r.monp, r.eosp, r.basp].some((x) => x !== null && x !== undefined && x !== '');
  const has3Part = [r.MIDp, r.MID].some((x) => x !== null && x !== undefined && x !== '');
  const deviceId = has5Part ? 'MINDRAY_5PART' : has3Part ? 'MINDRAY_3PART' : 'MINDRAY_5PART';

  const parts = [
    '[CBC - COMPLETE BLOOD COUNT & 5-PART DIFFERENTIAL]',
    `DEVICE: ${deviceId}`,
  ];

  const rbc = fmtNum(r.rbc);
  const hgb = fmtNum(r.hgb);
  const hct = fmtNum(r.hct);
  const mcv = fmtNum(r.mcv);
  const mch = fmtNum(r.mch);
  const mchc = fmtNum(r.mchc);
  const rdw = fmtNum(r.rdwcv);
  const rdwSd = fmtNum(r.rdwsd);
  if (rbc || hgb || hct || mcv || mch || mchc || rdw || rdwSd) {
    const rdwSdPart = rdwSd ? ` | RDW-SD: ${rdwSd} fL` : '';
    parts.push(`ERYTHROID: RBC: ${rbc || '-'} 10^6/uL | HGB: ${hgb || '-'} g/dL | HCT: ${hct || '-'} % | MCV: ${mcv || '-'} fL | MCH: ${mch || '-'} pg | MCHC: ${mchc || '-'} g/dL | RDW: ${rdw || '-'} %${rdwSdPart}`);
  }

  const plt = fmtNum(r.plt);
  const mpv = fmtNum(r.mpv);
  const pdw = fmtNum(r.pdw);
  const pct = fmtNum(r.pct);
  if (plt || mpv || pdw || pct) {
    parts.push(`PLATELETS: PLT: ${plt || '-'} 10^3/uL | MPV: ${mpv || '-'} fL | PDW: ${pdw || '-'} % | PCT: ${pct || '-'} %`);
  }

  const wbc = fmtNum(r.wbc);
  if (wbc) {
    parts.push(`LEUKOCYTES: Total WBC: ${wbc} 10^3/uL`);
  }

  if (has3Part) {
    const graP = fmtNum(r.netp) || '-';
    const graA = fmtNum(r.net) || '-';
    const lymP = fmtNum(r.lymp) || '-';
    const lymA = fmtNum(r.lym) || '-';
    const midP = fmtNum(r.MIDp) || '-';
    const midA = fmtNum(r.MID) || '-';
    parts.push(`DIFFERENTIAL_3PART: GRA%: ${graP} % | GRA#: ${graA} 10^3/uL | LYM%: ${lymP} % | LYM#: ${lymA} 10^3/uL | MID%: ${midP} % | MID#: ${midA} 10^3/uL`);
  }

  const n = fmtNum(r.netp);
  const l = fmtNum(r.lymp);
  const m = fmtNum(r.monp);
  const e = fmtNum(r.eosp);
  const b = fmtNum(r.basp);
  const nA = fmtNum(r.net);
  const lA = fmtNum(r.lym);
  const mA = fmtNum(r.mon);
  const eA = fmtNum(r.eos);
  const bA = fmtNum(r.bas);
  if (n || l || m || e || b || nA || lA || mA || eA || bA) {
    const sum = [n, l, m, e, b].reduce((acc, x) => acc + (parseFloat(x) || 0), 0);
    const diffSum = Math.round(sum * 10) / 10;
    parts.push(`DIFFERENTIAL: Neut: ${n || '-'}% | Lymph: ${l || '-'}% | Mono: ${m || '-'}% | Eos: ${e || '-'}% | Baso: ${b || '-'}% (Sum: ${diffSum}%)`);
    parts.push(`DIFFERENTIAL_ABS: Neut#: ${nA || '-'} | Lymph#: ${lA || '-'} | Mono#: ${mA || '-'} | Eos#: ${eA || '-'} | Baso#: ${bA || '-'}`);
  }

  const cmt = cleanSingleLine(r.comment);
  if (cmt) {
    parts.push(`COMMENTS: ${cmt}`);
  }

  const isAbnormal = Object.entries(r).some(([k, v]) => k.endsWith('_s') && (v === 'H' || v === 'L'));
  return { resultValue: parts.join('\n'), isAbnormal, notes: cmt || null };
}

function normUrineChem(val, fallback = 'Nil') {
  const s = cleanSingleLine(val);
  if (!s || /^absent$/i.test(s) || /^nil$/i.test(s) || /^none$/i.test(s)) return fallback;
  if (/^1\+$/.test(s)) return '+';
  if (/^2\+$/.test(s)) return '++';
  if (/^3\+$/.test(s) || /^4\+$/.test(s)) return '+++';
  return s;
}

function formatHpf(val) {
  const s = cleanSingleLine(val);
  if (!s || /^(absent|nil|none|not seen|-)$/i.test(s)) return 'Nil';
  if (/\/hpf/i.test(s)) return s;
  return `${s} /HPF`;
}

function serializeGreenLabUrine(r) {
  const color = cleanSingleLine(r.colour) || 'Yellow';
  const clarity = cleanSingleLine(r.aspect) || 'Clear';
  let spGr = cleanSingleLine(r.gravity) || '1.020';
  if (/^10\d{2}$/.test(spGr)) spGr = `1.${spGr.slice(1)}`;
  let ph = cleanSingleLine(r.reaction) || '6.0';
  const phMatch = ph.match(/(\d+(?:\.\d+)?)/);
  if (phMatch) ph = phMatch[1];
  const volume = cleanSingleLine(r.volume) || 'Random';
  const odor = cleanSingleLine(r.odor) || 'Normal';

  const protein = normUrineChem(r.protein, 'Nil');
  const glucose = normUrineChem(r.glucose, 'Nil');
  const ketones = normUrineChem(r.Ketones, 'Nil');
  const bilirubin = normUrineChem(r.bilirubin, 'Negative');
  const urob = cleanSingleLine(r.urobilinogen) || 'Normal';
  const blood = normUrineChem(r.blood, 'Negative');
  const nitrite = normUrineChem(r.nitrite, 'Negative');
  const leukocytes = normUrineChem(r.leucocytes, 'Negative');

  const pus = formatHpf(r.pus);
  const rbc = formatHpf(r.rbc);
  const epith = isAbsentWord(r.epithelial) ? 'Nil' : cleanSingleLine(r.epithelial);

  const microParts = [`Pus: ${pus}`, `RBCs: ${rbc}`, `Epith: ${epith}`];

  const crystalsItems = [];
  if (!isAbsentWord(r.crystals)) crystalsItems.push(cleanSingleLine(r.crystals));
  if (!isAbsentWord(r.amorphous)) crystalsItems.push(`Amorphous ${cleanSingleLine(r.amorphous)}`);
  if (crystalsItems.length) microParts.push(`Crystals: ${crystalsItems.join(', ')}`);

  if (!isAbsentWord(r.casts)) microParts.push(`Casts: ${cleanSingleLine(r.casts)}`);
  if (!isAbsentWord(r.bacteria)) microParts.push(`Bacteria: ${cleanSingleLine(r.bacteria)}`);
  if (!isAbsentWord(r.mucus)) microParts.push(`Mucus: ${cleanSingleLine(r.mucus)}`);
  if (!isAbsentWord(r.others)) microParts.push(`Other: ${cleanSingleLine(r.others)}`);

  const notes = cleanSingleLine(r.comment);
  const lines = [
    '[GENERAL URINE EXAMINATION - G.U.E]',
    `PHYSICAL: Color: ${color} | Clarity: ${clarity} | Sp.Gr: ${spGr} | pH: ${ph} | Volume: ${volume} | Odor: ${odor}`,
    `CHEMICAL: Protein: ${protein} | Sugar: ${glucose} | Ketones: ${ketones} | Bilirubin: ${bilirubin} | Urob: ${urob} | Blood: ${blood} | Nitrite: ${nitrite} | Leukocytes: ${leukocytes}`,
    `MICROSCOPIC: ${microParts.join(' | ')}`,
  ];
  if (notes) lines.push(`Notes: ${notes}`);

  const isAbnormal = [protein, glucose, ketones, blood, nitrite, leukocytes].some(
    (x) => !['Nil', 'Negative', 'Normal', 'Normal trace'].includes(x)
  );
  return { resultValue: lines.join('\n'), isAbnormal, notes: notes || null };
}

function serializeGreenLabStool(r) {
  const color = cleanSingleLine(r.color) || 'Brown';
  const consistency = cleanSingleLine(r.consistency) || 'Formed';
  let ph = cleanSingleLine(r.ph) || '6.5';
  const phMatch = ph.match(/(\d+(?:\.\d+)?)/);
  if (phMatch) ph = phMatch[1];

  const pus = isAbsentWord(r.pus) ? 'Nil' : cleanSingleLine(r.pus);
  const rbc = isAbsentWord(r.rbc) ? 'Nil' : cleanSingleLine(r.rbc);
  const microItems = [`Pus Cells: ${pus} /HPF`, `RBCs: ${rbc} /HPF`];

  if (!isAbsentWord(r.muscles)) microItems.push(`Muscle Fibers: ${cleanSingleLine(r.muscles)}`);
  if (!isAbsentWord(r.starch)) microItems.push(`Starch: ${cleanSingleLine(r.starch)}`);
  if (!isAbsentWord(r.fat)) microItems.push(`Fat: ${cleanSingleLine(r.fat)}`);
  if (!isAbsentWord(r.vegetables)) microItems.push(`Vegetable: ${cleanSingleLine(r.vegetables)}`);

  const othersRaw = cleanStr(r.others);
  const extraNotes = [];
  if (othersRaw && !isAbsentWord(othersRaw)) {
    const moniliaMatch = othersRaw.match(/monilia[^(\n]*\(?([^)\n]*)\)?/i);
    if (moniliaMatch) {
      const qty = cleanSingleLine(moniliaMatch[1]) || 'Seen';
      microItems.push(`Yeast / Monilia: ${qty}`);
    }
    extraNotes.push(othersRaw.replace(/\n+/g, '; '));
  }
  if (!isAbsentWord(r.undigestive)) extraNotes.push(`Undigested food: ${cleanSingleLine(r.undigestive)}`);
  if (!isAbsentWord(r.blood)) extraNotes.push(`Macroscopic Blood: ${cleanSingleLine(r.blood)}`);
  if (!isAbsentWord(r.mucus)) extraNotes.push(`Mucus: ${cleanSingleLine(r.mucus)}`);
  if (!isAbsentWord(r.odor)) extraNotes.push(`Odor: ${cleanSingleLine(r.odor)}`);
  if (!isAbsentWord(r.comment)) extraNotes.push(cleanSingleLine(r.comment));

  const parasites = [];
  if (!isAbsentWord(r.ova)) parasites.push(`${cleanSingleLine(r.ova)} – Ova`);
  if (!isAbsentWord(r.cyst)) parasites.push(`${cleanSingleLine(r.cyst)} – Cyst`);
  if (!isAbsentWord(r.troph)) parasites.push(`${cleanSingleLine(r.troph)} – Trophozoite`);
  if (!isAbsentWord(r.larva)) parasites.push(`${cleanSingleLine(r.larva)} – Larva`);
  if (!isAbsentWord(r.worms)) parasites.push(`${cleanSingleLine(r.worms)} – Worm`);

  const lines = [
    '[G.S.E - GENERAL STOOL EXAMINATION]',
    `PHYSICAL: Color: ${color} | Consistency: ${consistency}`,
    `PH: ${ph}`,
    `MICROSCOPIC: ${microItems.join(' | ')}`,
    `PARASITOLOGY: ${parasites.length ? parasites.join(' | ') : 'Nil (No ova, cysts, or parasites seen)'}`,
  ];
  const noteStr = extraNotes.join(' | ');
  if (noteStr) lines.push(`NOTES: ${noteStr}`);

  return { resultValue: lines.join('\n'), isAbnormal: parasites.length > 0, notes: noteStr || null };
}

function serializeGreenLabSemen(r) {
  const obtainedBy = cleanSingleLine(r.method) || 'Masturbation';
  const absDays = r.Abs != null && r.Abs !== '' ? `${fmtNum(r.Abs)} days` : '3 days';
  let collTime = '';
  if (r.time_collection instanceof Date && !isNaN(r.time_collection)) {
    const hh = String(r.time_collection.getUTCHours()).padStart(2, '0');
    const mm = String(r.time_collection.getUTCMinutes()).padStart(2, '0');
    collTime = `${hh}:${mm}`;
  } else if (cleanSingleLine(r.time_collection)) {
    collTime = cleanSingleLine(r.time_collection);
  }

  const volume = fmtNum(r.volume) || '0';
  const color = cleanSingleLine(r.color) || 'Grayish white';
  const liq = r.liq_time != null && r.liq_time !== '' ? `${fmtNum(r.liq_time)} minutes` : '30 minutes';
  const viscosity = cleanSingleLine(r.viscosity) || 'Normal';
  const ph = fmtNum(r.ph) || '7.8';

  const conc = fmtNum(r.conc) || '0';
  const total = fmtNum(r.total) || '0';
  const pus = cleanSingleLine(r.pus) || 'Nil';
  const rbcs = cleanSingleLine(r.RBCs) || 'Nil';
  const aggl = isAbsentWord(r.Agglutination) ? 'Nil' : cleanSingleLine(r.Agglutination);
  const epith = cleanSingleLine(r.epithelial) || 'Nil';
  const spermCells = cleanSingleLine(r.spermatocyte) || 'Nil';
  const fructose = cleanSingleLine(r.fructose);

  const rp = toNum(r.RP) ?? 0;
  const np = toNum(r.NP) ?? 0;
  const im = toNum(r.IM) ?? 0;
  const totalMot = toNum(r['RP+NP']) ?? (rp + np);
  const vitality = fmtNum(r.Vitality) || String(Math.max(0, 100 - im));
  const nf = fmtNum(r.total_nf) || '0';
  const af = fmtNum(r.total_af) || '0';

  const parts = ['[SEMINAL FLUID ANALYSIS - S.F.A (WHO GUIDELINES)]'];
  parts.push(`COLLECTION: Obtained By: ${obtainedBy} | Abstinence: ${absDays}${collTime ? ` | Time: ${collTime}` : ''}`);
  parts.push(`PHYSICAL: Abstinence: ${absDays} | Volume: ${volume} mL | Color: ${color} | Appearance: Homogeneous | Liquefaction: ${liq} | Viscosity: ${viscosity} | Reaction: ${ph} | Odor: Characteristic`);
  parts.push(`COUNT: Concentration: ${conc} M/mL | Total Count: ${total} M/ejac | Pus Cells: ${pus} /HPF | RBCs: ${rbcs} /HPF | Agglutination: ${aggl} | Aggregation: Nil | Epith: ${epith} | Spermatogenic Cells: ${spermCells} | Bacteria: Nil${fructose ? ` | Fructose: ${fructose}` : ''}`);
  parts.push(`VITALITY: 1st Hour: ${vitality}%`);
  parts.push(`MOTILITY: Rapid PR (A): ${rp}% | Slow PR (B): 0% | Non-Prog (C): ${np}% | Immotile (D): ${im}% | Total PR: ${rp}% | Total Motility: ${totalMot}% | Vitality: ${vitality}%`);

  const morphParts = [`Normal Forms: ${nf}%`, `Abnormal Forms: ${af}%`];
  const head = toNum(r.head) || toNum(r.totalheaddefect);
  const mid = toNum(r.mid) || toNum(r.totalmidnickdefect);
  const tail = toNum(r.tail) || toNum(r.totaltaildefect);
  const micro = toNum(r.micro);
  if (head) morphParts.push(`Head Defects: ${head}%`);
  if (mid) morphParts.push(`Neck Defects: ${mid}%`);
  if (tail) morphParts.push(`Tail Defects: ${tail}%`);
  if (micro) morphParts.push(`Micro Spermia: ${micro}%`);
  morphParts.push('ERC: Nil');
  parts.push(`MORPHOLOGY: ${morphParts.join(' | ')}`);

  const details = [];
  const addD = (lbl, val) => { const n = toNum(val); if (n && n > 0) details.push(`${lbl}: ${n}`); };
  addD('HeadTapered', r.tapered);
  addD('HeadPyriform', r.pyriform);
  addD('HeadRound', r.round);
  addD('HeadAmorphous', r.amorphous);
  addD('HeadVacuolated', r.vacuolated);
  addD('HeadOthers', r.othershead);
  addD('NeckBent', r.bentnick);
  addD('NeckAsymmetrical', r.assymetrical);
  addD('NeckThickInsertion', r.thickinsertion);
  addD('NeckOthers', r.othersnick);
  addD('TailShort', r.shorttail);
  addD('TailBent', r.bent);
  addD('TailCoiled', r.coiled);
  if (details.length) parts.push(`MORPHOLOGY_DETAIL: ${details.join(' | ')}`);

  const comment = cleanSingleLine(r.comment);
  if (comment) parts.push(`NOTES: ${comment}`);

  return { resultValue: parts.join('\n'), isAbnormal: (toNum(r.conc) ?? 99) < 16 || totalMot < 42, notes: comment || null };
}

function serializeGreenLabPt(r) {
  const payload = {
    _formType: 'COAG_PROFILE',
    ptPatient: fmtNum(r.pt),
    ptControl: fmtNum(r.control),
    isi: fmtNum(r.isi),
    inr: fmtNum(r.inr),
    aptt: '',
    bleedingTime: '',
    clottingTime: '',
    notes: [
      r.conc != null ? `Activity: ${fmtNum(r.conc)}%` : '',
      r.ratio != null ? `Ratio: ${fmtNum(r.ratio)}` : '',
      cleanSingleLine(r.comment),
    ].filter(Boolean).join(' | '),
  };
  const isAbnormal = r.pt_s === 'H' || r.pt_s === 'L' || r.inr_s === 'H' || r.inr_s === 'L';
  return { resultValue: JSON.stringify(payload), isAbnormal, notes: payload.notes || null };
}

function serializeGreenLabOgtt(r) {
  const extra = [];
  if (cleanSingleLine(r.load)) extra.push(`Load: ${cleanSingleLine(r.load)}`);
  if (r['90min'] != null) extra.push(`90 min Blood: ${fmtNum(r['90min'])} mg/dL`);
  if (r['150min'] != null) extra.push(`150 min Blood: ${fmtNum(r['150min'])} mg/dL`);
  if (cleanSingleLine(r.comment)) extra.push(cleanSingleLine(r.comment));
  const payload = {
    _formType: 'OGTT_CURVE',
    fastingBlood: fmtNum(r.fbg),
    fastingUrine: isAbsentWord(r.fbg_u) ? 'Nil' : cleanSingleLine(r.fbg_u),
    hour05Blood: fmtNum(r['30min']),
    hour05Urine: isAbsentWord(r['1/2hr_u']) ? 'Nil' : cleanSingleLine(r['1/2hr_u']),
    hour1Blood: fmtNum(r['60min']),
    hour1Urine: isAbsentWord(r['1hr_u']) ? 'Nil' : cleanSingleLine(r['1hr_u']),
    hour2Blood: fmtNum(r['120min']),
    hour2Urine: isAbsentWord(r['2hr_u']) ? 'Nil' : cleanSingleLine(r['2hr_u']),
    hour3Blood: fmtNum(r['180min']),
    hour3Urine: isAbsentWord(r['3hr_u']) ? 'Nil' : cleanSingleLine(r['3hr_u']),
    interpretation: '',
    notes: extra.join(' | '),
  };
  const isAbnormal = ['fbg_s', '1/2hr_s', '1hr_s', '1,5hr_s', '2hr_s', '2,5hr_s', '3hr_s'].some(
    (k) => r[k] === 'H' || r[k] === 'L'
  );
  return { resultValue: JSON.stringify(payload), isAbnormal, notes: payload.notes || null };
}

function serializeGreenLabWidal(r) {
  const labels = [
    ['S. typhi O', r.A],
    ['S. typhi H', r.B],
    ['S. paratyphi AO', r.C],
    ['S. paratyphi AH', r.D],
    ['S. paratyphi BO', r.E],
    ['S. paratyphi BH', r.F],
  ];
  const entries = labels.filter(([, v]) => cleanSingleLine(v)).map(([k, v]) => `${k}: ${cleanSingleLine(v)}`);
  const text = entries.join(' | ');
  const isAbnormal = entries.some((e) => /positive|1\/160|1\/320/i.test(e));
  return { resultValue: text || 'Negative', isAbnormal, notes: cleanSingleLine(r.comment) || null };
}

function serializeGreenLabGrouping(r) {
  const grp = cleanSingleLine(r.group);
  const rh = cleanSingleLine(r.rh).replace(/^\s*\+?\s*/, '');
  const val = [grp, rh].filter(Boolean).join(' ').trim() || 'Unknown';
  return { resultValue: val, isAbnormal: false, notes: cleanSingleLine(r.comment) || null };
}

function serializeGreenLabHoma(r) {
  const val = fmtNum(r.homa) || '';
  const extras = [];
  if (r.fbg != null) extras.push(`FBG: ${fmtNum(r.fbg)} mg/dL`);
  if (r.insulin != null) extras.push(`Insulin: ${fmtNum(r.insulin)} uIU/mL`);
  if (r.is != null) extras.push(`IS: ${fmtNum(r.is)}`);
  if (r.ba != null) extras.push(`Beta-cell: ${fmtNum(r.ba)}`);
  if (r.hc != null) extras.push(`HbA1c: ${fmtNum(r.hc)}%`);
  if (r.eag != null) extras.push(`eAG: ${fmtNum(r.eag)}`);
  if (cleanSingleLine(r.Comment)) extras.push(cleanSingleLine(r.Comment));
  const isAbnormal = r.homa_s === 'H' || r.homa_s === 'L';
  return { resultValue: val || extras.join(' | '), isAbnormal, notes: extras.join(' | ') || null };
}

function serializeGreenLabCulture(r) {
  const lines = [
    '[MICROBIOLOGY & ANTIBIOGRAM REPORT]',
    `SPECIMEN: ${cleanSingleLine(r.sample) || cleanSingleLine(r.test) || 'Clinical Specimen'}`,
    `GRAM_STAIN: ${cleanSingleLine(r.condition) || ''}`,
    `COLONY_COUNT: ${cleanSingleLine(r.count) || ''}`,
    `ORGANISM: ${cleanSingleLine(r.organism) || (r.no ? 'No Bacterial Growth (Sterile Culture)' : '')}`,
    'ANTIBIOGRAM: No active antibiogram performed (Negative / No growth).',
  ];
  const noteParts = [
    cleanSingleLine(r.wbc) ? `WBC: ${cleanSingleLine(r.wbc)}` : '',
    cleanSingleLine(r.rbc) ? `RBC: ${cleanSingleLine(r.rbc)}` : '',
    cleanSingleLine(r.other),
    cleanSingleLine(r.comment),
  ].filter(Boolean);
  if (noteParts.length) lines.push(`NOTES: ${noteParts.join(' | ')}`);
  return { resultValue: lines.join('\n'), isAbnormal: Boolean(cleanSingleLine(r.organism) && !r.no), notes: noteParts.join(' | ') || null };
}

// ---------- CBC_Normals_tbl -> Labryo cbcDemographicMatrix ----------
function buildCbcDemographicMatrixFromGreenLab(cbcNormalsRows) {
  if (!Array.isArray(cbcNormalsRows) || cbcNormalsRows.length === 0) return null;

  const byAge = new Map();
  for (const r of cbcNormalsRows) {
    byAge.set(cleanSingleLine(r.Age).toLowerCase(), r);
  }

  const pickRow = (...candidates) => {
    for (const c of candidates) {
      const hit = byAge.get(c.toLowerCase());
      if (hit) return hit;
    }
    return null;
  };

  const paramColMap = [
    ['wbc', 'WBC_L', 'WBC_H'],
    ['rbc', 'RBC_L', 'RBC_H'],
    ['hgb', 'HGB_L', 'HGB_H'],
    ['hct', 'HCT_L', 'HCT_H'],
    ['mcv', 'MCV_L', 'MCV_H'],
    ['mch', 'MCH_L', 'MCH_H'],
    ['mchc', 'MCHC_L', 'MCHC_H'],
    ['rdw', 'RDWcv_L', 'RDWcv_H'],
    ['rdwSd', 'RDWsd_L', 'RDWsd_H'],
    ['plt', 'PLT_L', 'PLT_H'],
    ['pct', 'PCT_L', 'PCT_H'],
    ['pdw', 'PDW_L', 'PDW_H'],
    ['mpv', 'MPV_L', 'MPV_H'],
    ['neutrophils', 'Netp_L', 'Netp_H'],
    ['lymphocytes', 'Lymp_L', 'Lymp_H'],
    ['monocytes', 'Monp_L', 'Monp_H'],
    ['eosinophils', 'Eosp_L', 'Eosp_H'],
    ['basophils', 'Basp_L', 'Basp_H'],
    ['neutrophilsAbs', 'Net_L', 'Net_H'],
    ['lymphocytesAbs', 'Lym_L', 'Lym_H'],
    ['monocytesAbs', 'Mon_L', 'Mon_H'],
    ['eosinophilsAbs', 'Eos_L', 'Eos_H'],
    ['basophilsAbs', 'Bas_L', 'Bas_H'],
    ['graPct', 'Netp_L', 'Netp_H'],
    ['graAbs', 'Net_L', 'Net_H'],
    ['lymPct', 'Lymp_L', 'Lymp_H'],
    ['lymAbs', 'Lym_L', 'Lym_H'],
    ['midPct', 'MIDP_L', 'MIDP_H'],
    ['midAbs', 'MID_L', 'MID_H'],
  ];

  const extractBracket = (row) => {
    if (!row) return null;
    const out = {};
    for (const [key, lCol, hCol] of paramColMap) {
      const lo = toNum(row[lCol]);
      const hi = toNum(row[hCol]);
      if (lo !== null && hi !== null && !(lo === 0 && hi === 0)) {
        out[key] = { min: lo, max: hi };
      }
    }
    return Object.keys(out).length ? out : null;
  };

  const matrix = {};
  const newborn = extractBracket(pickRow('7 - 13 Days', '3 - 6 Days', '0 - 2 Days', '14 - 29 Days'));
  const infant = extractBracket(pickRow('4 - 6 Mon', '7 - 11 Mon', '2 - 3 Mon', '0 - 1 Mon', '0 - 1 Yrs'));
  const child2_5 = extractBracket(pickRow('2 - 6 Yrs'));
  const child6_12 = extractBracket(pickRow('7 - 12 Yrs'));
  const adultMale = extractBracket(pickRow('Adult Male'));
  const adultFemale = extractBracket(pickRow('Adult Female'));

  if (newborn) matrix.NEWBORN = newborn;
  if (infant) matrix.INFANT = infant;
  if (child2_5) matrix.CHILD_2_5 = child2_5;
  if (child6_12) matrix.CHILD_6_12 = child6_12;
  if (adultMale) matrix.ADULT_MALE = adultMale;
  if (adultFemale) matrix.ADULT_FEMALE = adultFemale;

  // General = envelope of adultMale and adultFemale
  if (adultMale && adultFemale) {
    const gen = {};
    for (const k of Object.keys(adultMale)) {
      if (adultFemale[k]) {
        gen[k] = {
          min: Math.min(adultMale[k].min, adultFemale[k].min),
          max: Math.max(adultMale[k].max, adultFemale[k].max),
        };
      } else {
        gen[k] = { ...adultMale[k] };
      }
    }
    matrix.GENERAL = gen;
  }

  return Object.keys(matrix).length ? matrix : null;
}

// ---------- Main Execution ----------
async function main() {
  const t0 = Date.now();
  const args = parseArgs(process.argv);
  const sourcePath = args.source;
  const dbPath = args.db;
  const prismaPath = args.prisma;
  const reportPath = args.report;
  const dryRun = Boolean(args.dryRun);

  if (!sourcePath || !dbPath || !prismaPath) {
    console.error('Usage: migrate-greenlab --source <file.accdb> --db <lab.db> --prisma <@prisma/client> [--report <report.json>] [--dry-run]');
    process.exit(2);
  }
  if (!fs.existsSync(sourcePath)) {
    console.error(`Source .accdb not found: ${sourcePath}`);
    process.exit(2);
  }
  if (!fs.existsSync(dbPath)) {
    console.error(`Target Labryo lab.db not found: ${dbPath}`);
    process.exit(2);
  }

  console.log(`[1/6] Reading Green Lab System Access DB: ${sourcePath}`);
  const reader = new MDBReader(fs.readFileSync(sourcePath));
  const tableSet = new Set(reader.getTableNames());
  const readTableSafe = (name) => (tableSet.has(name) ? reader.getTable(name).getData() : []);

  const glTests = readTableSafe('test_tbl');
  const glNormals = readTableSafe('normals_tbl');
  const glCbcNormals = readTableSafe('CBC_Normals_tbl');
  const glDoctors = readTableSafe('doctors_tbl');
  const glReservations = readTableSafe('reservation_tbl');
  const glOrders = readTableSafe('test_order_tbl');

  const glCbc = readTableSafe('CBC_tbl');
  const glUrine = readTableSafe('urine_tbl');
  const glStool = readTableSafe('stool_tbl');
  const glSemen = readTableSafe('Semen_tbl');
  const glPt = readTableSafe('PT_tbl');
  const glHoma = readTableSafe('homa_tbl');
  const glGrouping = readTableSafe('grouping_tbl');
  const glWidal = readTableSafe('widal_tbl');
  const glTolerance = readTableSafe('tolerance_tbl');
  const glRatio = readTableSafe('ratio_tbl');
  const glGfr = readTableSafe('GFR_tbl');
  const glCulture = readTableSafe('culture_tbl');
  const glEmpty = readTableSafe('empty_tbl');

  console.log(
    `      Loaded: tests=${glTests.length}, normals=${glNormals.length}, cbcNormals=${glCbcNormals.length}, doctors=${glDoctors.length}, visits=${glReservations.length}, orders=${glOrders.length}`
  );

  // Load PrismaClient dynamically from installed Labryo engine
  const requireFromHere = createRequire(__filename);
  const { PrismaClient } = requireFromHere(prismaPath);
  const normalizedDbUrl = `file:${path.resolve(dbPath).replace(/\\/g, '/')}?connection_limit=1&busy_timeout=15000`;
  const prisma = new PrismaClient({ datasources: { db: { url: normalizedDbUrl } }, log: ['error'] });

  try {
    await prisma.$connect();

    // Verify target schema is a real Labryo SQLite DB
    const existingTables = await prisma.$queryRawUnsafe(`SELECT name FROM sqlite_master WHERE type='table';`);
    const existingTableSet = new Set(existingTables.map((r) => String(r.name)));
    for (const reqTbl of ['Patient', 'Sample', 'SampleTest', 'TestCatalog', 'ReferenceRange', 'Settings', 'SystemKV']) {
      if (!existingTableSet.has(reqTbl)) {
        throw new Error(`Target DB is missing required Labryo table "${reqTbl}"`);
      }
    }

    console.log('[2/6] Matching Green Lab catalog & Normal Ranges against Labryo TestCatalog...');
    const labTests = await prisma.testCatalog.findMany({
      select: { id: true, code: true, name: true, arabicName: true, category: true, unit: true, price: true },
    });
    const matcher = buildLabryoCatalogMatcher(labTests);

    // Count usage per tcode so high-usage tests claim canonical Labryo IDs first
    const usageCount = new Map();
    for (const o of glOrders) {
      usageCount.set(o.tcode, (usageCount.get(o.tcode) || 0) + 1);
    }
    const sortedGlTests = [...glTests].sort((a, b) => (usageCount.get(b.tcode) || 0) - (usageCount.get(a.tcode) || 0));

    // Index normals_tbl by tcode
    const normalsByTcode = new Map();
    for (const n of glNormals) {
      if (!normalsByTcode.has(n.tcode)) normalsByTcode.set(n.tcode, []);
      normalsByTcode.get(n.tcode).push(n);
    }

    const tcodeToLabId = new Map();
    const newCatalogRows = [];
    const catalogUpdates = [];
    const refRangeRows = [];
    const lockedRangeTestIds = new Set();
    const matchStats = { synonym: 0, code: 0, name: 0, created: 0 };
    const createdWithOrders = [];
    const nowMs = Date.now();

    for (const gt of sortedGlTests) {
      const cleanName = cleanSingleLine(gt.test) || `GreenLab Test ${gt.tcode}`;
      const { matched, method } = matcher.matchGreenLabTest(gt);
      matchStats[method]++;

      const targetId = matched ? matched.id : `gl-t-${gt.tcode}`;
      tcodeToLabId.set(gt.tcode, targetId);

      // Build Normal Ranges for this test
      const ageNorms = normalsByTcode.get(gt.tcode) || [];
      const rmale = cleanStr(gt.rmale);
      const rfemale = cleanStr(gt.rfemale);
      const lmale = toNum(gt.lmale);
      const hmale = toNum(gt.hmale);
      const lfemale = toNum(gt.lfemale);
      const hfemale = toNum(gt.hfemale);
      const hasMaleNum = lmale !== null && hmale !== null && !(lmale === 0 && hmale === 0);
      const hasFemaleNum = lfemale !== null && hfemale !== null && !(lfemale === 0 && hfemale === 0);
      const glUnit = cleanSingleLine(gt.unit) || null;

      let refRangeText = null;
      let refRangeLow = null;
      let refRangeHigh = null;
      let normalMaleLow = hasMaleNum ? lmale : null;
      let normalMaleHigh = hasMaleNum ? hmale : null;
      let normalFemaleLow = hasFemaleNum ? lfemale : null;
      let normalFemaleHigh = hasFemaleNum ? hfemale : null;

      if (ageNorms.length > 0) {
        // Multi-row demographic normal ranges (Sex and Age)
        const summaryLines = [];
        ageNorms.forEach((n, idx) => {
          const gRaw = cleanSingleLine(n.Gender).toLowerCase();
          const sex = gRaw.startsWith('m') ? 'M' : gRaw.startsWith('f') ? 'F' : 'any';
          const sexLabel = sex === 'M' ? 'Male' : sex === 'F' ? 'Female' : 'General';
          const auRaw = cleanSingleLine(n.Ageunit).toLowerCase();
          const ageUnit = auRaw.startsWith('d') ? 'days' : auRaw.startsWith('m') ? 'months' : 'years';
          const ageUnitLabel = ageUnit === 'days' ? 'Days' : ageUnit === 'months' ? 'Months' : 'Years';
          const ageMin = toNum(n.from);
          const ageMax = toNum(n.to);
          const low = toNum(n.Low);
          const high = toNum(n.High);
          const hasBounds = low !== null && high !== null && !(low === 0 && high === 0);
          const refTxt = cleanStr(n.Reference) || (hasBounds ? `${low} - ${high}` : null);
          const label =
            ageMin !== null && ageMax !== null
              ? `${sexLabel} (${ageMin} - ${ageMax} ${ageUnitLabel})`
              : sexLabel;

          refRangeRows.push({
            id: `gl-rr-${gt.tcode}-${idx + 1}`,
            testId: targetId,
            label,
            sex,
            ageMin,
            ageMax,
            ageUnit,
            low: hasBounds ? low : null,
            high: hasBounds ? high : null,
            text: refTxt,
            unit: cleanSingleLine(n.unit) || glUnit,
            note: null,
            source: 'GreenLab Migration',
            sourceUrl: null,
            isUserEdited: 1,
            sortOrder: idx,
            createdAt: nowMs,
            updatedAt: nowMs,
          });
          if (refTxt) summaryLines.push(`${label}: ${refTxt}`);
        });
        refRangeText = summaryLines.join('\n') || null;
        lockedRangeTestIds.add(targetId);
      } else if (rmale || rfemale || hasMaleNum || hasFemaleNum) {
        const sameText = rmale === rfemale;
        const sameNums = normalMaleLow === normalFemaleLow && normalMaleHigh === normalFemaleHigh;

        if (sameText && sameNums) {
          const txt = rmale || (hasMaleNum ? `${normalMaleLow} - ${normalMaleHigh}` : null);
          refRangeText = txt;
          refRangeLow = normalMaleLow;
          refRangeHigh = normalMaleHigh;
          refRangeRows.push({
            id: `gl-rr-${gt.tcode}-gen`,
            testId: targetId,
            label: 'General',
            sex: 'any',
            ageMin: null,
            ageMax: null,
            ageUnit: 'years',
            low: normalMaleLow,
            high: normalMaleHigh,
            text: txt,
            unit: glUnit,
            note: null,
            source: 'GreenLab Migration',
            sourceUrl: null,
            isUserEdited: 1,
            sortOrder: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
          });
        } else {
          const parts = [];
          if (rmale || hasMaleNum) {
            const mTxt = rmale || `${normalMaleLow} - ${normalMaleHigh}`;
            parts.push(`Male: ${mTxt}`);
            refRangeRows.push({
              id: `gl-rr-${gt.tcode}-m`,
              testId: targetId,
              label: 'Male',
              sex: 'M',
              ageMin: null,
              ageMax: null,
              ageUnit: 'years',
              low: normalMaleLow,
              high: normalMaleHigh,
              text: mTxt,
              unit: glUnit,
              note: null,
              source: 'GreenLab Migration',
              sourceUrl: null,
              isUserEdited: 1,
              sortOrder: 0,
              createdAt: nowMs,
              updatedAt: nowMs,
            });
          }
          if (rfemale || hasFemaleNum) {
            const fTxt = rfemale || `${normalFemaleLow} - ${normalFemaleHigh}`;
            parts.push(`Female: ${fTxt}`);
            refRangeRows.push({
              id: `gl-rr-${gt.tcode}-f`,
              testId: targetId,
              label: 'Female',
              sex: 'F',
              ageMin: null,
              ageMax: null,
              ageUnit: 'years',
              low: normalFemaleLow,
              high: normalFemaleHigh,
              text: fTxt,
              unit: glUnit,
              note: null,
              source: 'GreenLab Migration',
              sourceUrl: null,
              isUserEdited: 1,
              sortOrder: 1,
              createdAt: nowMs,
              updatedAt: nowMs,
            });
          }
          refRangeText = parts.join('\n') || null;
        }
        lockedRangeTestIds.add(targetId);
      }

      if (!matched) {
        const usedCnt = usageCount.get(gt.tcode) || 0;
        if (usedCnt > 0) createdWithOrders.push({ tcode: gt.tcode, name: cleanName, orders: usedCnt });
        newCatalogRows.push({
          id: targetId,
          code: `GL-${gt.tcode}`,
          name: cleanName,
          arabicName: null,
          category: mapCategoryToLabryoSection(gt.main, gt.sub, cleanName),
          price: toNum(gt.patient_price) ?? 0,
          costEstimate: toNum(gt.lab_price) ?? 0,
          refRangeLow,
          refRangeHigh,
          normalMaleLow,
          normalMaleHigh,
          normalFemaleLow,
          normalFemaleHigh,
          criticalLow: null,
          criticalHigh: null,
          refRangeText,
          unit: glUnit,
          sampleType: 'Serum',
          active: 1,
          specialtyId: null,
          groupId: null,
          sortOrder: toNum(gt.torder),
          tubeType: cleanSingleLine(gt.tube) || null,
        });
      } else if (lockedRangeTestIds.has(targetId)) {
        catalogUpdates.push({
          id: targetId,
          unit: glUnit || matched.unit || null,
          refRangeLow,
          refRangeHigh,
          normalMaleLow,
          normalMaleHigh,
          normalFemaleLow,
          normalFemaleHigh,
          refRangeText,
        });
      }
    }

    // Ensure special fallback Labryo IDs exist
    const resolveSpecialTestId = (preferredTcode, fallbackCode) => {
      if (tcodeToLabId.has(preferredTcode)) return tcodeToLabId.get(preferredTcode);
      const hit = matcher.byCodeUpper.get(fallbackCode);
      if (hit) return hit.id;
      return `gl-t-${preferredTcode}`;
    };

    const SPECIAL_TEST_IDS = {
      CBC: resolveSpecialTestId(3, 'CBC'),
      GUE: resolveSpecialTestId(1, 'GUE'),
      GSE: resolveSpecialTestId(2, 'GSE'),
      SFA: resolveSpecialTestId(210, 'SFA'),
      PT: resolveSpecialTestId(143, 'COAG-PROFILE'),
      OGTT: resolveSpecialTestId(77, 'OGTT-CURVE'),
      HOMA: resolveSpecialTestId(261, 'HOMA-IR'),
      BG: resolveSpecialTestId(67, 'BG'),
      WIDAL: resolveSpecialTestId(150, 'WIDAL'),
      EGFR: resolveSpecialTestId(1101, 'EGFR'),
      ACR: resolveSpecialTestId(107, 'UACR'),
      CULTURE_DEFAULT: resolveSpecialTestId(213, 'CULT-PUS'),
    };

    console.log(
      `      Catalog match: synonym=${matchStats.synonym}, code=${matchStats.code}, name=${matchStats.name}, newCreated=${matchStats.created} | ReferenceRanges=${refRangeRows.length}`
    );

    // [3/6] Doctors, Patients & Visits
    console.log('[3/6] Preparing Referring Doctors, Patients, and Visits...');
    const doctorRows = [];
    const doctorIdByNormName = new Map();
    for (const d of glDoctors) {
      const dName = cleanSingleLine(d.doctor);
      if (!dName) continue;
      const docId = `gl-doc-${d.code}`;
      doctorRows.push({
        id: docId,
        name: dName,
        phone: cleanSingleLine(d.mobile) || null,
        clinic: null,
        specialty: null,
        commissionPercent: toNum(d.percent) ?? 0,
        isActive: 1,
        createdAt: nowMs,
      });
      doctorIdByNormName.set(normalizeArabic(dName), { id: docId, name: dName });
    }

    // Sort reservations by ID ascending to fix any future-date clock glitches cleanly via neighbor interpolation
    const sortedRes = [...glReservations].sort((a, b) => (a.ID || 0) - (b.ID || 0));
    const maxAllowedYear = new Date().getFullYear() + 1;
    let fixedFutureDates = 0;

    const getValidVisitMs = (r) => {
      if (r.vdate instanceof Date && !isNaN(r.vdate) && r.vdate.getFullYear() >= 2000 && r.vdate.getFullYear() <= maxAllowedYear) {
        let baseMs = r.vdate.getTime();
        if (r.vtime instanceof Date && !isNaN(r.vtime)) {
          baseMs += (r.vtime.getUTCHours() * 3600 + r.vtime.getUTCMinutes() * 60 + r.vtime.getUTCSeconds()) * 1000;
        }
        return baseMs;
      }
      return null;
    };

    const resolvedVisitMs = new Array(sortedRes.length).fill(null);
    let lastValidMs = Date.now();
    for (let i = 0; i < sortedRes.length; i++) {
      const ms = getValidVisitMs(sortedRes[i]);
      if (ms !== null) {
        resolvedVisitMs[i] = ms;
        lastValidMs = ms;
      } else {
        resolvedVisitMs[i] = lastValidMs;
        if (sortedRes[i].vdate instanceof Date && sortedRes[i].vdate.getFullYear() > maxAllowedYear) {
          fixedFutureDates++;
        }
      }
    }

    // Group unique patients by reservation_tbl.code
    const patientMap = new Map();
    for (let i = 0; i < sortedRes.length; i++) {
      const r = sortedRes[i];
      const visitMs = resolvedVisitMs[i];
      const pKey = r.code != null ? String(r.code) : `v-${r.ID}`;
      const pId = `gl-p-${pKey}`;

      const rawName = cleanSingleLine(r.pname) || `مريض #${pKey}`;
      const phoneRaw = cleanSingleLine(r.mobile) || cleanSingleLine(r.phone) || null;
      const gRaw = cleanSingleLine(r.gender).toLowerCase();
      const gender = gRaw.startsWith('m') || gRaw === 'ذكر' ? 'ذكر' : gRaw.startsWith('f') || gRaw === 'أنثى' ? 'أنثى' : null;

      let age = null;
      let ageMonths = null;
      let ageDays = null;
      const ageNum = toNum(r.age);
      const au = cleanSingleLine(r.ageunit).toLowerCase();
      if (ageNum !== null && ageNum >= 0) {
        if (au.startsWith('d')) ageDays = Math.trunc(ageNum);
        else if (au.startsWith('m')) ageMonths = Math.trunc(ageNum);
        else age = Math.trunc(ageNum);
      } else {
        if (toNum(r.Y) !== null) age = Math.trunc(toNum(r.Y));
        if (toNum(r.M) !== null) ageMonths = Math.trunc(toNum(r.M));
        if (toNum(r.D) !== null) ageDays = Math.trunc(toNum(r.D));
      }

      const refDocName = cleanSingleLine(r.ref_by) || null;
      const refDocHit = refDocName ? doctorIdByNormName.get(normalizeArabic(refDocName)) : null;

      const existing = patientMap.get(pId);
      if (!existing) {
        patientMap.set(pId, {
          id: pId,
          name: rawName,
          normalizedName: normalizeArabic(rawName),
          phone: phoneRaw,
          normalizedPhone: normalizePhone(phoneRaw),
          age,
          ageMonths,
          ageDays,
          birthDate: r.bdate instanceof Date && !isNaN(r.bdate) ? r.bdate.getTime() : null,
          birthDateEstimated: 0,
          gender,
          referringDoctorId: refDocHit ? refDocHit.id : null,
          referringDoctorName: refDocName,
          companyName: cleanSingleLine(r.contract) || null,
          address: cleanSingleLine(r.adress) || null,
          notes: cleanSingleLine(r.note) || null,
          isDeleted: 0,
          deletedAt: null,
          createdAt: visitMs,
          updatedAt: visitMs,
        });
      } else {
        // Keep earliest createdAt, update latest demographics if non-empty
        if (visitMs < existing.createdAt) existing.createdAt = visitMs;
        if (visitMs >= existing.updatedAt) {
          existing.updatedAt = visitMs;
          if (rawName && !rawName.startsWith('مريض #')) {
            existing.name = rawName;
            existing.normalizedName = normalizeArabic(rawName);
          }
          if (phoneRaw) {
            existing.phone = phoneRaw;
            existing.normalizedPhone = normalizePhone(phoneRaw);
          }
          if (age !== null || ageMonths !== null || ageDays !== null) {
            existing.age = age;
            existing.ageMonths = ageMonths;
            existing.ageDays = ageDays;
          }
          if (gender) existing.gender = gender;
          if (refDocName) {
            existing.referringDoctorName = refDocName;
            if (refDocHit) existing.referringDoctorId = refDocHit.id;
          }
        }
      }
    }

    // Reserve existing native (non-gl-) sampleNumbers to avoid UNIQUE constraint collision
    const nativeSampleNumsRaw = await prisma.$queryRawUnsafe(`SELECT sampleNumber FROM "Sample" WHERE id NOT LIKE 'gl-%';`);
    const usedSampleNumbers = new Set(nativeSampleNumsRaw.map((r) => Number(r.sampleNumber)));
    let nextFallbackSampleNum = 200000;
    for (const n of usedSampleNumbers) {
      if (n >= nextFallbackSampleNum) nextFallbackSampleNum = n + 1;
    }

    const visitIdToSampleId = new Map();
    const visitIdToTimeMs = new Map();
    const sampleRows = [];

    for (let i = 0; i < sortedRes.length; i++) {
      const r = sortedRes[i];
      const visitMs = resolvedVisitMs[i];
      const pKey = r.code != null ? String(r.code) : `v-${r.ID}`;
      const pId = `gl-p-${pKey}`;
      const sId = `gl-s-${r.ID}`;

      let sampleNumber = toNum(r.ID);
      if (sampleNumber === null || usedSampleNumbers.has(sampleNumber)) {
        while (usedSampleNumbers.has(nextFallbackSampleNum)) nextFallbackSampleNum++;
        sampleNumber = nextFallbackSampleNum++;
      }
      usedSampleNumbers.add(sampleNumber);

      const refDocName = cleanSingleLine(r.ref_by) || null;
      const refDocHit = refDocName ? doctorIdByNormName.get(normalizeArabic(refDocName)) : null;

      const total = Math.max(0, toNum(r.total) ?? toNum(r.service_price) ?? 0);
      const disc = Math.max(0, toNum(r.discount_value) ?? 0);
      const netTotal = Math.max(0, total - disc);

      visitIdToSampleId.set(r.ID, sId);
      visitIdToTimeMs.set(r.ID, visitMs);

      sampleRows.push({
        id: sId,
        sampleNumber: Math.trunc(sampleNumber),
        patientId: pId,
        doctorId: refDocHit ? refDocHit.id : null,
        referringDoctorName: refDocName,
        companyName: cleanSingleLine(r.contract) || null,
        doctorCommission: 0,
        status: 'DELIVERED',
        isUrgent: 0,
        priceTotal: total,
        discount: disc,
        discountPercent: toNum(r.discount) ?? 0,
        // Historical migrated visits marked PAID to avoid creating fake debts in /debts
        paidAmount: netTotal,
        remainingAmount: 0,
        paymentStatus: 'PAID',
        paymentMethod: 'نقداً',
        notes: cleanSingleLine(r.note) || null,
        rejectionReason: null,
        rejectionNotes: null,
        rejectedAt: null,
        rejectedBy: null,
        criticalCallLogsJson: null,
        createdById: 'greenlab_migration',
        collectionTime: visitMs,
        deliveredAt: visitMs,
        isDeleted: 0,
        deletedAt: null,
        createdAt: visitMs,
        updatedAt: visitMs,
      });
    }

    // [4/6] Build SampleTest rows (test_order_tbl + ALL Special Form tables)
    console.log('[4/6] Converting regular test orders & 11,845 special form reports...');
    const sampleTestMap = new Map(); // key = `${sampleId}::${testId}`

    // 4a. Regular orders from test_order_tbl
    let skippedNoVisit = 0;
    let duplicateOrderMerged = 0;

    for (const o of glOrders) {
      const sampleId = visitIdToSampleId.get(o.ID);
      if (!sampleId) {
        skippedNoVisit++;
        continue;
      }
      let testId = tcodeToLabId.get(o.tcode);
      if (!testId) {
        // Rare order referencing a deleted tcode from test_tbl
        const fallbackId = `gl-t-${o.tcode}`;
        tcodeToLabId.set(o.tcode, fallbackId);
        newCatalogRows.push({
          id: fallbackId,
          code: `GL-${o.tcode}`,
          name: cleanSingleLine(o.test) || `Archived Test ${o.tcode}`,
          arabicName: null,
          category: mapCategoryToLabryoSection(o.main, o.sub, o.test),
          price: toNum(o.patient_price) ?? 0,
          costEstimate: toNum(o.lab_price) ?? 0,
          refRangeLow: toNum(o.low),
          refRangeHigh: toNum(o.high),
          normalMaleLow: null,
          normalMaleHigh: null,
          normalFemaleLow: null,
          normalFemaleHigh: null,
          criticalLow: null,
          criticalHigh: null,
          refRangeText: cleanStr(o.ref) || null,
          unit: cleanSingleLine(o.unit) || null,
          sampleType: 'Serum',
          active: 1,
          specialtyId: null,
          groupId: null,
          sortOrder: null,
          tubeType: cleanSingleLine(o.tube) || null,
        });
        testId = fallbackId;
      }

      const key = `${sampleId}::${testId}`;
      const rawResVal = cleanStr(o.result) || null;
      const resVal = rawResVal && /^see\s+report$/i.test(rawResVal) ? null : rawResVal;
      const st = cleanSingleLine(o.state).toUpperCase();
      const isAbnormal = st === 'H' || st === 'L' ? 1 : 0;
      const visitMs = visitIdToTimeMs.get(o.ID) || nowMs;
      const low = toNum(o.low);
      const high = toNum(o.high);
      const hasBounds = low !== null && high !== null && !(low === 0 && high === 0);

      const candidate = {
        id: `gl-st-${o.num != null ? o.num : `${o.ID}-${o.tcode}`}`,
        sampleId,
        testId,
        resultValue: resVal,
        status: resVal ? 'VERIFIED' : 'PENDING',
        notes: cleanSingleLine(o.comment) || null,
        isAbnormal,
        isCritical: 0,
        interpretation: null,
        technicianNotes: null,
        crystals: null,
        includePrevious: 1,
        isCalculated: 0,
        isDirectOverride: 0,
        priceAtTime: toNum(o.patient_price) ?? 0,
        costAtTime: toNum(o.lab_price) ?? 0,
        refRangeLow: hasBounds ? low : null,
        refRangeHigh: hasBounds ? high : null,
        refRangeText: cleanStr(o.ref) || null,
        unit: cleanSingleLine(o.unit) || null,
        isAutoImported: 0,
        importedFrom: 'GreenLab',
        importedAt: null,
        enteredById: cleanSingleLine(o.add_user) || 'greenlab_migration',
        enteredAt: resVal ? visitMs : null,
        createdAt: visitMs,
      };

      const existing = sampleTestMap.get(key);
      if (!existing) {
        sampleTestMap.set(key, candidate);
      } else {
        duplicateOrderMerged++;
        if (!existing.resultValue && candidate.resultValue) {
          sampleTestMap.set(key, candidate);
        }
      }
    }

    // 4b. Special form tables overlay (also captures orphan rows absent from test_order_tbl!)
    const specialStats = {};
    const upsertSpecial = (label, rows, targetTestIdResolver, serializer) => {
      let applied = 0;
      for (let idx = 0; idx < rows.length; idx++) {
        const r = rows[idx];
        const sampleId = visitIdToSampleId.get(r.ID);
        if (!sampleId) continue;
        const testId = typeof targetTestIdResolver === 'function' ? targetTestIdResolver(r) : targetTestIdResolver;
        if (!testId) continue;

        const { resultValue, isAbnormal, notes } = serializer(r);
        if (!resultValue) continue;
        const key = `${sampleId}::${testId}`;
        const visitMs = visitIdToTimeMs.get(r.ID) || nowMs;
        const prev = sampleTestMap.get(key);
        sampleTestMap.set(key, {
          id: prev ? prev.id : `gl-sp-${label}-${r.ID}-${idx}`,
          sampleId,
          testId,
          resultValue,
          status: 'VERIFIED',
          notes: notes || prev?.notes || null,
          isAbnormal: isAbnormal ? 1 : 0,
          isCritical: 0,
          interpretation: null,
          technicianNotes: null,
          crystals: null,
          includePrevious: 1,
          isCalculated: 0,
          isDirectOverride: 0,
          priceAtTime: prev?.priceAtTime ?? 0,
          costAtTime: prev?.costAtTime ?? 0,
          refRangeLow: prev?.refRangeLow ?? null,
          refRangeHigh: prev?.refRangeHigh ?? null,
          refRangeText: prev?.refRangeText ?? null,
          unit: prev?.unit ?? null,
          isAutoImported: 0,
          importedFrom: 'GreenLab',
          importedAt: null,
          enteredById: 'greenlab_migration',
          enteredAt: visitMs,
          createdAt: visitMs,
        });
        applied++;
      }
      specialStats[label] = applied;
    };

    upsertSpecial('CBC', glCbc, SPECIAL_TEST_IDS.CBC, serializeGreenLabCbc);
    upsertSpecial('GUE', glUrine, SPECIAL_TEST_IDS.GUE, serializeGreenLabUrine);
    upsertSpecial('GSE', glStool, SPECIAL_TEST_IDS.GSE, serializeGreenLabStool);
    upsertSpecial('SFA', glSemen, SPECIAL_TEST_IDS.SFA, serializeGreenLabSemen);
    upsertSpecial('PT', glPt, SPECIAL_TEST_IDS.PT, serializeGreenLabPt);
    upsertSpecial('OGTT', glTolerance, SPECIAL_TEST_IDS.OGTT, serializeGreenLabOgtt);
    upsertSpecial('HOMA', glHoma, SPECIAL_TEST_IDS.HOMA, serializeGreenLabHoma);
    upsertSpecial('BG', glGrouping, SPECIAL_TEST_IDS.BG, serializeGreenLabGrouping);
    upsertSpecial('WIDAL', glWidal, SPECIAL_TEST_IDS.WIDAL, serializeGreenLabWidal);
    upsertSpecial('EGFR', glGfr, SPECIAL_TEST_IDS.EGFR, (r) => ({
      resultValue: fmtNum(r.gfr) || '',
      isAbnormal: r.gfr_s === 'H' || r.gfr_s === 'L',
      notes: [r.creat != null ? `Creatinine: ${fmtNum(r.creat)}` : '', r.weight != null ? `Weight: ${fmtNum(r.weight)} kg` : '', cleanSingleLine(r.Comment)].filter(Boolean).join(' | ') || null,
    }));
    upsertSpecial('ACR', glRatio, SPECIAL_TEST_IDS.ACR, (r) => ({
      resultValue: fmtNum(r.ratio) || '',
      isAbnormal: r.ratio_s === 'H' || r.ratio_s === 'L',
      notes: [r.alb != null ? `Albumin: ${fmtNum(r.alb)}` : '', r.creat != null ? `Creatinine: ${fmtNum(r.creat)}` : '', cleanSingleLine(r.Comment)].filter(Boolean).join(' | ') || null,
    }));
    upsertSpecial(
      'CULTURE',
      glCulture,
      (r) => {
        const tc = toNum(r.tcode);
        return (tc && tcodeToLabId.get(tc)) || SPECIAL_TEST_IDS.CULTURE_DEFAULT;
      },
      serializeGreenLabCulture
    );

    // Attach empty_tbl free-text reports to Sample.notes so zero clinical text is lost
    const sampleById = new Map(sampleRows.map((s) => [s.id, s]));
    let emptyNotesAttached = 0;
    for (const em of glEmpty) {
      const sId = visitIdToSampleId.get(em.ID);
      const s = sId && sampleById.get(sId);
      const noteTxt = cleanStr(em.note || em.comment);
      if (s && noteTxt) {
        s.notes = s.notes ? `${s.notes}\n\n${noteTxt}` : noteTxt;
        emptyNotesAttached++;
      }
    }

    // Build CBC demographic matrix from CBC_Normals_tbl
    const cbcDemoMatrix = buildCbcDemographicMatrixFromGreenLab(glCbcNormals);

    const summary = {
      dryRun,
      sourceFile: path.basename(sourcePath),
      targetDb: dbPath,
      patients: patientMap.size,
      samples: sampleRows.length,
      sampleTests: sampleTestMap.size,
      doctors: doctorRows.length,
      catalogMatched: matchStats.synonym + matchStats.code + matchStats.name,
      catalogMatchBreakdown: matchStats,
      catalogCreated: newCatalogRows.length,
      catalogNormalRangesUpdated: catalogUpdates.length + newCatalogRows.filter((x) => lockedRangeTestIds.has(x.id)).length,
      referenceRangeRows: refRangeRows.length,
      cbcDemographicBracketsImported: cbcDemoMatrix ? Object.keys(cbcDemoMatrix).length : 0,
      specialFormsApplied: specialStats,
      emptyReportsAttached: emptyNotesAttached,
      fixedFutureDates,
      skippedOrdersNoVisit: skippedNoVisit,
      duplicateOrdersMerged: duplicateOrderMerged,
      topCreatedUnmatchedTests: createdWithOrders.sort((a, b) => b.orders - a.orders).slice(0, 25),
    };

    if (dryRun) {
      console.log('[DRY-RUN] Simulation completed without modifying database.');
      console.log(JSON.stringify(summary, null, 2));
      if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2), 'utf8');
      return;
    }

    // [5/6] Atomic Write into Labryo SQLite DB
    console.log('[5/6] Writing migrated data atomically into Labryo SQLite database...');
    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = OFF;');
    await prisma.$executeRawUnsafe('PRAGMA synchronous = NORMAL;');
    await prisma.$executeRawUnsafe('PRAGMA temp_store = MEMORY;');

    const patientList = Array.from(patientMap.values());
    const sampleTestList = Array.from(sampleTestMap.values());

    await prisma.$transaction(
      async (tx) => {
        // 1. Clean any prior GreenLab migrated records (idempotent re-runs; preserves ALL native Labryo records)
        await tx.$executeRawUnsafe(`DELETE FROM "SampleTest" WHERE "id" LIKE 'gl-%';`);
        await tx.$executeRawUnsafe(`DELETE FROM "Sample" WHERE "id" LIKE 'gl-%';`);
        await tx.$executeRawUnsafe(`DELETE FROM "Patient" WHERE "id" LIKE 'gl-%';`);
        await tx.$executeRawUnsafe(`DELETE FROM "ReferringDoctor" WHERE "id" LIKE 'gl-%';`);

        // 2. Insert new TestCatalog items (for tests unique to Green Lab)
        if (newCatalogRows.length > 0) {
          await batchInsert(
            tx,
            'TestCatalog',
            [
              'id', 'code', 'name', 'arabicName', 'category', 'price', 'costEstimate',
              'refRangeLow', 'refRangeHigh', 'normalMaleLow', 'normalMaleHigh',
              'normalFemaleLow', 'normalFemaleHigh', 'criticalLow', 'criticalHigh',
              'refRangeText', 'unit', 'sampleType', 'active', 'specialtyId', 'groupId', 'sortOrder', 'tubeType',
            ],
            newCatalogRows,
            100,
            'INSERT OR REPLACE'
          );
        }

        // 3. Update Normal Ranges & Unit on matched Labryo TestCatalog rows
        for (const u of catalogUpdates) {
          await tx.$executeRawUnsafe(
            `UPDATE "TestCatalog" SET
              "unit" = ${sqlVal(u.unit)},
              "refRangeLow" = ${sqlVal(u.refRangeLow)},
              "refRangeHigh" = ${sqlVal(u.refRangeHigh)},
              "normalMaleLow" = ${sqlVal(u.normalMaleLow)},
              "normalMaleHigh" = ${sqlVal(u.normalMaleHigh)},
              "normalFemaleLow" = ${sqlVal(u.normalFemaleLow)},
              "normalFemaleHigh" = ${sqlVal(u.normalFemaleHigh)},
              "refRangeText" = ${sqlVal(u.refRangeText)}
             WHERE "id" = ${sqlVal(u.id)};`
          );
        }

        // 4. Replace ReferenceRange rows for all tests whose Normal Ranges came from Green Lab
        const lockedIdsList = Array.from(lockedRangeTestIds);
        for (let i = 0; i < lockedIdsList.length; i += 200) {
          const idChunk = lockedIdsList.slice(i, i + 200).map((id) => sqlVal(id)).join(',');
          await tx.$executeRawUnsafe(`DELETE FROM "ReferenceRange" WHERE "testId" IN (${idChunk});`);
        }
        await batchInsert(
          tx,
          'ReferenceRange',
          [
            'id', 'testId', 'label', 'sex', 'ageMin', 'ageMax', 'ageUnit',
            'low', 'high', 'text', 'unit', 'note', 'source', 'sourceUrl',
            'isUserEdited', 'sortOrder', 'createdAt', 'updatedAt',
          ],
          refRangeRows,
          150,
          'INSERT OR REPLACE'
        );

        // 5. Merge locked range IDs into SystemKV['catalog:userRangeEditedIds'] so updates never overwrite them
        const existingLockRow = await tx.$queryRawUnsafe(
          `SELECT "valueJson" FROM "SystemKV" WHERE "key" = 'catalog:userRangeEditedIds' LIMIT 1;`
        );
        const mergedRangeLocks = new Set(lockedIdsList);
        if (Array.isArray(existingLockRow) && existingLockRow[0]?.valueJson) {
          try {
            const parsed = JSON.parse(existingLockRow[0].valueJson);
            if (Array.isArray(parsed)) parsed.forEach((x) => mergedRangeLocks.add(String(x)));
          } catch {}
        }
        await tx.$executeRawUnsafe(
          `INSERT OR REPLACE INTO "SystemKV" ("key", "valueJson", "updatedAt")
           VALUES ('catalog:userRangeEditedIds', ${sqlVal(JSON.stringify(Array.from(mergedRangeLocks)))}, ${nowMs});`
        );

        // 6. Update CBC demographic normal ranges in Settings.extendedJson (preserving ALL existing settings!)
        if (cbcDemoMatrix) {
          const settingsRows = await tx.$queryRawUnsafe(`SELECT "id", "extendedJson" FROM "Settings" WHERE "id" = 'singleton' LIMIT 1;`);
          if (Array.isArray(settingsRows) && settingsRows.length > 0) {
            let ext = {};
            try {
              if (settingsRows[0].extendedJson) ext = JSON.parse(settingsRows[0].extendedJson);
            } catch {}
            ext.cbcRangeMode = 'DEMOGRAPHIC';
            ext.cbcDemographicMatrix = {
              ...(ext.cbcDemographicMatrix && typeof ext.cbcDemographicMatrix === 'object' ? ext.cbcDemographicMatrix : {}),
              ...cbcDemoMatrix,
            };
            ext.settingsRevision = (Number(ext.settingsRevision) || 0) + 1;
            await tx.$executeRawUnsafe(
              `UPDATE "Settings" SET "extendedJson" = ${sqlVal(JSON.stringify(ext))} WHERE "id" = 'singleton';`
            );
          }
        }

        // 7. Invalidate stale ConfigLock snapshot so Labryo captures fresh snapshot on next boot
        await tx.$executeRawUnsafe(`DELETE FROM "SystemKV" WHERE "key" = 'config:lockSnapshot';`);

        // 8. Insert Referring Doctors
        await batchInsert(
          tx,
          'ReferringDoctor',
          ['id', 'name', 'phone', 'clinic', 'specialty', 'commissionPercent', 'isActive', 'createdAt'],
          doctorRows,
          200,
          'INSERT OR REPLACE'
        );

        // 9. Insert Patients
        await batchInsert(
          tx,
          'Patient',
          [
            'id', 'name', 'normalizedName', 'phone', 'normalizedPhone',
            'age', 'ageMonths', 'ageDays', 'birthDate', 'birthDateEstimated',
            'gender', 'referringDoctorId', 'referringDoctorName', 'companyName',
            'address', 'notes', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
          ],
          patientList,
          150,
          'INSERT OR REPLACE'
        );

        // 10. Insert Samples (Visits)
        await batchInsert(
          tx,
          'Sample',
          [
            'id', 'sampleNumber', 'patientId', 'doctorId', 'referringDoctorName', 'companyName',
            'doctorCommission', 'status', 'isUrgent', 'priceTotal', 'discount', 'discountPercent',
            'paidAmount', 'remainingAmount', 'paymentStatus', 'paymentMethod', 'notes',
            'rejectionReason', 'rejectionNotes', 'rejectedAt', 'rejectedBy', 'criticalCallLogsJson',
            'createdById', 'collectionTime', 'deliveredAt', 'isDeleted', 'deletedAt', 'createdAt', 'updatedAt',
          ],
          sampleRows,
          120,
          'INSERT OR REPLACE'
        );

        // 11. Insert SampleTests (Results + Special Forms)
        await batchInsert(
          tx,
          'SampleTest',
          [
            'id', 'sampleId', 'testId', 'resultValue', 'status', 'notes',
            'isAbnormal', 'isCritical', 'interpretation', 'technicianNotes', 'crystals',
            'includePrevious', 'isCalculated', 'isDirectOverride', 'priceAtTime', 'costAtTime',
            'refRangeLow', 'refRangeHigh', 'refRangeText', 'unit', 'isAutoImported',
            'importedFrom', 'importedAt', 'enteredById', 'enteredAt', 'createdAt',
          ],
          sampleTestList,
          120,
          'INSERT OR REPLACE'
        );
      },
      { maxWait: 30000, timeout: 600000 }
    );

    // [6/6] Rebuild FTS5 index, re-enable FK, verify integrity, checkpoint WAL
    console.log('[6/6] Rebuilding search index (FTS5) and running PRAGMA quick_check...');
    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;');
    if (existingTableSet.has('patient_fts')) {
      await prisma.$executeRawUnsafe(`INSERT INTO "patient_fts"("patient_fts") VALUES('rebuild');`);
    }
    const qcRows = await prisma.$queryRawUnsafe('PRAGMA quick_check;');
    const quickCheck = Array.isArray(qcRows) && qcRows[0]?.quick_check ? String(qcRows[0].quick_check) : 'unknown';
    if (quickCheck.toLowerCase() !== 'ok') {
      throw new Error(`PRAGMA quick_check failed: ${quickCheck}`);
    }
    await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');

    const finalCounts = {
      Patient: await prisma.patient.count(),
      Sample: await prisma.sample.count(),
      SampleTest: await prisma.sampleTest.count(),
      TestCatalog: await prisma.testCatalog.count(),
      ReferenceRange: await prisma.referenceRange.count(),
      ReferringDoctor: await prisma.referringDoctor.count(),
    };

    summary.quickCheck = quickCheck;
    summary.durationSeconds = Number(((Date.now() - t0) / 1000).toFixed(2));
    summary.finalDbCounts = finalCounts;

    console.log('\n================ MIGRATION COMPLETED SUCCESSFULLY ================');
    console.log(JSON.stringify(summary, null, 2));
    if (reportPath) {
      fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2), 'utf8');
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error('MIGRATION FAILED:', err?.stack || err?.message || err);
  process.exit(1);
});
