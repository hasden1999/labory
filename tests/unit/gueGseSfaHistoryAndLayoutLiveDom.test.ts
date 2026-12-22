import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(__dirname, '..', '..');
const ownsTempDir = !process.env.DATABASE_URL;
const tempDir = ownsTempDir
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-gue-gse-sfa-live-dom-'))
  : (process.env.LABRYO_DATA_DIR || os.tmpdir());

if (ownsTempDir) {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [rootDir] });
  const schemaPath = path.join(rootDir, 'apps', 'web', 'prisma', 'schema.prisma');
  const tempDb = path.join(tempDir, 'isolated.db');
  const pushUrl = prepareSqliteFixture(tempDb);
  const pushRes = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
    {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: pushUrl },
      encoding: 'utf8',
      windowsHide: true,
    }
  );
  if (pushRes.status !== 0) {
    throw new Error(`Failed to bootstrap temp SQLite DB: ${pushRes.stdout || ''}\n${pushRes.stderr || ''}`);
  }
  process.env.LABRYO_DATA_DIR = tempDir;
  process.env.DATABASE_URL = `${pushUrl}?connection_limit=1&busy_timeout=5000`;
}

function countPdfPages(pdfBuffer: Buffer): number {
  const text = pdfBuffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

const CBC_CURRENT = [
  '[CBC - COMPLETE BLOOD COUNT & 3-PART DIFFERENTIAL]',
  'DEVICE: MINDRAY_3PART',
  'ERYTHROID: RBC: 5.0 10^12/L | HGB: 14.9 g/dL | HCT: 44.0 % | MCV: 88 fL | MCH: 29.8 pg | MCHC: 33.9 g/dL | RDW: 12 % | RDW-SD: 34 fL',
  'PLATELETS: PLT: 344 10^9/L | MPV: 7 fL | PDW: 16 fL | PCT: 0.200 % | P-LCR: 8.9 % | P-LCC: 25 10^9/L',
  'LEUKOCYTES: WBC: 8.8 10^9/L',
  'DIFFERENTIAL_3PART: GRA%: 39 % | GRA#: 3.43 10^9/L | LYM%: 66 % | LYM#: 5.81 10^9/L | MID%: 6 % | MID#: 0.53 10^9/L',
].join('\n');

const CBC_PRIOR = [
  '[CBC - COMPLETE BLOOD COUNT & 3-PART DIFFERENTIAL]',
  'DEVICE: MINDRAY_3PART',
  'ERYTHROID: RBC: 4.8 10^12/L | HGB: 14.1 g/dL | HCT: 42.6 % | MCV: 87.2 fL | MCH: 27.8 pg | MCHC: 31.9 g/dL | RDW: 12.6 %',
  'PLATELETS: PLT: 229 10^9/L',
  'LEUKOCYTES: WBC: 7.4 10^9/L',
  'DIFFERENTIAL_3PART: GRA%: 58 % | GRA#: 4.29 10^9/L | LYM%: 35 % | LYM#: 2.59 10^9/L | MID%: 7 % | MID#: 0.52 10^9/L',
].join('\n');

const GUE_CURRENT_RICH = [
  '[GENERAL URINE EXAMINATION (G.U.E)]',
  'PHYSICAL: Color: Yellow | Appearance: Turbid | Specific Gravity: 1.025 | Reaction (pH): 6.0 | Volume: Random | Odor: Normal',
  'CHEMICAL: Protein: Trace | Glucose: + | Ketones: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: +',
  'MICROSCOPIC: Pus Cells: 4-6 /HPF | RBCs: 5-10 /HPF | Epithelial Cells: Moderate | Crystals: Amorphous urates (++), Uric acid (+) | Casts: Granular cast (coarse) | Bacteria: + | Yeast: Yeast cells (Few) | Other: Mucous seen (+)',
  'NOTES: Correlate with renal ultrasound and follow-up repeat urinalysis after hydration.',
].join('\n');

const GUE_PRIOR_RICH = [
  '[GENERAL URINE EXAMINATION (G.U.E)]',
  'PHYSICAL: Color: Amber Yellow | Appearance: Clear | Specific Gravity: 1.020 | Reaction (pH): 5.0 | Volume: Random | Odor: Normal',
  'CHEMICAL: Protein: Nil | Glucose: ++ | Ketones: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative',
  'MICROSCOPIC: Pus Cells: 6-8 /HPF | RBCs: 2-4 /HPF | Epithelial Cells: Few | Crystals: Uric acid (Few), Amorphous urates (+) | Casts: Nil | Bacteria: Nil | Yeast: Nil',
].join('\n');

const GUE_CURRENT_CLEARED_CRYSTALS = [
  '[GENERAL URINE EXAMINATION (G.U.E)]',
  'PHYSICAL: Color: Yellow | Appearance: Clear | Specific Gravity: 1.018 | Reaction (pH): 6.5',
  'CHEMICAL: Protein: Nil | Glucose: Nil | Ketones: Nil | Bilirubin: Negative | Urob: Normal | Blood: Negative | Nitrite: Negative | Leukocytes: Negative',
  'MICROSCOPIC: Pus Cells: 1-2 /HPF | RBCs: 0-1 /HPF | Epithelial Cells: Few | Crystals: Nil | Casts: Nil | Bacteria: Nil',
].join('\n');

const GSE_CURRENT_RICH = [
  '[GENERAL STOOL EXAMINATION (G.S.E)]',
  'PHYSICAL: Color: Greenish / Mucoid | Consistency: Loose / Watery',
  'PH: 5.2',
  'FOBT: Positive',
  'REDUCING: Positive (+)',
  'MICROSCOPIC: Pus Cells: 18-22 /HPF | RBCs: 6-8 /HPF | Muscle Fibers: ++ | Starch Granules: + | Fat Globules: +++ | Yeast / Monilia: ++',
  'PARASITOLOGY: Entamoeba histolytica – Trophozoite | Giardia lamblia – Cyst',
  'SENSITIVITY: Sensitive: Metronidazole, Tinidazole | Resistant: Ampicillin',
  'NOTES: Active parasitic dysentery pattern; clinical correlation and repeat GSE post-therapy advised.',
].join('\n');

const GSE_PRIOR_RICH = [
  '[GENERAL STOOL EXAMINATION (G.S.E)]',
  'PHYSICAL: Color: Brown | Consistency: Soft',
  'PH: 6.5',
  'FOBT: Negative',
  'REDUCING: Negative',
  'MICROSCOPIC: Pus Cells: 2-4 /HPF | RBCs: 0-1 /HPF | Muscle Fibers: Few | Starch Granules: Nil | Fat Globules: Few',
  'PARASITOLOGY: Giardia lamblia – Cyst',
].join('\n');

async function run() {
  console.log('🧪 Starting LIVE Chromium DOM, Column-Sizing, Real PDF Page-Parity & SQLite End-to-End Audit...');

  const { prisma, initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  await initDbWAL();
  const { updateSettingsSql } = await import('../../apps/web/src/lib/repos');
  const { GET: getPrintRoute } = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { markInternalAuthorizedRequest } = await import('../../apps/web/src/lib/authSession');
  const { getSharedBrowser, closeSharedBrowser } = await import('../../apps/web/src/lib/puppeteerLauncher');
  const { DEFAULT_SEMEN_DATA, serializeSemen } = await import(
    '../../apps/web/src/components/workstations/SemenFormModal'
  );
  const { renderPrintBodyPages, generateHistogramSvg } = await import(
    '../../apps/web/src/app/api/samples/[id]/print/PrintBody'
  );

  const SFA_CURRENT = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    volume: '2.8',
    concentration: '28',
    totalCount: '78.4',
    totalProgressivePR: '42',
    nonProgressiveNP: '14',
    immotileIM: '44',
    vitalityViability: '72',
    normalForms: '6',
    abnormalForms: '94',
    headDefects: '52',
    neckDefects: '22',
    tailDefects: '20',
    pusCells: '2-3',
    comment: 'Normozoospermia with adequate progressive motility.',
  });

  const SFA_PRIOR_1 = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    volume: '2.2',
    concentration: '18',
    totalCount: '39.6',
    totalProgressivePR: '30',
    nonProgressiveNP: '15',
    immotileIM: '55',
    vitalityViability: '60',
    normalForms: '4',
    abnormalForms: '96',
    pusCells: '6-8',
  });

  const SFA_PRIOR_2 = serializeSemen({
    ...DEFAULT_SEMEN_DATA,
    volume: '1.8',
    concentration: '12',
    totalCount: '21.6',
    totalProgressivePR: '22',
    nonProgressiveNP: '12',
    immotileIM: '66',
    vitalityViability: '52',
    normalForms: '3',
    abnormalForms: '97',
    pusCells: '10-12',
  });

  const browser = await getSharedBrowser();
  const page = await browser.newPage();

  try {
    // -------------------------------------------------------------------------
    // 1. Seed Isolated SQLite DB with Patient + 2 Prior Visits (Synonym Codes!) + 1 Current Visit
    // -------------------------------------------------------------------------
    await updateSettingsSql({
      labName: 'Specialist Razzaq Laboratory',
      labSubtitle: 'Clinical Pathology & Microbiology',
      address: 'Al-Najaf - Kufa Medical Street',
      phone: '07811405775',
      doctorName: 'Razzaq Meftah AL-Zurfi',
      doctorTitle: 'Specialist Bacteriology',
      reportTemplate: 'CLASSIC',
      primaryColor: '#005691',
      paperSize: 'A4',
      showPreviousResults: true,
      cbcLayoutTemplate: 'MINDRAY_3PART',
      showManualCbcHistograms: true,
      specialFormFontSize: 14,
      specialFormLineSpacingPct: 100,
      enableQrCode: false,
      showBarcode: false,
    });

    const patient = await prisma.patient.create({
      data: {
        id: 'pat-live-hist-1',
        name: 'Waleed Kadhim Abed',
        age: 46,
        gender: 'MALE',
        phone: '07801234567',
      },
    });

    // Create canonical + synonym test codes so we prove synonym SQL matching works!
    const testRows = [
      { id: 't-cbc-cur', code: 'CBC', name: 'Complete Blood Count', category: 'Hematology', price: 10000 },
      { id: 't-gue-cur', code: 'GUE', name: 'General Urine Examination (G.U.E)', category: 'Urinalysis', price: 5000 },
      { id: 't-gue-syn', code: 'URINE-ROUTINE', name: 'Urine Routine Examination', category: 'Urinalysis', price: 5000 },
      { id: 't-gse-cur', code: 'GSE', name: 'General Stool Examination (G.S.E)', category: 'Parasitology', price: 5000 },
      { id: 't-gse-syn', code: 'STOOL-ROUTINE', name: 'Stool Routine Examination', category: 'Parasitology', price: 5000 },
      { id: 't-sfa-cur', code: 'SFA', name: 'Seminal Fluid Analysis (S.F.A)', category: 'Andrology', price: 15000 },
      { id: 't-sfa-syn', code: 'SEM-ANAL', name: 'Semen Analysis', category: 'Andrology', price: 15000 },
    ];
    for (const tr of testRows) {
      await prisma.testCatalog.upsert({
        where: { id: tr.id },
        create: tr as any,
        update: { code: tr.code, name: tr.name, category: tr.category },
      });
    }
    const dbTests = await prisma.testCatalog.findMany({
      where: { id: { in: testRows.map((t) => t.id) } },
    });
    const byCode = new Map(dbTests.map((t) => [t.code, t.id]));

    // Prior Visit 2 (older: 2026-06-15) — SFA older visit
    await prisma.sample.create({
      data: {
        id: 'smp-live-prior-2',
        sampleNumber: 120500,
        patientId: patient.id,
        status: 'READY',
        createdAt: new Date('2026-06-15T09:00:00.000Z'),
        tests: {
          create: [
            { testId: byCode.get('SEM-ANAL')!, priceAtTime: 15000, resultValue: SFA_PRIOR_2, status: 'COMPLETED' },
          ],
        },
      },
    });

    // Prior Visit 1 (recent: 2026-09-12) — CBC + GUE(synonym) + GSE(synonym) + SFA(synonym)
    await prisma.sample.create({
      data: {
        id: 'smp-live-prior-1',
        sampleNumber: 121010,
        patientId: patient.id,
        status: 'READY',
        createdAt: new Date('2026-09-12T10:15:00.000Z'),
        tests: {
          create: [
            { testId: byCode.get('CBC')!, priceAtTime: 10000, resultValue: CBC_PRIOR, status: 'COMPLETED' },
            { testId: byCode.get('URINE-ROUTINE')!, priceAtTime: 5000, resultValue: GUE_PRIOR_RICH, status: 'COMPLETED' },
            { testId: byCode.get('STOOL-ROUTINE')!, priceAtTime: 5000, resultValue: GSE_PRIOR_RICH, status: 'COMPLETED' },
            { testId: byCode.get('SEM-ANAL')!, priceAtTime: 15000, resultValue: SFA_PRIOR_1, status: 'COMPLETED' },
          ],
        },
      },
    });

    // Current Visit (2026-12-19) — CBC + GUE + GSE + SFA
    await prisma.sample.create({
      data: {
        id: 'smp-live-current',
        sampleNumber: 121355,
        patientId: patient.id,
        status: 'READY',
        createdAt: new Date('2026-12-19T10:04:05.000Z'),
        tests: {
          create: [
            { testId: byCode.get('CBC')!, priceAtTime: 10000, resultValue: CBC_CURRENT, status: 'COMPLETED' },
            { testId: byCode.get('GUE')!, priceAtTime: 5000, resultValue: GUE_CURRENT_RICH, status: 'COMPLETED' },
            { testId: byCode.get('GSE')!, priceAtTime: 5000, resultValue: GSE_CURRENT_RICH, status: 'COMPLETED' },
            { testId: byCode.get('SFA')!, priceAtTime: 15000, resultValue: SFA_CURRENT, status: 'COMPLETED' },
          ],
        },
      },
    });

    // Current Visit with Cleared Crystals (tests that prior positive Crystals keeps row visible!)
    await prisma.sample.create({
      data: {
        id: 'smp-live-gue-cleared',
        sampleNumber: 121356,
        patientId: patient.id,
        status: 'READY',
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
        tests: {
          create: [
            { testId: byCode.get('GUE')!, priceAtTime: 5000, resultValue: GUE_CURRENT_CLEARED_CRYSTALS, status: 'COMPLETED' },
          ],
        },
      },
    });

    // Helper to fetch live production print HTML directly from GET /api/samples/[id]/print (matching puppeteerPdfGenerator)
    const fetchLivePrintHtml = async (sampleId: string, query = ''): Promise<string> => {
      const url = `http://127.0.0.1:8080/api/samples/${sampleId}/print?skipMarkPrinted=1${query ? `&${query}` : ''}`;
      const req = markInternalAuthorizedRequest(new Request(url, { method: 'GET' }));
      const res = await getPrintRoute(req, { params: Promise.resolve({ id: sampleId }) });
      assert.equal(res.status, 200, `GET /api/samples/${sampleId}/print failed with status ${res.status}`);
      return await res.text();
    };

    // Helper to audit ANY full HTML report in REAL Chromium DOM + REAL page.pdf()!
    const auditInLiveChromium = async (opts: {
      label: string;
      html: string;
      paperSize: 'A4' | 'A5';
      expectPriorGue?: boolean;
      expectPriorGse?: boolean;
      expectPriorSfaRows?: number;
      expectPriorCbc?: boolean;
      expectBwMode?: boolean;
      minCards?: number;
      maxCards?: number;
    }) => {
      const vw = opts.paperSize === 'A5' ? 620 : 860;
      const vh = opts.paperSize === 'A5' ? 900 : 1200;
      await page.setViewport({ width: vw, height: vh, deviceScaleFactor: 1 });
      await page.setContent(opts.html, { waitUntil: 'load' });
      await page.emulateMediaType('print');

      const metrics = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.report-card')) as HTMLElement[];
        const cardReports = cards.map((card, idx) => {
          const rect = card.getBoundingClientRect();
          const tables = Array.from(card.querySelectorAll('table')) as HTMLTableElement[];
          const tableIssues: string[] = [];
          const colAudits: Array<{
            kind: string;
            widthsPct: number[];
            priorHeaderText: string;
            priorHeaderHeight: number;
            priorHeaderClipped: boolean;
          }> = [];
          const paleCells: string[] = [];

          for (const tbl of tables) {
            if (tbl.scrollWidth > tbl.clientWidth + 2) {
              tableIssues.push(`Table horizontal overflow: scrollWidth=${tbl.scrollWidth} > clientWidth=${tbl.clientWidth}`);
            }
            const isGue = tbl.getAttribute('data-gue-table') === 'true';
            const isGse = tbl.getAttribute('data-gse-table') === 'true';
            if (isGue || isGse) {
              const ths = Array.from(tbl.querySelectorAll('thead th')) as HTMLElement[];
              const tblRect = tbl.getBoundingClientRect();
              const widthsPct = ths.map((th) =>
                tblRect.width > 0 ? Math.round((th.getBoundingClientRect().width / tblRect.width) * 1000) / 10 : 0
              );
              const priorTh = tbl.querySelector('th[data-gue-prior-header], th[data-gse-prior-header]') as HTMLElement | null;
              colAudits.push({
                kind: isGue ? 'GUE' : 'GSE',
                widthsPct,
                priorHeaderText: priorTh ? (priorTh.textContent || '').trim() : '',
                priorHeaderHeight: priorTh ? Math.round(priorTh.getBoundingClientRect().height) : 0,
                priorHeaderClipped: priorTh ? priorTh.scrollWidth > priorTh.clientWidth + 2 : false,
              });
            }

            // Check every cell for horizontal clipping & high-contrast dark styling on Normal Range / LR cells
            const tds = Array.from(tbl.querySelectorAll('tbody td')) as HTMLElement[];
            for (const td of tds) {
              if (td.scrollWidth > td.clientWidth + 2) {
                tableIssues.push(`Cell overflow in "${(td.textContent || '').trim().slice(0, 32)}": scrollW=${td.scrollWidth} > clientW=${td.clientWidth}`);
              }
              if (td.hasAttribute('data-gue-prior-cell') || td.hasAttribute('data-gse-prior-cell')) {
                const cs = window.getComputedStyle(td);
                const text = (td.textContent || '').trim();
                if (text !== '-' && cs.color === 'rgb(100, 116, 139)') {
                  paleCells.push(`Pale LR cell "${text}" color=${cs.color}`);
                }
                if (text !== '-' && Number(cs.fontWeight) < 700) {
                  paleCells.push(`Thin LR cell "${text}" weight=${cs.fontWeight}`);
                }
              }
            }
          }

          return {
            idx,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            clientWidth: card.clientWidth,
            scrollWidth: card.scrollWidth,
            clientHeight: card.clientHeight,
            scrollHeight: card.scrollHeight,
            tableIssues,
            colAudits,
            paleCells,
          };
        });

        const sfaHistoryEl = document.querySelector('[data-sfa-patient-history="true"]');
        const sfaHistoryRows = sfaHistoryEl ? sfaHistoryEl.querySelectorAll('tbody tr').length : 0;
        const cbcHistoryEl = document.querySelector('[data-cbc-patient-history="true"]');
        const guePriorTables = document.querySelectorAll('table[data-gue-prior-col="true"]').length;
        const gsePriorTables = document.querySelectorAll('table[data-gse-prior-col="true"]').length;

        return {
          cardCount: cards.length,
          cardReports,
          sfaHistoryRows,
          hasCbcHistory: Boolean(cbcHistoryEl),
          guePriorTables,
          gsePriorTables,
        };
      });

      const pdfBuffer = Buffer.from(
        await page.pdf({
          format: opts.paperSize,
          printBackground: true,
          preferCSSPageSize: true,
        })
      );
      const pdfPages = countPdfPages(pdfBuffer);

      assert.ok(metrics.cardCount >= 1, `[${opts.label}] Must render >= 1 .report-card`);
      if (opts.minCards !== undefined) {
        assert.ok(metrics.cardCount >= opts.minCards, `[${opts.label}] Expected >= ${opts.minCards} cards, got ${metrics.cardCount}`);
      }
      if (opts.maxCards !== undefined) {
        assert.ok(metrics.cardCount <= opts.maxCards, `[${opts.label}] Expected <= ${opts.maxCards} cards, got ${metrics.cardCount}`);
      }

      // 1:1 REAL PDF PAGE PARITY (proves zero unexpected vertical overflow pages!)
      assert.equal(
        pdfPages,
        metrics.cardCount,
        `[${opts.label}] Real Chromium PDF page count (${pdfPages}) MUST match rendered .report-card count (${metrics.cardCount})! Card heights: ${JSON.stringify(metrics.cardReports.map((c) => ({ h: c.height, sh: c.scrollHeight })))}`
      );

      // Zero horizontal overflow, zero clipped headers/cells, proportional column sizing, crisp contrast!
      for (const cr of metrics.cardReports) {
        assert.ok(
          cr.scrollWidth <= cr.clientWidth + 2,
          `[${opts.label}] Card #${cr.idx + 1} horizontal overflow: scrollWidth=${cr.scrollWidth} > clientWidth=${cr.clientWidth}`
        );
        assert.deepEqual(cr.tableIssues, [], `[${opts.label}] Card #${cr.idx + 1} table/cell layout issues: ${cr.tableIssues.join('; ')}`);
        assert.deepEqual(cr.paleCells, [], `[${opts.label}] Card #${cr.idx + 1} contrast issues: ${cr.paleCells.join('; ')}`);

        for (const ca of cr.colAudits) {
          if (ca.priorHeaderText) {
            assert.equal(ca.widthsPct.length, 4, `[${opts.label}] ${ca.kind} 4-col table must have 4 columns`);
            for (const pct of ca.widthsPct) {
              assert.ok(pct >= 18 && pct <= 35, `[${opts.label}] ${ca.kind} 4-col width ${pct}% out of balanced range [18%, 35%]: ${JSON.stringify(ca.widthsPct)}`);
            }
            assert.equal(ca.priorHeaderClipped, false, `[${opts.label}] ${ca.kind} LR header "${ca.priorHeaderText}" clipped!`);
            assert.ok(ca.priorHeaderHeight <= 42, `[${opts.label}] ${ca.kind} LR header wrapped/too tall (${ca.priorHeaderHeight}px)`);
          } else {
            assert.equal(ca.widthsPct.length, 3, `[${opts.label}] ${ca.kind} 3-col table must have 3 columns`);
            for (const pct of ca.widthsPct) {
              assert.ok(pct >= 24 && pct <= 42, `[${opts.label}] ${ca.kind} 3-col width ${pct}% out of balanced range: ${JSON.stringify(ca.widthsPct)}`);
            }
          }
        }
      }

      if (opts.expectPriorGue !== undefined) {
        assert.equal(metrics.guePriorTables > 0, opts.expectPriorGue, `[${opts.label}] G.U.E prior column presence mismatch`);
      }
      if (opts.expectPriorGse !== undefined) {
        assert.equal(metrics.gsePriorTables > 0, opts.expectPriorGse, `[${opts.label}] G.S.E prior column presence mismatch`);
      }
      if (opts.expectPriorSfaRows !== undefined) {
        assert.equal(metrics.sfaHistoryRows, opts.expectPriorSfaRows, `[${opts.label}] S.F.A history strip row count mismatch`);
      }
      if (opts.expectPriorCbc !== undefined) {
        assert.equal(metrics.hasCbcHistory, opts.expectPriorCbc, `[${opts.label}] CBC history strip presence mismatch`);
      }

      console.log(
        `  ✅ [Live Chromium] ${opts.label}: ${metrics.cardCount} card(s) === ${pdfPages} PDF page(s) | maxH=${Math.max(...metrics.cardReports.map((c) => c.height))}px | 0 overflow | cols=${JSON.stringify(
          metrics.cardReports.flatMap((c) => c.colAudits.map((a) => `${a.kind}:${a.widthsPct.join('/')}`))
        )}`
      );
      return metrics;
    };

    // -------------------------------------------------------------------------
    // 2. Live End-to-End SQLite Route + Chromium Audit: A4 Full Multi-Form Report (CBC + GUE + GSE + SFA)
    // -------------------------------------------------------------------------
    const fullA4Html = await fetchLivePrintHtml('smp-live-current', 'section=all');
    assert.ok(fullA4Html.includes('LR : 2026-09-12'), 'Live SQLite print must resolve synonym prior G.U.E & G.S.E date 2026-09-12');
    assert.ok(fullA4Html.includes('data-sfa-patient-history="true"'), 'Live SQLite print must resolve synonym prior S.F.A visits');
    assert.ok(fullA4Html.includes('2026-09-12') && fullA4Html.includes('2026-06-15'), 'S.F.A A4 history strip must show last 2 visits');
    assert.ok(!fullA4Html.includes('Consolas'), 'CBC Mindray 3-Part must not use thin Consolas font');
    await auditInLiveChromium({
      label: 'SQLite Full A4 (CBC + GUE + GSE + SFA Classic 2-Page with History)',
      html: fullA4Html,
      paperSize: 'A4',
      expectPriorGue: true,
      expectPriorGse: true,
      expectPriorSfaRows: 2,
      expectPriorCbc: true,
      minCards: 5,
      maxCards: 6,
    });

    // -------------------------------------------------------------------------
    // 3. Live End-to-End A5 Full Report (Tighter Width — 4-col LR + SFA 1-Row History + CBC 1-Row History)
    // -------------------------------------------------------------------------
    await updateSettingsSql({ paperSize: 'A5', specialFormFontSize: 13 });
    const fullA5Html = await fetchLivePrintHtml('smp-live-current', 'section=all&paper=A5');
    await auditInLiveChromium({
      label: 'SQLite Full A5 (CBC + GUE 4-col + GSE 4-col + SFA 1-row History)',
      html: fullA5Html,
      paperSize: 'A5',
      expectPriorGue: true,
      expectPriorGse: true,
      expectPriorSfaRows: 1,
      expectPriorCbc: true,
    });

    // -------------------------------------------------------------------------
    // 4. Stress Test: Large Font (16px) + Loose Line Spacing (125%) + BW_ARROWS + ADVANCED_3PAGE SFA (A4 & A5)
    // -------------------------------------------------------------------------
    await updateSettingsSql({
      paperSize: 'A4',
      specialFormFontSize: 16,
      specialFormLineSpacingPct: 125,
      printColorMode: 'BW_ARROWS',
      sfaReportTemplate: 'ADVANCED_3PAGE',
    });
    const stressA4BwHtml = await fetchLivePrintHtml('smp-live-current', 'section=all');
    assert.ok(!stressA4BwHtml.includes('color: #dc2626'), 'BW_ARROWS mode must not emit red #dc2626 text on GUE/GSE/SFA');
    await auditInLiveChromium({
      label: 'Stress A4 16px/125% BW_ARROWS + SFA ADVANCED_3PAGE (2 prior rows)',
      html: stressA4BwHtml,
      paperSize: 'A4',
      expectPriorGue: true,
      expectPriorGse: true,
      expectPriorSfaRows: 2,
      expectPriorCbc: true,
    });

    await updateSettingsSql({ paperSize: 'A5', specialFormFontSize: 13.5, specialFormLineSpacingPct: 105 });
    const stressA5BwHtml = await fetchLivePrintHtml('smp-live-current', 'section=all&paper=A5');
    await auditInLiveChromium({
      label: 'Stress A5 13.5px/105% BW_ARROWS + SFA ADVANCED_3PAGE (1 prior row)',
      html: stressA5BwHtml,
      paperSize: 'A5',
      expectPriorGue: true,
      expectPriorGse: true,
      expectPriorSfaRows: 1,
      expectPriorCbc: true,
    });

    // Extreme A5 16px/125% stress on G.U.E & G.S.E 4-col tables (proves wrapped-line pagination on narrow A5)
    await updateSettingsSql({ paperSize: 'A5', specialFormFontSize: 16, specialFormLineSpacingPct: 125 });
    const extremeA5GueHtml = await fetchLivePrintHtml('smp-live-current', 'section=gue&paper=A5');
    await auditInLiveChromium({
      label: 'Extreme Stress A5 16px/125% G.U.E 4-col (LR : 2026-09-12)',
      html: extremeA5GueHtml,
      paperSize: 'A5',
      expectPriorGue: true,
    });
    const extremeA5GseHtml = await fetchLivePrintHtml('smp-live-current', 'section=gse&paper=A5');
    await auditInLiveChromium({
      label: 'Extreme Stress A5 16px/125% G.S.E 4-col (LR : 2026-09-12)',
      html: extremeA5GseHtml,
      paperSize: 'A5',
      expectPriorGse: true,
    });

    // -------------------------------------------------------------------------
    // 5. Opt-Out Guard: showPreviousResults=false MUST hide LR columns & SFA/CBC history strips (3-col fallback)
    // -------------------------------------------------------------------------
    await updateSettingsSql({
      paperSize: 'A4',
      specialFormFontSize: 14,
      specialFormLineSpacingPct: 100,
      printColorMode: 'COLOR',
      sfaReportTemplate: 'CLASSIC_2PAGE',
      showPreviousResults: false,
    });
    const optOutHtml = await fetchLivePrintHtml('smp-live-current', 'section=all');
    assert.ok(!optOutHtml.includes('LR : '), 'showPreviousResults=false must completely omit LR columns');
    assert.ok(!optOutHtml.includes('data-sfa-patient-history="true"'), 'showPreviousResults=false must hide SFA history strip');
    assert.ok(!optOutHtml.includes('data-cbc-patient-history="true"'), 'showPreviousResults=false must hide CBC history strip');
    await auditInLiveChromium({
      label: 'Opt-Out A4 (showPreviousResults=false -> 3-col GUE & GSE, 0 history strips)',
      html: optOutHtml,
      paperSize: 'A4',
      expectPriorGue: false,
      expectPriorGse: false,
      expectPriorSfaRows: 0,
      expectPriorCbc: false,
      minCards: 5,
      maxCards: 5,
    });

    // -------------------------------------------------------------------------
    // 6. Prior Positive Finding Preserves Nil Row (G.U.E Crystals cleared from prior visit)
    // -------------------------------------------------------------------------
    await updateSettingsSql({ showPreviousResults: true });
    const clearedGueHtml = await fetchLivePrintHtml('smp-live-gue-cleared', 'section=all');
    assert.ok(clearedGueHtml.includes('data-gue-prior-col="true"'), 'Cleared GUE follow-up must display LR column');
    assert.ok(clearedGueHtml.includes('Crystals'), 'Crystals row must remain visible when prior visit had crystals even if current is Nil');
    assert.ok(clearedGueHtml.includes('Amorphous urates'), 'LR cell must display prior visit crystals finding');
    await auditInLiveChromium({
      label: 'G.U.E Follow-Up Cleared Crystals A4 (Nil vs prior positive)',
      html: clearedGueHtml,
      paperSize: 'A4',
      expectPriorGue: true,
      minCards: 1,
      maxCards: 1,
    });

    // -------------------------------------------------------------------------
    // 7. XSS Escaping & Per-Test includePrevious=false Guard on G.U.E, G.S.E & S.F.A
    // -------------------------------------------------------------------------
    const xssPayloadParams: any = {
      sample: {
        id: 'smp-xss-cur',
        sampleNumber: 9999,
        patientId: 'pat-xss',
        createdAt: '2026-12-19T09:00:00.000Z',
        patient: { id: 'pat-xss', name: 'Test Patient', age: 30, gender: 'MALE' },
        tests: [
          {
            id: 'st-gue-xss',
            testId: 't-gue',
            test: { id: 't-gue', code: 'GUE', name: 'General Urine Examination' },
            resultValue: GUE_CURRENT_RICH,
            previousValue: '[GENERAL URINE EXAMINATION (G.U.E)]\nPHYSICAL: Color: <script>alert("gue")</script>\nCHEMICAL: Protein: Nil\nMICROSCOPIC: Pus: 1-2 /HPF',
            previousDate: '2026-09-01<img src=x onerror=alert(1)>',
          },
          {
            id: 'st-gse-xss',
            testId: 't-gse',
            test: { id: 't-gse', code: 'GSE', name: 'General Stool Examination' },
            resultValue: GSE_CURRENT_RICH,
            previousValue: '[GENERAL STOOL EXAMINATION (G.S.E)]\nPHYSICAL: Color: <script>alert("gse")</script> | Consistency: Soft\nPH: 6.5\nMICROSCOPIC: Pus Cells: 1-2 /HPF\nPARASITOLOGY: <svg onload=alert(2)>',
            previousDate: '2026-09-02<b>bad</b>',
          },
          {
            id: 'st-sfa-xss',
            testId: 't-sfa',
            test: { id: 't-sfa', code: 'SFA', name: 'Seminal Fluid Analysis' },
            resultValue: SFA_CURRENT,
            previousValue: serializeSemen({ ...DEFAULT_SEMEN_DATA, volume: '2.0<script>alert("sfa")</script>', concentration: '20' }),
            previousDate: '2026-09-03<img src=x onerror=alert(3)>',
          },
        ],
      },
      store: { samples: [], specialties: [], testGroups: [] },
      settings: { paperSize: 'A4', showPreviousResults: true, specialFormFontSize: 14, specialFormLineSpacingPct: 100 },
      sectionParam: 'all',
      template: 'CLASSIC',
      primaryCol: '#005691',
      textColor: '#0f172a',
      borderColor: '#cbd5e1',
      headerBgColor: '#005691',
      headerTextColor: '#ffffff',
      testNameFontSize: 12,
      resultValueFontSize: 12,
      unitFontSize: 11,
      refRangeFontSize: 11,
      specialFormFontSize: 14,
      resultValueFontWeight: 'bold',
      customCellPadding: '6px 10px',
      tableRowBorders: true,
      tableZebraStriping: true,
      visibleColumns: [],
      groupByCategory: true,
      paperSize: 'A4',
      containerClass: 'report-card',
      renderWatermark: () => '',
      renderFooter: () => '<footer>Verified</footer>',
      safePatientName: 'Test Patient',
      safeDoctorName: 'Self',
      safeLabName: 'Lab',
      safeFooter: 'Verified',
      clinicalAge: '30 Years',
      patient: { id: 'pat-xss', name: 'Test Patient', age: 30, gender: 'MALE' },
      doctor: { name: 'Self' },
      headerParams: { settings: {}, safeLabName: 'Lab', safeLabSubtitle: '', safeAddress: '', safePhone: '', safeDocName: '', safeDocTitle: '', safeLicense: '', paperSize: 'A4' },
      patientBoxParams: { showPatientBox: true, safePatientName: 'Test Patient', safeDoctorName: 'Self', clinicalAge: '30 Years', gender: 'Male', sampleNumber: 9999, primaryCol: '#005691', createdAt: '2026-12-19', paperSize: 'A4' },
      generateHistogramSvg,
    };

    const xssRendered = renderPrintBodyPages(xssPayloadParams).join('\n');
    assert.ok(!xssRendered.includes('<script>alert('), 'Prior GUE/GSE/SFA values must escape <script> tags');
    assert.ok(!xssRendered.includes('<img src=x onerror='), 'Prior dates must escape <img> XSS payloads');
    assert.ok(!xssRendered.includes('<svg onload='), 'Prior parasites must escape <svg> XSS payloads');

    // Per-test includePrevious=false opt-out
    xssPayloadParams.sample.tests.forEach((t: any) => {
      t.includePrevious = false;
    });
    const perTestOptOut = renderPrintBodyPages(xssPayloadParams).join('\n');
    assert.ok(!perTestOptOut.includes('data-gue-prior-col="true"'), 'Per-test includePrevious=false must hide GUE LR column');
    assert.ok(!perTestOptOut.includes('data-gse-prior-col="true"'), 'Per-test includePrevious=false must hide GSE LR column');
    assert.ok(!perTestOptOut.includes('data-sfa-patient-history="true"'), 'Per-test includePrevious=false must hide SFA history strip');
    console.log('  ✅ [Security & Opt-Out] XSS escaping + per-test includePrevious=false verified across G.U.E, G.S.E & S.F.A');

    console.log('🎉 ALL LIVE CHROMIUM DOM, FIELD-SIZING, REAL PDF PAGE-PARITY & SQLITE HISTORY AUDITS PASSED!');
  } finally {
    await page.close().catch(() => {});
    await closeSharedBrowser().catch(() => {});
    await shutdownDbCleanly().catch(() => {});
    if (ownsTempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

run().catch((err) => {
  console.error('❌ Live Chromium DOM & History Audit failed:', err);
  process.exit(1);
});
