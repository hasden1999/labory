import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';
import {
  INITIAL_TESTS_CATALOG,
  HORMONE_ASSAY_PRESETS,
  detectHormonePresetKey,
} from '../../packages/data/src/index';
import {
  classifyResultRange,
  resolveDynamicReferenceRange,
  computeAllDerivedTests,
  encodeConditionMetaInNote,
  parseConditionMetaFromNote,
  stripAllInternalRangeNoteTags,
  suggestMenstrualPhaseFromCycleDay,
  suggestTrimesterFromGestationalWeeks,
  parseSampleClinicalContext,
  serializeSampleClinicalContext,
  formatClinicalContextForReport,
  detectRelevantClinicalContextNeeds,
} from '../../packages/domain/src/index';
import { renderPrintBodyPages, type PrintBodyParams } from '../../apps/web/src/app/api/samples/[id]/print/PrintBody';

const ROOT = path.resolve(__dirname, '..', '..');
const byId = new Map(INITIAL_TESTS_CATALOG.map((t) => [t.id, t]));

function pushSchemaToTempDb(dbPath: string): void {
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

function makePrintParams(sample: any, settingsOverride: Record<string, any> = {}): PrintBodyParams {
  const settings = {
    paperSize: 'A4',
    labName: 'Clinical Endocrine QA Lab',
    groupingStyle: 'category',
    printRangeScope: 'ALL',
    tableRowSpacing: 'COMFORTABLE',
    topMarginMm: 15,
    bottomMarginMm: 15,
    showRangeBar: true,
    ...settingsOverride,
  };
  return {
    sample,
    store: { samples: [], specialties: [], testGroups: [] },
    settings,
    sectionParam: 'all',
    template: 'CLASSIC',
    primaryCol: '#0f766e',
    textColor: '#0f172a',
    borderColor: '#cbd5e1',
    headerBgColor: '#0f766e',
    headerTextColor: '#ffffff',
    testNameFontSize: 12,
    resultValueFontSize: 12,
    unitFontSize: 11,
    refRangeFontSize: 11,
    specialFormFontSize: 12,
    testNameFontWeight: 'bold',
    resultValueFontWeight: 'bold',
    customCellPadding: '7px 10px',
    tableRowBorders: true,
    tableZebraStriping: false,
    visibleColumns: [
      { id: 'testName', label: 'Investigation', visible: true, align: 'left' },
      { id: 'result', label: 'Result', visible: true, align: 'center' },
      { id: 'unit', label: 'Unit', visible: true, align: 'center' },
      { id: 'refRange', label: 'Reference Range', visible: true, align: 'left' },
    ],
    groupByCategory: true,
    paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    containerClass: 'report-card',
    renderWatermark: () => '',
    renderFooter: () => '<div class="test-footer">Verified Footer</div>',
    safePatientName: sample.patient?.name || 'Patient',
    safeDoctorName: 'Dr. QA',
    safeLabName: settings.labName,
    safeFooter: 'Verified Footer',
    clinicalAge: `${sample.patient?.age ?? 28} Y`,
    patient: sample.patient,
    doctor: { name: 'Dr. QA' },
    headerParams: {
      settings,
      safeLabName: settings.labName,
      safeLabSubtitle: 'Endocrinology',
      safeAddress: 'Baghdad',
      safePhone: '07700000000',
      safeDocName: 'Dr. QA',
      safeDocTitle: 'Consultant',
      safeLicense: '',
      sampleNumber: sample.sampleNumber || 101,
      template: 'CLASSIC',
      primaryCol: '#0f766e',
      paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    } as any,
    patientBoxParams: {
      showPatientBox: true,
      safePatientName: sample.patient?.name || 'Patient',
      safeDoctorName: 'Dr. QA',
      clinicalAge: `${sample.patient?.age ?? 28} Y`,
      gender: sample.patient?.gender === 'FEMALE' ? 'Female' : 'Male',
      sampleNumber: sample.sampleNumber || 101,
      primaryCol: '#0f766e',
      createdAt: sample.createdAt || new Date().toISOString(),
      settings,
      paperSize: (settings.paperSize as 'A4' | 'A5') || 'A4',
    } as any,
  };
}

async function runTests() {
  console.log('🧪 Starting Hormones Clinical Context, Conditions & Persistence Unit Tests...');

  // 1. Reproductive Hormones (FSH, LH, E2, PRG, 17-OHP) across all physiological states
  {
    const fsh = byId.get('t-fsh')!;
    const lh = byId.get('t-lh')!;
    const e2 = byId.get('t-e2')!;
    const prg = byId.get('t-prg')!;
    const ohp17 = byId.get('t-17-ohp')!;

    assert.ok(fsh && lh && e2 && prg && ohp17, 'Core reproductive hormones must exist in catalog');

    // Unknown context for adult female: MUST suppress false flag and request context
    const fshUnknown = classifyResultRange(15, fsh, { gender: 'FEMALE', age: 28 });
    assert.equal(fshUnknown.flag, 'NONE');
    assert.equal(fshUnknown.requiresClinicalContext, true);
    assert.ok(fshUnknown.missingConditionGroups?.includes('MENSTRUAL_PHASE'));

    // Follicular Phase (Cycle Day 3): FSH 15 is HIGH (> 11), FSH 6 is NORMAL (3 - 11)
    const follCtx = { menstrualPhase: 'FOLLICULAR' as const, cycleDay: 3 };
    const fshFollHigh = classifyResultRange(15, fsh, { gender: 'FEMALE', age: 28, clinicalContext: follCtx });
    assert.equal(fshFollHigh.flag, 'HIGH');
    assert.equal(fshFollHigh.arrow, '↑');
    assert.equal(fshFollHigh.requiresClinicalContext, false);
    assert.ok(fshFollHigh.appliedConditionLabel?.includes('Follicular'));

    const fshFollNorm = classifyResultRange(6.5, fsh, { gender: 'FEMALE', age: 28, clinicalContext: follCtx });
    assert.equal(fshFollNorm.flag, 'NORMAL');

    // Midcycle / Ovulatory: FSH 15 is NORMAL (6 - 21), LH 45 is NORMAL (17 - 77)
    const midCtx = { menstrualPhase: 'MIDCYCLE' as const, cycleDay: 14 };
    assert.equal(classifyResultRange(15, fsh, { gender: 'FEMALE', age: 28, clinicalContext: midCtx }).flag, 'NORMAL');
    assert.equal(classifyResultRange(45, lh, { gender: 'FEMALE', age: 28, clinicalContext: midCtx }).flag, 'NORMAL');
    assert.equal(classifyResultRange(250, e2, { gender: 'FEMALE', age: 28, clinicalContext: midCtx }).flag, 'NORMAL');

    // Luteal Phase: FSH 15 is HIGH (> 9), PRG 14 is NORMAL (1.8 - 24)
    const lutCtx = { menstrualPhase: 'LUTEAL' as const, cycleDay: 21 };
    assert.equal(classifyResultRange(15, fsh, { gender: 'FEMALE', age: 28, clinicalContext: lutCtx }).flag, 'HIGH');
    assert.equal(classifyResultRange(14, prg, { gender: 'FEMALE', age: 28, clinicalContext: lutCtx }).flag, 'NORMAL');
    assert.equal(classifyResultRange(2.1, ohp17, { gender: 'FEMALE', age: 28, clinicalContext: lutCtx }).flag, 'NORMAL');
    assert.equal(classifyResultRange(2.1, ohp17, { gender: 'FEMALE', age: 28, clinicalContext: follCtx }).flag, 'HIGH');

    // Postmenopausal: FSH 45 is NORMAL (22 - 153), FSH 15 is LOW
    const postCtx = { menstrualPhase: 'POSTMENOPAUSAL' as const };
    assert.equal(classifyResultRange(45, fsh, { gender: 'FEMALE', age: 58, clinicalContext: postCtx }).flag, 'NORMAL');
    assert.equal(classifyResultRange(15, fsh, { gender: 'FEMALE', age: 58, clinicalContext: postCtx }).flag, 'LOW');

    // Progesterone in Pregnancy Trimesters
    assert.equal(
      classifyResultRange(32, prg, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_1' } }).flag,
      'NORMAL'
    );
    assert.equal(
      classifyResultRange(32, prg, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_3' } }).flag,
      'LOW'
    );

    // Adult Male: evaluates immediately without menstrual context
    assert.equal(classifyResultRange(15, fsh, { gender: 'MALE', age: 32 }).flag, 'HIGH');
    assert.equal(classifyResultRange(5, fsh, { gender: 'MALE', age: 32 }).flag, 'NORMAL');

    // Pediatric (age 6): resolves strictly to Pediatric (< 11y) bracket (< 4.0 for FSH, < 1.0 for LH, < 15 for E2)
    assert.equal(classifyResultRange(2.5, fsh, { gender: 'FEMALE', age: 6 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(6.5, fsh, { gender: 'FEMALE', age: 6 }).flag, 'HIGH');
    assert.equal(classifyResultRange(0.5, lh, { gender: 'FEMALE', age: 6 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(3.0, lh, { gender: 'FEMALE', age: 6 }).flag, 'HIGH');
    assert.equal(classifyResultRange(10, e2, { gender: 'FEMALE', age: 6 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(25, e2, { gender: 'FEMALE', age: 6 }).flag, 'HIGH');

    // Cycle Day & Gestational Weeks auto-suggestions
    assert.equal(suggestMenstrualPhaseFromCycleDay(3), 'FOLLICULAR');
    assert.equal(suggestMenstrualPhaseFromCycleDay(14), 'MIDCYCLE');
    assert.equal(suggestMenstrualPhaseFromCycleDay(21), 'LUTEAL');
    assert.equal(suggestTrimesterFromGestationalWeeks(10), 'TRIMESTER_1');
    assert.equal(suggestTrimesterFromGestationalWeeks(20), 'TRIMESTER_2');
    assert.equal(suggestTrimesterFromGestationalWeeks(34), 'TRIMESTER_3');

    console.log('✅ 1. Reproductive hormones (FSH, LH, E2, PRG, 17-OHP) across cycle/pregnancy/male/pediatric passed.');
  }

  // 2. Pregnancy-stratified, Circadian, Smoking, Anticoagulant, Quantitative Immunity & Dynamic Endocrine tests
  {
    const tsh = byId.get('t-tsh')!;
    const hb = byId.get('t-hb')!;
    const prl = byId.get('t-prl')!;
    const ddimer = byId.get('t-ddimer')!;
    const fib = byId.get('t-fib')!;
    const fbs = byId.get('t-fbs')!;
    const acth = byId.get('t-acth')!;
    const cea = byId.get('t-cea')!;
    const inr = byId.get('t-inr')!;
    const rubG = byId.get('t-rub-g')!;
    const antiHbs = byId.get('t-anti-hbs')!;

    // TSH: 3.2 is NORMAL non-pregnant (0.3-4.2), HIGH in T1 (0.1-2.5) and T2 (0.2-3.0)
    assert.equal(classifyResultRange(3.2, tsh, { gender: 'FEMALE', age: 28 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(3.2, tsh, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_1' } }).flag, 'HIGH');
    assert.equal(classifyResultRange(2.8, tsh, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_2' } }).flag, 'NORMAL');

    // Hb WHO 2024: 11.2 is LOW non-pregnant (12.0-15.5), NORMAL in T1/T3 (11.0-14.5) and T2 (10.5-14.0)
    assert.equal(classifyResultRange(11.2, hb, { gender: 'FEMALE', age: 28 }).flag, 'LOW');
    assert.equal(classifyResultRange(11.2, hb, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_1' } }).flag, 'NORMAL');
    assert.equal(classifyResultRange(10.7, hb, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_2' } }).flag, 'NORMAL');

    // Prolactin: 85 is HIGH non-pregnant (<= 23.3), NORMAL pregnant (10-209)
    assert.equal(classifyResultRange(85, prl, { gender: 'FEMALE', age: 28 }).flag, 'HIGH');
    assert.equal(classifyResultRange(85, prl, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_2' } }).flag, 'NORMAL');

    // D-Dimer & Fibrinogen in pregnancy
    assert.equal(classifyResultRange(0.85, ddimer, { gender: 'FEMALE', age: 28 }).flag, 'HIGH');
    assert.equal(classifyResultRange(0.85, ddimer, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_2' } }).flag, 'NORMAL');
    assert.equal(classifyResultRange(480, fib, { gender: 'FEMALE', age: 28 }).flag, 'HIGH');
    assert.equal(classifyResultRange(480, fib, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_3' } }).flag, 'NORMAL');

    // FBS: 95 is NORMAL non-pregnant (70-99), HIGH in pregnancy (GDM threshold < 92)
    assert.equal(classifyResultRange(95, fbs, { gender: 'FEMALE', age: 28 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(95, fbs, { gender: 'FEMALE', age: 28, clinicalContext: { pregnancyStatus: 'TRIMESTER_2' } }).flag, 'HIGH');

    // ACTH Circadian (AM vs PM)
    assert.equal(classifyResultRange(40, acth, { gender: 'MALE', age: 35 }).flag, 'NONE');
    assert.equal(classifyResultRange(40, acth, { gender: 'MALE', age: 35, clinicalContext: { samplingTime: 'AM' } }).flag, 'NORMAL');
    assert.equal(classifyResultRange(40, acth, { gender: 'MALE', age: 35, clinicalContext: { samplingTime: 'PM' } }).flag, 'HIGH');

    // CEA Smoking status
    assert.equal(classifyResultRange(4.2, cea, { gender: 'MALE', age: 50 }).flag, 'NONE');
    assert.equal(classifyResultRange(4.2, cea, { gender: 'MALE', age: 50, clinicalContext: { smokingStatus: 'NON_SMOKER' } }).flag, 'HIGH');
    assert.equal(classifyResultRange(4.2, cea, { gender: 'MALE', age: 50, clinicalContext: { smokingStatus: 'SMOKER' } }).flag, 'NORMAL');

    // INR Anticoagulant therapy
    assert.equal(classifyResultRange(2.6, inr, { gender: 'MALE', age: 60 }).flag, 'HIGH');
    assert.equal(classifyResultRange(2.6, inr, { gender: 'MALE', age: 60, clinicalContext: { anticoagulantTherapy: 'WARFARIN_STANDARD' } }).flag, 'NORMAL');
    assert.equal(classifyResultRange(2.1, inr, { gender: 'MALE', age: 60, clinicalContext: { anticoagulantTherapy: 'MECHANICAL_VALVE' } }).flag, 'LOW');
    assert.equal(classifyResultRange(2.8, inr, { gender: 'MALE', age: 60, clinicalContext: { anticoagulantTherapy: 'MECHANICAL_VALVE' } }).flag, 'NORMAL');

    // Quantitative Immunity tests must NOT falsely flag Immune (>= 10) as HIGH
    assert.equal(classifyResultRange(35, rubG, { gender: 'FEMALE', age: 28 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(4, rubG, { gender: 'FEMALE', age: 28 }).flag, 'LOW');
    assert.equal(classifyResultRange(120, antiHbs, { gender: 'MALE', age: 30 }).flag, 'NORMAL');
    assert.equal(classifyResultRange(3, antiHbs, { gender: 'MALE', age: 30 }).flag, 'LOW');

    // Dynamic endocrine tests upgraded from "Negative" placeholder
    for (const id of ['t-dexa1', 't-dexa-hd', 't-acth-stim', 't-gh-sup', 't-gh-stim', 't-wdt']) {
      const t = byId.get(id)!;
      assert.ok(t, `${id} must exist`);
      assert.notEqual(String(t.normalRange || '').trim().toLowerCase(), 'negative', `${id} must not have placeholder Negative`);
      assert.ok(t.unit && t.unit.length > 0, `${id} must have a clinical unit`);
    }
    assert.equal(resolveDynamicReferenceRange(byId.get('t-gh-stim')!, { gender: 'MALE', age: 8 }).low, 10);
    assert.equal(resolveDynamicReferenceRange(byId.get('t-gh-stim')!, { gender: 'MALE', age: 30 }).low, 5);

    console.log('✅ 2. Pregnancy, circadian, smoking, anticoagulant, immunity & dynamic endocrine tests passed.');
  }

  // 3. Phase-aware LH/FSH Ratio, [COND:{...}] note encoding, Context Bar detection & Assay Presets
  {
    const entries = [
      { key: 'lh', testId: 't-lh', testCode: 'LH', testName: 'LH', unit: 'mIU/mL', value: '15' },
      { key: 'fsh', testId: 't-fsh', testCode: 'FSH', testName: 'FSH', unit: 'mIU/mL', value: '5' },
      { key: 'ratio', testId: 't-lh-fsh-ratio', testCode: 'LH/FSH', testName: 'LH / FSH Ratio', unit: 'Ratio', value: '' },
    ];
    const ratioFoll = computeAllDerivedTests(entries, {
      gender: 'FEMALE',
      ageYears: 26,
      clinicalContext: { menstrualPhase: 'FOLLICULAR', cycleDay: 3 },
    }).get('ratio');
    assert.equal(ratioFoll?.formattedValue, '3.00');
    assert.match(ratioFoll?.interpretation || '', /PCOS/i);

    const ratioMid = computeAllDerivedTests(entries, {
      gender: 'FEMALE',
      ageYears: 26,
      clinicalContext: { menstrualPhase: 'MIDCYCLE' },
    }).get('ratio');
    assert.equal(ratioMid?.formattedValue, '3.00');
    assert.match(ratioMid?.interpretation || '', /mid[\s-]*cycle|ovulat/i);
    assert.match(ratioMid?.interpretation || '', /do not interpret for PCOS/i);

    const ratioUnknown = computeAllDerivedTests(entries, {
      gender: 'FEMALE',
      ageYears: 26,
    }).get('ratio');
    assert.equal(ratioUnknown?.formattedValue, '3.00');
    assert.match(ratioUnknown?.interpretation || '', /follicular/i);

    // [COND:{...}] + [QUAL_RULE:{...}] coexistence
    const combinedNote = encodeConditionMetaInNote(
      { kind: 'CONDITION', group: 'MENSTRUAL_PHASE', code: 'FOLLICULAR' },
      'Human note [QUAL_RULE:{"normalTokens":["negative"]}]'
    );
    assert.ok(combinedNote?.includes('[COND:'));
    assert.ok(combinedNote?.includes('[QUAL_RULE:'));
    assert.deepEqual(parseConditionMetaFromNote(combinedNote), {
      kind: 'CONDITION',
      group: 'MENSTRUAL_PHASE',
      code: 'FOLLICULAR',
    });
    assert.equal(stripAllInternalRangeNoteTags(combinedNote), 'Human note');

    // Context needs detection (zero-friction: hidden for CBC/FBS male, shown for FSH female)
    const needsRoutineMale = detectRelevantClinicalContextNeeds([byId.get('t-urea')!, byId.get('t-creat')!], { gender: 'MALE', age: 40 });
    assert.equal(needsRoutineMale.hasAny, false);
    const needsFshFemale = detectRelevantClinicalContextNeeds([byId.get('t-fsh')!], { gender: 'FEMALE', age: 28 });
    assert.equal(needsFshFemale.hasAny, true);
    assert.equal(needsFshFemale.needsMenstrualPhase, true);

    // Hormone Assay Presets coverage (Roche, Siemens, Abbott, Beckman)
    assert.ok(Object.keys(HORMONE_ASSAY_PRESETS).length >= 9);
    const fshKey = detectHormonePresetKey('Follicle Stimulating Hormone (FSH)');
    assert.equal(fshKey, 'FSH');
    assert.ok(HORMONE_ASSAY_PRESETS[fshKey].length >= 4);

    console.log('✅ 3. Phase-aware LH/FSH, [COND] tag coexistence, ContextBar detection & Assay Presets passed.');
  }

  // 4. PrintBody hormone report rendering (Unknown vs Follicular vs Midcycle vs Pediatric + BW_ARROWS)
  {
    const fsh = byId.get('t-fsh')!;
    const femalePatient = { id: 'p-f1', name: 'Noor Ali', age: 28, gender: 'FEMALE' };

    // 4a. Female FSH with NO clinicalContext -> clean female phases only, NO Men, NO arrow, NO "Context required", HAS clinical note
    const htmlUnknownAll = renderPrintBodyPages(
      makePrintParams({
        id: 's-fsh-1',
        sampleNumber: 501,
        createdAt: '2026-12-22T09:00:00Z',
        patient: femalePatient,
        tests: [{ id: 'st-1', testId: fsh.id, resultValue: '15', test: fsh }],
      }, { printRangeScope: 'ALL' })
    ).join('\n');
    assert.ok(htmlUnknownAll.includes('Follicular phase'), 'Must print female cycle phases');
    assert.ok(!htmlUnknownAll.includes('Men:'), 'Must NOT print Men range on female hormone report');
    assert.ok(!htmlUnknownAll.includes('Pediatric'), 'Must NOT print Pediatric range on adult female hormone report');
    assert.ok(!htmlUnknownAll.includes('Context required'), 'Must NEVER print raw internal "Context required" string');
    assert.ok(!htmlUnknownAll.includes('↑') && !htmlUnknownAll.includes('↓'), 'Must NOT print false arrow when phase is unspecified');
    assert.ok(htmlUnknownAll.includes('Cycle phase not specified'), 'Must include clinical correlation note');
    assert.ok(!htmlUnknownAll.includes('clinical-range-bar'), 'Must suppress misleading range bar when phase is unspecified');

    // 4b. Female FSH with NO context under APPLICABLE_ONLY -> still prints all female phases gracefully
    const htmlUnknownApp = renderPrintBodyPages(
      makePrintParams({
        id: 's-fsh-1b',
        sampleNumber: 502,
        createdAt: '2026-12-22T09:00:00Z',
        patient: femalePatient,
        tests: [{ id: 'st-1', testId: fsh.id, resultValue: '15', test: fsh }],
      }, { printRangeScope: 'APPLICABLE_ONLY' })
    ).join('\n');
    assert.ok(htmlUnknownApp.includes('Follicular phase') && htmlUnknownApp.includes('Midcycle') && htmlUnknownApp.includes('Luteal phase'));
    assert.ok(!htmlUnknownApp.includes('Men:'));

    // 4c. Female FSH with Follicular Phase (Cycle Day 3) -> prints HIGH ↑ + Context pill + highlights Follicular
    const follJson = serializeSampleClinicalContext({ menstrualPhase: 'FOLLICULAR', cycleDay: 3 });
    const htmlFoll = renderPrintBodyPages(
      makePrintParams({
        id: 's-fsh-2',
        sampleNumber: 503,
        createdAt: '2026-12-22T09:00:00Z',
        clinicalContextJson: follJson,
        patient: femalePatient,
        tests: [{ id: 'st-1', testId: fsh.id, resultValue: '15', test: fsh }],
      }, { printRangeScope: 'ALL' })
    ).join('\n');
    assert.ok(htmlFoll.includes('↑'), 'FSH 15 in Follicular phase MUST flag HIGH ↑');
    assert.ok(htmlFoll.includes('Follicular Phase (Cycle Day 3)'), 'Must print clinical context summary');
    assert.ok(!htmlFoll.includes('Men:'), 'Must NOT print Men range on female report');
    assert.ok(!htmlFoll.includes('Cycle phase not specified'));

    // 4d. Female FSH with Midcycle under APPLICABLE_ONLY -> ONLY Midcycle, NO arrow
    const midJson = serializeSampleClinicalContext({ menstrualPhase: 'MIDCYCLE' });
    const htmlMidApp = renderPrintBodyPages(
      makePrintParams({
        id: 's-fsh-3',
        sampleNumber: 504,
        createdAt: '2026-12-22T09:00:00Z',
        clinicalContextJson: midJson,
        patient: femalePatient,
        tests: [{ id: 'st-1', testId: fsh.id, resultValue: '15', test: fsh }],
      }, { printRangeScope: 'APPLICABLE_ONLY' })
    ).join('\n');
    assert.ok(htmlMidApp.includes('Midcycle:'));
    assert.ok(!htmlMidApp.includes('Luteal phase'));
    assert.ok(!htmlMidApp.includes('↑') && !htmlMidApp.includes('↓'));

    // 4e. Pediatric 6yo Female FSH -> prints ONLY Pediatric (< 11y), hides adult cycle phases & Men
    const htmlPed = renderPrintBodyPages(
      makePrintParams({
        id: 's-fsh-4',
        sampleNumber: 505,
        createdAt: '2026-12-22T09:00:00Z',
        patient: { id: 'p-c1', name: 'Lina Child', age: 6, gender: 'FEMALE' },
        tests: [{ id: 'st-1', testId: fsh.id, resultValue: '2.5', test: fsh }],
      }, { printRangeScope: 'ALL' })
    ).join('\n');
    assert.ok(htmlPed.includes('Pediatric'));
    assert.ok(!htmlPed.includes('Follicular phase'));
    assert.ok(!htmlPed.includes('Men:'));

    console.log('✅ 4. PrintBody hormone rendering (Unknown, Follicular, Midcycle, Pediatric) passed.');
  }

  // 5. SQLite Round-Trip Persistence, Live Re-evaluation, Post-Print Lock & Archive Preservation
  {
    const prevEnv = {
      LABRYO_DATA_DIR: process.env.LABRYO_DATA_DIR,
      DATABASE_URL: process.env.DATABASE_URL,
      LAB_LAN_CLIENT_MODE: process.env.LAB_LAN_CLIENT_MODE,
      LAB_DISABLE_DB_LOCK: process.env.LAB_DISABLE_DB_LOCK,
    };
    delete process.env.LAB_LAN_CLIENT_MODE;
    delete process.env.LAB_DISABLE_DB_LOCK;

    const ownTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-hormone-ctx-'));
    const dbPath = path.join(ownTmpDir, 'lab.db');
    process.env.LABRYO_DATA_DIR = ownTmpDir;
    process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}?connection_limit=1&busy_timeout=5000`;
    pushSchemaToTempDb(dbPath);

    const { initDbWAL, shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
    const { listCatalogTestsSql } = await import('../../apps/web/src/lib/repos/catalogRepo');
    const { createPatientSql } = await import('../../apps/web/src/lib/repos/patientRepo');
    const {
      createSampleSql,
      updateSampleSql,
      saveSampleResultsSql,
      markSamplePrintedSql,
      amendSampleResultsSql,
      lookupSampleByIdOrNumber,
    } = await import('../../apps/web/src/lib/repos/sampleRepo');

    try {
      await initDbWAL();
      await listCatalogTestsSql();

      const pat = await createPatientSql({ name: 'Mariam Hassan', phone: '07712345678', age: 29, gender: 'FEMALE' });

      // Create sample with Follicular Phase Day 3
      const created = await createSampleSql({
        patientId: pat.id,
        testIds: ['t-fsh'],
        clinicalContext: { menstrualPhase: 'FOLLICULAR', cycleDay: 3 },
        paidAmount: 20000,
        allowDuplicate: true,
      });
      assert.equal(created.clinicalContext?.menstrualPhase, 'FOLLICULAR');
      assert.equal(created.clinicalContext?.cycleDay, 3);

      // Save FSH = 15 -> must be abnormal (HIGH in Follicular 3-11)
      const saved1 = await saveSampleResultsSql(created.id, {
        results: [{ testId: 't-fsh', resultValue: '15' }],
        markReady: true,
      });
      assert.equal(saved1.tests[0].isAbnormal, true, 'FSH 15 in Follicular phase must persist as isAbnormal=true');

      // Update clinicalContext to MIDCYCLE -> must re-evaluate existing FSH=15 to isAbnormal=false!
      const updatedMid = await updateSampleSql(created.id, {
        clinicalContext: { menstrualPhase: 'MIDCYCLE', cycleDay: 14 },
      });
      assert.equal(updatedMid?.clinicalContext?.menstrualPhase, 'MIDCYCLE');
      const reloaded = await lookupSampleByIdOrNumber(created.id);
      assert.equal(reloaded?.tests[0].isAbnormal, false, 'Changing context to MIDCYCLE must re-evaluate FSH=15 to isAbnormal=false');

      // Lock sample via print (with post-print lock explicitly enabled) -> verify clinicalContext edit is blocked without amendment
      const { updateSettingsSql } = await import('../../apps/web/src/lib/repos/settingsLicenseRepo');
      await updateSettingsSql({ lockReportsAfterPrint: true });
      await markSamplePrintedSql(created.id);
      let blockedErr: any = null;
      try {
        await updateSampleSql(created.id, {
          clinicalContext: { menstrualPhase: 'LUTEAL' },
        });
      } catch (e: any) {
        blockedErr = e;
      }
      assert.ok(blockedErr && (blockedErr.status === 409 || blockedErr.code === 'LOCKED_AFTER_PRINT'), 'Post-print lock must block clinicalContext mutation');

      // Formal amendment updates clinicalContext cleanly, increments reportVersion, and re-evaluates!
      const amended = await amendSampleResultsSql(created.id, {
        reason: 'Patient confirmed cycle day 21 luteal phase',
        clinicalContext: { menstrualPhase: 'LUTEAL', cycleDay: 21 },
        results: [{ testId: 't-fsh', resultValue: '15' }],
      });
      assert.equal(amended.clinicalContext?.menstrualPhase, 'LUTEAL');
      assert.equal(amended.tests[0].isAbnormal, true, 'Amending context to LUTEAL must re-evaluate FSH=15 to isAbnormal=true');
      assert.ok(Number(amended.reportVersion) >= 2);

      // Check clinicalContext formatting helper
      assert.equal(
        formatClinicalContextForReport(parseSampleClinicalContext(amended.clinicalContextJson)),
        'Luteal Phase (Cycle Day 21)'
      );

      console.log('✅ 5. SQLite persistence, live re-evaluation, post-print lock & amendment for clinicalContextJson passed.');
    } finally {
      await shutdownDbCleanly().catch(() => {});
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      try {
        fs.rmSync(ownTmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  console.log('🎉 ALL Hormones Clinical Context & Conditions Unit Tests PASSED!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
