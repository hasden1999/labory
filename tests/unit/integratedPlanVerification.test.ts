/**
 * Integrated Plan Verification Suite (Isolated Synthetic Data Only)
 * Verifies Items 1-7 and Experience Areas (Designer Diff, Draft Isolation,
 * Onboarding Checklist, Role-Based Isolated Training, Upgrade Defaults).
 */

import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  groupTests,
  partitionSampleTestsToTubes,
} from '@lab-manager/domain';
import {
  resolveDisplayCategorySection,
  matchesLegacySectionSearch,
  UNRESOLVED_RENAL_ELECTROLYTE_CODES,
} from '../../apps/web/src/lib/sectionDisplay';
import {
  assessSpecialFormOverflowRisk,
  computeDesignerSettingsDiff,
  createInitialSnapshot,
  type DesignerSnapshot,
} from '../../apps/web/src/components/workspace/designer/designerState';
import { DEFAULT_LAB_PROFILE } from '../../apps/web/src/components/LabContext';
import {
  buildIsolatedTrainingPreviewHtml,
  buildTrainingStorageKey,
  evaluateOnboardingChecklist,
  getTrainingStepsForRole,
  SYNTHETIC_TRAINING_VISIT,
} from '../../apps/web/src/lib/isolatedTraining';
import {
  readPrintColorMode,
  readReceiptDisplayMode,
  readRefRangeFontWeight,
  readSpecialFormLineSpacingPct,
  readUnitFontWeight,
} from '../../apps/web/src/lib/printDesignExtensions';

const ROOT = path.resolve(__dirname, '..', '..');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-integrated-plan-'));
const TMP_DB = path.join(TMP_DIR, 'lab.db');
const dbUrl = prepareSqliteFixture(TMP_DB);
process.env.DATABASE_URL = dbUrl;
process.env.LABRYO_DATA_DIR = TMP_DIR;
process.env.LABRYO_FORCE_SQLITE_TESTS = '1';
delete process.env.LAB_LAN_CLIENT_MODE;
delete process.env.LAB_DISABLE_DB_LOCK;
delete process.env.NEXT_PHASE;

{
  const prismaCli = require.resolve('prisma/build/index.js');
  const schemaPath = path.join(ROOT, 'apps', 'web', 'prisma', 'schema.prisma');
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

async function main() {
  console.log('▶ Running Integrated Plan Verification Suite (isolated synthetic SQLite)...');

  // ---------------------------------------------------------------------------
  // Item 1 & Item 2: Hormones Unification + Renal/Electrolytes Split + 5 Unresolved + Manual Preservation
  // ---------------------------------------------------------------------------
  {
    const syntheticTests = [
      { id: 't-tsh', code: 'TSH', name: 'TSH', category: 'Thyroid & Hormones' },
      { id: 't-amh', code: 'AMH', name: 'AMH', category: 'Hormones' },
      { id: 't-urea', code: 'UREA', name: 'Blood Urea', category: 'Clinical Chemistry & Diabetes' },
      { id: 't-creat', code: 'CREAT', name: 'Serum Creatinine', category: 'Clinical Chemistry & Diabetes' },
      { id: 't-uric', code: 'URIC', name: 'Serum Uric Acid', category: 'Renal Function & Electrolytes' },
      { id: 't-na', code: 'NA', name: 'Serum Sodium', category: 'Clinical Chemistry & Diabetes' },
      { id: 't-k', code: 'K', name: 'Serum Potassium', category: 'Clinical Chemistry & Diabetes' },
      { id: 't-osm', code: 'OSM', name: 'Serum Osmolality', category: 'Renal Function & Electrolytes' },
      // 5 unresolved tests MUST stay in their existing classification
      { id: 't-ag-corr', code: 'AG-CORR', name: 'Albumin-Corrected Anion Gap', category: 'Renal Function & Electrolytes' },
      { id: 't-trp', code: 'TRP', name: 'Tubular Reabsorption of Phosphate', category: 'Renal Function & Electrolytes' },
      { id: 't-dgap', code: 'DELTA-GAP', name: 'Delta Gap', category: 'Renal Function & Electrolytes' },
      { id: 't-dratio', code: 'DELTA-RATIO', name: 'Delta-Delta Ratio', category: 'Renal Function & Electrolytes' },
      { id: 't-ton', code: 'TONICITY', name: 'Effective Serum Osmolality', category: 'Renal Function & Electrolytes' },
      // Manual lab customization MUST be preserved verbatim
      { id: 't-custom-manual', code: 'MY-CUSTOM', name: 'Custom Lab Test', category: 'Thyroid & Hormones', categoryUserEdited: true },
    ];

    const grouped = groupTests(syntheticTests, 'category');
    const sectionNames = grouped.sections.map((s) => s.nameEn);

    // Item 1: Single Hormones section for non-user-edited Thyroid & Hormones + Hormones
    const hormonesSec = grouped.sections.find((s) => s.nameEn === 'Hormones');
    assert.ok(hormonesSec, 'Must have unified Hormones section');
    assert.deepEqual(
      hormonesSec.allTests.map((t) => t.code).sort(),
      ['AMH', 'TSH'],
      'Both Thyroid & Hormones and Hormones default tests unify into Hormones'
    );
    assert.equal(matchesLegacySectionSearch(syntheticTests[0], 'Thyroid & Hormones'), true, 'Legacy search must still match');
    assert.equal(matchesLegacySectionSearch(syntheticTests[0], 'الغدة الدرقية'), true, 'Legacy Arabic search must still match');

    // Item 2: Separate Renal Function & Electrolytes
    const renalSec = grouped.sections.find((s) => s.nameEn === 'Renal Function');
    const elecSec = grouped.sections.find((s) => s.nameEn === 'Electrolytes');
    assert.ok(renalSec, 'Must have separate Renal Function section');
    assert.ok(elecSec, 'Must have separate Electrolytes section');
    assert.deepEqual(renalSec.allTests.map((t) => t.code).sort(), ['CREAT', 'UREA', 'URIC']);
    assert.deepEqual(elecSec.allTests.map((t) => t.code).sort(), ['K', 'NA', 'OSM']);

    // 5 unresolved tests preserved in existing classification
    const unresolvedSec = grouped.sections.find((s) => s.nameEn === 'Renal Function & Electrolytes');
    assert.ok(unresolvedSec, '5 unresolved tests must remain visible in existing classification');
    assert.deepEqual(
      unresolvedSec.allTests.map((t) => t.code).sort(),
      Array.from(UNRESOLVED_RENAL_ELECTROLYTE_CODES).sort()
    );

    // Manual override preserved verbatim
    assert.equal(resolveDisplayCategorySection(syntheticTests[syntheticTests.length - 1]), 'Thyroid & Hormones');
    assert.ok(sectionNames.includes('Thyroid & Hormones'), 'User-edited section must remain intact');

    // Zero duplicate or dropped tests
    const flattenedIds = grouped.sections.flatMap((s) => s.allTests.map((t) => t.id));
    assert.equal(flattenedIds.length, syntheticTests.length, 'Every test must appear exactly once');
    assert.equal(new Set(flattenedIds).size, syntheticTests.length, 'No duplicate test IDs allowed');

    // Tube barcode grouping unchanged
    const tubesBefore = partitionSampleTestsToTubes(syntheticTests.slice(0, 6) as any, {
      tubeGroupingMode: 'UNIFIED_BY_TUBE',
      splitHormonesTube: false,
      mergeSerumCompatibleIntoGel: true,
    });
    assert.equal(tubesBefore.length, 1, 'Serum tests remain unified in 1 SST tube regardless of visual section split');
    console.log('   ✅ Items 1 & 2 passed (Hormones unified, Renal/Electrolytes split, 5 unresolved & manual overrides preserved, tubes unchanged)');
  }

  // ---------------------------------------------------------------------------
  // Designer Diff & Draft Isolation (Experience Areas 1 & 2)
  // ---------------------------------------------------------------------------
  {
    const base: DesignerSnapshot = createInitialSnapshot(DEFAULT_LAB_PROFILE);
    const draft: DesignerSnapshot = {
      ...base,
      paperSize: 'A5',
      printColorMode: 'BW_ARROWS',
      receiptDisplayMode: 'TOTAL_ONLY',
      specialFormFontSize: 16,
      specialFormLineSpacingPct: 120,
      unitFontWeight: base.unitFontWeight === 'bold' ? 'normal' : 'bold',
      refRangeFontWeight: base.refRangeFontWeight === 'bold' ? 'normal' : 'bold',
      // Security key modified too — MUST NOT appear in appearance diff!
      enableWatermark: !base.enableWatermark,
    };

    const appearanceDiff = computeDesignerSettingsDiff(base, draft, 'appearance');
    assert.ok(appearanceDiff.changedKeys.includes('paperSize'));
    assert.ok(appearanceDiff.changedKeys.includes('printColorMode'));
    assert.ok(appearanceDiff.changedKeys.includes('receiptDisplayMode'));
    assert.ok(appearanceDiff.changedKeys.includes('specialFormFontSize'));
    assert.ok(appearanceDiff.changedKeys.includes('specialFormLineSpacingPct'));
    assert.ok(appearanceDiff.changedKeys.includes('unitFontWeight'));
    assert.ok(appearanceDiff.changedKeys.includes('refRangeFontWeight'));
    assert.ok(!appearanceDiff.changedKeys.includes('enableWatermark'), 'Security keys must be isolated from appearance draft');
    assert.ok(!appearanceDiff.changedKeys.includes('labName'), 'Unmodified fields must NOT be sent in patch');

    const securityDiff = computeDesignerSettingsDiff(base, draft, 'security');
    assert.deepEqual(securityDiff.changedKeys, ['enableWatermark']);
    console.log('   ✅ Designer minimal diff & appearance/security isolation passed');
  }

  // ---------------------------------------------------------------------------
  // Role-Based Isolated Training & Onboarding Checklist (Experience Areas 3, 4, 5)
  // ---------------------------------------------------------------------------
  {
    const roles = ['OWNER', 'PATHOLOGIST', 'TECHNICIAN', 'RECEPTION', 'ACCOUNTANT'] as const;
    for (const role of roles) {
      const steps = getTrainingStepsForRole(role);
      assert.ok(steps.length >= 1, `Role ${role} must have role-specific training steps`);
      assert.ok(steps.every((s) => s.role === role), `All steps for ${role} must match role`);
    }

    // Two different accounts on the same device get distinct PII-free keys
    const keyUserA = buildTrainingStorageKey({ labIdentifier: 'Lab Alpha', userId: 'usr-1', authMode: 'MULTI_USER' });
    const keyUserB = buildTrainingStorageKey({ labIdentifier: 'Lab Alpha', userId: 'usr-2', authMode: 'MULTI_USER' });
    const keySingle = buildTrainingStorageKey({ labIdentifier: 'Lab Alpha', userId: null, authMode: 'SINGLE_USER' });
    assert.notEqual(keyUserA, keyUserB, 'Two accounts on same device must have separate training progress keys');
    assert.notEqual(keyUserA, keySingle);
    assert.ok(!keyUserA.includes('Lab Alpha') && !keyUserA.includes('usr-1'), 'Key must not contain raw lab/user PII');

    // Training previews carry watermark and synthetic values only
    const reportHtml = buildIsolatedTrainingPreviewHtml('report', { bwArrows: true });
    assert.ok(reportHtml.includes('تدريب — معاينة فقط'), 'Training report must carry training watermark');
    assert.ok(reportHtml.includes('↑') && reportHtml.includes('↓'), 'Training report must demonstrate arrows');
    const receiptHtml = buildIsolatedTrainingPreviewHtml('receipt', { receiptMode: 'TOTAL_ONLY' });
    assert.ok(receiptHtml.includes('تدريب — معاينة فقط'));
    assert.ok(receiptHtml.includes('28,000'), 'Training receipt must show net after discount (28,000)');
    assert.ok(!receiptHtml.includes('Thyroid Stimulating Hormone'), 'Total-only training receipt must omit test details');
    assert.equal(SYNTHETIC_TRAINING_VISIT.isTraining, true);

    const checklist = evaluateOnboardingChecklist({ labName: 'Demo Lab', phone: '0770', isConfigured: true, headerStyle: 'default' }, ['prices']);
    assert.equal(checklist.find((i) => i.id === 'identity')?.done, true);
    assert.equal(checklist.find((i) => i.id === 'prices')?.done, true);
    assert.equal(checklist.find((i) => i.id === 'test_print')?.done, false);
    console.log('   ✅ Role-based isolated training & onboarding checklist passed');
  }

  // ---------------------------------------------------------------------------
  // End-to-End Isolated SQLite Verification of Items 3, 4, 5, 6, 7
  // ---------------------------------------------------------------------------
  const { initDbWAL, prisma } = await import('../../apps/web/src/lib/prisma');
  const { ensureSqliteCatalogSynced } = await import('../../apps/web/src/lib/sqliteSync');
  const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
  const { createSampleSql, saveSampleResultsSql } = await import('../../apps/web/src/lib/repos/sampleRepo');
  const { getSettingsSql, updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
  const { GET: printGet } = await import('../../apps/web/src/app/api/samples/[id]/print/route');
  const { GET: receiptGet } = await import('../../apps/web/src/app/api/samples/[id]/receipt/route');
  const { POST: previewPost } = await import('../../apps/web/src/app/api/templates/preview/route');

  try {
    await initDbWAL();
    await ensureSqliteCatalogSynced(prisma);

    // Upgrade compatibility defaults check (via internal extendedJson readers — LabSettings unchanged)
    const initialSettings = await getSettingsSql();
    assert.equal(readPrintColorMode(initialSettings), 'COLOR', 'Default printColorMode must be COLOR');
    assert.equal(readReceiptDisplayMode(initialSettings), 'DETAILED', 'Default receiptDisplayMode must be DETAILED');
    assert.equal(readSpecialFormLineSpacingPct(initialSettings), 100, 'Default specialFormLineSpacingPct must be 100');
    assert.equal(readUnitFontWeight(initialSettings), 'bold', 'Default unitFontWeight must be bold');
    assert.equal(readRefRangeFontWeight(initialSettings), 'bold', 'Default refRangeFontWeight must be bold');

    // Create synthetic patient & sample with partial discount + partial payment
    const patient = await createPatientSql({
      name: 'Synthetic Test Patient',
      age: 34,
      gender: 'MALE',
      phone: '07700000001',
    });

    const sample = await createSampleSql({
      patientId: patient.id,
      testIds: ['t-tsh', 't-urea', 't-k', 't-hpylori-ab'],
      priceTotal: 30000,
      discount: 2000,
      paidAmount: 10000, // partial payment (remaining debt 18,000, net after discount = 28,000)
    } as any);

    const sampleTestsMap = new Map((sample.tests || []).map((st: any) => [st.testId, st.id]));
    await saveSampleResultsSql(sample.id, {
      tests: [
        { id: sampleTestsMap.get('t-tsh')!, resultValue: '8.5' },   // High -> ↑
        { id: sampleTestsMap.get('t-urea')!, resultValue: '30' },   // Normal -> no arrow
        { id: sampleTestsMap.get('t-k')!, resultValue: '2.9' },     // Low -> ↓
        { id: sampleTestsMap.get('t-hpylori-ab')!, resultValue: 'Positive' }, // Non-directional abnormal -> NO invented ↑ in BW_ARROWS!
      ],
      markReady: true,
    });

    // Item 5: Receipt DETAILED vs TOTAL_ONLY
    const detailedRes = await receiptGet(new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/receipt`), {
      params: Promise.resolve({ id: sample.id }),
    });
    assert.equal(detailedRes.status, 200);
    const detailedHtml = await detailedRes.text();
    assert.ok(detailedHtml.includes('<table class="analysis-table">'), 'DETAILED receipt must render analysis-table');
    assert.ok(detailedHtml.includes('28,000'), 'DETAILED receipt must show net 28,000');
    assert.ok(detailedHtml.includes('30,000'), 'DETAILED receipt must show gross 30,000');

    await updateSettingsSql({ receiptDisplayMode: 'TOTAL_ONLY' });
    const totalOnlyRes = await receiptGet(new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/receipt`), {
      params: Promise.resolve({ id: sample.id }),
    });
    assert.equal(totalOnlyRes.status, 200);
    const totalOnlyHtml = await totalOnlyRes.text();
    assert.ok(!totalOnlyHtml.includes('<table class="analysis-table">'), 'TOTAL_ONLY receipt must NOT render analysis-table at all');
    assert.ok(!totalOnlyHtml.includes('ANALYSIS TYPE'), 'TOTAL_ONLY receipt must NOT include table headers');
    assert.ok(!totalOnlyHtml.includes('Blood Urea'), 'TOTAL_ONLY receipt must NOT include test names anywhere in HTML');
    assert.ok(totalOnlyHtml.includes('28,000'), 'TOTAL_ONLY receipt must show net after discount 28,000 despite partial payment 10,000');
    assert.ok(!totalOnlyHtml.includes('30,000'), 'TOTAL_ONLY receipt must NOT show intermediate gross amount');
    assert.ok(totalOnlyHtml.includes('<svg'), 'TOTAL_ONLY receipt must keep QR SVG unchanged');

    // Items 3, 4, 7: Print route with BW_ARROWS + groupByCategory + unit/refRange bold weights
    await updateSettingsSql({
      groupByCategory: true,
      groupingStyle: 'category',
      printColorMode: 'BW_ARROWS',
      unitFontWeight: 'bold',
      refRangeFontWeight: 'bold',
    });

    const bwPrintRes = await printGet(
      new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/print?force=true&paperSize=A4`),
      { params: Promise.resolve({ id: sample.id }) }
    );
    assert.equal(bwPrintRes.status, 200);
    const bwPrintHtml = await bwPrintRes.text();
    assert.ok(bwPrintHtml.includes('Hormones'), 'Print must show unified Hormones header');
    assert.ok(bwPrintHtml.includes('Renal Function'), 'Print must show separated Renal Function header');
    assert.ok(bwPrintHtml.includes('Electrolytes'), 'Print must show separated Electrolytes header');
    assert.ok(!bwPrintHtml.includes('🏥') && !bwPrintHtml.includes('📁') && !bwPrintHtml.includes('📂'), 'Item 3: Zero section emojis in print headers');
    assert.ok(!bwPrintHtml.includes('(Continued)'), 'Item 3: Zero (Continued) extra text in headers');
    assert.ok(bwPrintHtml.includes('bw-abnormal-emphasis'), 'Item 4: Non-directional abnormal uses emphasis without inventing arrow');
    assert.ok(bwPrintHtml.includes('↑') && bwPrintHtml.includes('↓'), 'Item 4: Directional High/Low arrows rendered');
    assert.ok(bwPrintHtml.includes('color: #000000 !important'), 'Item 4: BW_ARROWS enforces pure black output');

    // Restore COLOR mode and verify original colors return cleanly
    await updateSettingsSql({ printColorMode: 'COLOR' });
    const colorPrintRes = await printGet(
      new Request(`http://127.0.0.1:8080/api/samples/${sample.id}/print?force=true&paperSize=A4`),
      { params: Promise.resolve({ id: sample.id }) }
    );
    const colorPrintHtml = await colorPrintRes.text();
    assert.ok(!colorPrintHtml.includes('Item 4: Pure Black-and-White'), 'Switching back to COLOR restores original theme');

    // Item 6 + Review Item 1 & 2: Preview route with G.U.E special form font size & spacing on A4/A5
    // Verify qualitative Trace / + have ZERO ↑ arrow in BW_ARROWS, while numeric Pus Cells retains ↑
    const previewRes = await previewPost(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: 'urinalysis',
          settings: {
            paperSize: 'A5',
            specialFormFontSize: 16,
            specialFormLineSpacingPct: 130,
            printColorMode: 'BW_ARROWS',
          },
        }),
      }) as any
    );
    assert.equal(previewRes.status, 200);
    const previewJson = await previewRes.json();
    assert.ok(previewJson.html.includes('font-size: 16px'), 'Item 6: specialFormFontSize=16px must be respected on A5 without silent shrink');
    assert.ok(previewJson.html.includes('line-height: 1.72'), 'Item 6: specialFormLineSpacingPct=130% must scale line-height');

    // Review Item 1: Check actual row HTML for Trace and + in BW_ARROWS — ZERO ↑ beside qualitative values!
    const traceRowMatch = previewJson.html.match(/<tr[^>]*>[\s\S]*?Protein[\s\S]*?<\/tr>/i);
    assert.ok(traceRowMatch, 'G.U.E preview must contain Protein row');
    assert.ok(traceRowMatch[0].includes('Trace'), 'Protein row must show Trace');
    assert.ok(!traceRowMatch[0].includes('↑') && !traceRowMatch[0].includes('↓'), 'BW_ARROWS: qualitative Protein Trace must NOT show ↑/↓ arrow');
    assert.ok(traceRowMatch[0].includes('bw-abnormal-emphasis'), 'BW_ARROWS: qualitative Protein Trace must use text emphasis');

    const leukRowMatch = previewJson.html.match(/<tr[^>]*>[\s\S]*?Leukocyte[\s\S]*?<\/tr>/i);
    assert.ok(leukRowMatch, 'G.U.E preview must contain Leukocytes row');
    assert.ok(!leukRowMatch[0].includes('↑') && !leukRowMatch[0].includes('↓'), 'BW_ARROWS: qualitative Leukocytes + must NOT show ↑/↓ arrow');

    const pusRowMatch = previewJson.html.match(/<tr[^>]*>[\s\S]*?Pus Cells[\s\S]*?<\/tr>/i);
    assert.ok(pusRowMatch, 'G.U.E preview must contain Pus Cells row');
    assert.ok(pusRowMatch[0].includes('↑'), 'BW_ARROWS: numeric elevated Pus Cells must retain ↑ arrow');

    // Review Item 2: Verify A4 & A5 at 18px + 150% paginate cleanly (pageCount > 1) and trigger block warning
    const a4MaxRes = await previewPost(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: 'urinalysis',
          settings: { paperSize: 'A4', specialFormFontSize: 18, specialFormLineSpacingPct: 150, printColorMode: 'BW_ARROWS' },
        }),
      }) as any
    );
    const a4MaxJson = await a4MaxRes.json();
    assert.ok(a4MaxJson.pageCount >= 2, `A4 at 18px/150% must paginate cleanly into >=2 pages, got ${a4MaxJson.pageCount}`);
    assert.equal(
      assessSpecialFormOverflowRisk({ paperSize: 'A4', specialFormFontSize: 18, specialFormLineSpacingPct: 150, previewPageCount: a4MaxJson.pageCount, simulationMode: 'urinalysis' }).level,
      'block'
    );

    const a5MaxRes = await previewPost(
      new Request('http://127.0.0.1:8080/api/templates/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: 'urinalysis',
          settings: { paperSize: 'A5', specialFormFontSize: 18, specialFormLineSpacingPct: 150, printColorMode: 'BW_ARROWS' },
        }),
      }) as any
    );
    const a5MaxJson = await a5MaxRes.json();
    assert.ok(a5MaxJson.pageCount >= 2, `A5 at 18px/150% must paginate cleanly into >=2 pages, got ${a5MaxJson.pageCount}`);
    assert.equal(
      assessSpecialFormOverflowRisk({ paperSize: 'A5', specialFormFontSize: 18, specialFormLineSpacingPct: 150, previewPageCount: a5MaxJson.pageCount, simulationMode: 'urinalysis' }).level,
      'block'
    );

    console.log('   ✅ Items 3, 4, 5, 6, 7 end-to-end isolated SQLite verification passed');
  } finally {
    await prisma.$disconnect().catch(() => {});
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {}
  }

  console.log('✅ ALL Integrated Plan Verification checks passed!');
}

main().catch((err) => {
  console.error('❌ Integrated Plan Verification FAILED:', err);
  process.exit(1);
});
