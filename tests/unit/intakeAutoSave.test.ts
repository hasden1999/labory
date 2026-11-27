import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPatientApiPayload,
  buildSampleCreatePayload,
  computePatientProfileFingerprint,
  computeResultsFingerprint,
  computeSampleSyncFingerprint,
  evaluateIntakeAutoSaveAction,
  flushIntakeBeforeNavigation,
  hasRegisteredIntakeFlush,
  registerIntakeAutoSaveFlush,
} from '../../apps/web/src/widgets/unified-workspace/lib/intakeAutoSave';
import type {
  UnifiedCartItem,
  UnifiedInvoiceState,
  UnifiedPatientState,
  UnifiedResultItem,
} from '../../apps/web/src/widgets/unified-workspace/model/types';

function makePatient(overrides: Partial<UnifiedPatientState> = {}): UnifiedPatientState {
  return {
    id: null,
    name: '',
    phone: '',
    gender: null,
    ageYears: '',
    ageMonths: '',
    ageDays: '',
    birthDate: '',
    birthDateEstimated: true,
    doctorId: null,
    doctorName: '',
    companyName: '',
    isUrgent: false,
    notes: '',
    visitCount: 0,
    outstandingDebt: 0,
    lastTestIds: [],
    ...overrides,
  };
}

function makeTest(id: string, price = 10000): UnifiedCartItem {
  return {
    id,
    name: `Test ${id}`,
    code: id.toUpperCase(),
    category: 'Biochemistry',
    price,
  };
}

function makeInvoice(overrides: Partial<UnifiedInvoiceState> = {}): UnifiedInvoiceState {
  return {
    grossTotal: 10000,
    discountPercent: 0,
    discountAmount: 0,
    netTotal: 10000,
    doctorCommission: 0,
    paidAmount: 10000,
    remainingBalance: 0,
    paymentMethod: 'CASH',
    canSeePrices: true,
    ...overrides,
  };
}

function evalHelper(params: {
  patient: UnifiedPatientState;
  selectedTests?: UnifiedCartItem[];
  results?: Record<string, UnifiedResultItem>;
  invoice?: UnifiedInvoiceState;
  savedSampleId?: string | null;
  lastSavedPatientFp?: string | null;
  lastSavedResultsFp?: string | null;
  lastSavedSampleFp?: string | null;
  reason: 'debounce' | 'new-patient' | 'navigation' | 'unload';
}) {
  const selectedTests = params.selectedTests || [];
  const results = params.results || {};
  const invoice = params.invoice || makeInvoice();
  return evaluateIntakeAutoSaveAction({
    patient: params.patient,
    selectedTests,
    savedSampleId: params.savedSampleId ?? null,
    lastSavedPatientFp: params.lastSavedPatientFp ?? null,
    lastSavedResultsFp: params.lastSavedResultsFp ?? null,
    lastSavedSampleFp: params.lastSavedSampleFp ?? null,
    currentPatientFp: computePatientProfileFingerprint(params.patient),
    currentResultsFp: computeResultsFingerprint(selectedTests, results),
    currentSampleFp: computeSampleSyncFingerprint({
      patient: params.patient,
      selectedTests,
      results,
      invoice,
    }),
    reason: params.reason,
  });
}

async function run() {
  // 1. Debounce auto-save waits until Name (>=2 chars) + Age + Gender are entered
  assert.equal(
    evalHelper({ patient: makePatient({ name: 'ع' }), reason: 'debounce' }),
    'NONE',
    'Single character name must not trigger debounce create'
  );
  assert.equal(
    evalHelper({ patient: makePatient({ name: 'علي حسن', ageYears: 30 }), reason: 'debounce' }),
    'NONE',
    'Missing gender must not trigger debounce patient create yet'
  );

  const completePatient = makePatient({ name: 'علي حسن', ageYears: 30, gender: 'MALE' });
  assert.equal(
    evalHelper({ patient: completePatient, reason: 'debounce' }),
    'SAVE_PATIENT_CREATE',
    'Complete Name + Age + Gender must auto-save patient profile on debounce'
  );

  // 2. Existing patient loaded from autocomplete (same fingerprint) must NOT fire redundant PATCH
  const existingPatient = makePatient({
    id: 'pat-existing-1',
    name: 'علي حسن',
    ageYears: 30,
    gender: 'MALE',
    phone: '07701234567',
  });
  const existingFp = computePatientProfileFingerprint(existingPatient);
  assert.equal(
    evalHelper({
      patient: existingPatient,
      lastSavedPatientFp: existingFp,
      reason: 'debounce',
    }),
    'NONE',
    'Unchanged existing patient must not trigger PATCH'
  );
  assert.equal(
    evalHelper({
      patient: existingPatient,
      lastSavedPatientFp: existingFp,
      reason: 'navigation',
    }),
    'NONE',
    'Unchanged existing patient with no tests must not save on navigation'
  );

  // Editing phone on existing patient triggers SAVE_PATIENT_UPDATE
  const editedExisting = { ...existingPatient, phone: '07709998877' };
  assert.equal(
    evalHelper({
      patient: editedExisting,
      lastSavedPatientFp: existingFp,
      reason: 'debounce',
    }),
    'SAVE_PATIENT_UPDATE',
    'Editing existing patient profile must trigger PATCH'
  );

  // 3. Explicit transitions (new-patient / navigation / unload) save full sample when tests are selected
  const tests = [makeTest('t-cbc', 10000)];
  for (const reason of ['new-patient', 'navigation', 'unload'] as const) {
    assert.equal(
      evalHelper({
        patient: existingPatient,
        selectedTests: tests,
        lastSavedPatientFp: existingFp,
        reason,
      }),
      'SAVE_SAMPLE_CREATE',
      `Transition (${reason}) with patient + tests must create full sample`
    );
  }

  // Transition with patient name only (no tests) still saves patient profile
  assert.equal(
    evalHelper({
      patient: makePatient({ name: 'سارة محمود' }),
      reason: 'navigation',
    }),
    'SAVE_PATIENT_CREATE',
    'Navigating away with patient name only must still save patient profile'
  );

  // Unnamed cart with tests: warns on new-patient, does not block navigation
  assert.equal(
    evalHelper({
      patient: makePatient(),
      selectedTests: tests,
      reason: 'new-patient',
    }),
    'NEEDS_NAME_WARNING',
    'New patient click with tests but no patient name must warn before clearing'
  );
  assert.equal(
    evalHelper({
      patient: makePatient(),
      selectedTests: tests,
      reason: 'navigation',
    }),
    'NONE',
    'Navigation with unnamed tests must not block navigation'
  );

  // 4. Already-saved sample: debounce syncs results/patient live; transitions run full sync; clean is NONE
  const initialResults: Record<string, UnifiedResultItem> = {
    't-cbc': {
      testId: 't-cbc',
      testName: 'Test t-cbc',
      testCode: 'T-CBC',
      value: '13.5',
      unit: 'g/dL',
      refRangeText: '12-16',
      status: 'NORMAL',
      isCalculated: false,
      isDirectOverride: false,
    },
  };
  const savedResultsFp = computeResultsFingerprint(tests, initialResults);
  const savedSampleFp = computeSampleSyncFingerprint({
    patient: existingPatient,
    selectedTests: tests,
    results: initialResults,
    invoice: makeInvoice(),
  });

  assert.equal(
    evalHelper({
      patient: existingPatient,
      selectedTests: tests,
      results: initialResults,
      savedSampleId: 'smp-101',
      lastSavedPatientFp: existingFp,
      lastSavedResultsFp: savedResultsFp,
      lastSavedSampleFp: savedSampleFp,
      reason: 'new-patient',
    }),
    'NONE',
    'Completely synced saved sample must not fire redundant save'
  );

  const updatedResults = {
    't-cbc': { ...initialResults['t-cbc'], value: '14.8' },
  };
  assert.equal(
    evalHelper({
      patient: existingPatient,
      selectedTests: tests,
      results: updatedResults,
      savedSampleId: 'smp-101',
      lastSavedPatientFp: existingFp,
      lastSavedResultsFp: savedResultsFp,
      lastSavedSampleFp: savedSampleFp,
      reason: 'debounce',
    }),
    'SAVE_SAMPLE_LIVE_SYNC',
    'Editing result on already-saved sample triggers live result sync on debounce'
  );
  assert.equal(
    evalHelper({
      patient: existingPatient,
      selectedTests: tests,
      results: updatedResults,
      savedSampleId: 'smp-101',
      lastSavedPatientFp: existingFp,
      lastSavedResultsFp: savedResultsFp,
      lastSavedSampleFp: savedSampleFp,
      reason: 'navigation',
    }),
    'SAVE_SAMPLE_SYNC',
    'Navigating away with edited result on saved sample triggers full sample sync'
  );

  // 5. Payload builders resolve doctor name and trim strings
  const patientWithDoc = makePatient({
    id: 'pat-77',
    name: '  نور الهدى  ',
    phone: ' 07710002222 ',
    gender: 'FEMALE',
    ageYears: 27,
    doctorId: 'doc-5',
    notes: '  صائم  ',
  });
  const doctors = [{ id: 'doc-5', name: 'د. حيدر كريم' }];
  const patPayload = buildPatientApiPayload(patientWithDoc, doctors);
  assert.equal(patPayload.name, 'نور الهدى');
  assert.equal(patPayload.phone, '07710002222');
  assert.equal(patPayload.referringDoctorId, 'doc-5');
  assert.equal(patPayload.referringDoctorName, 'د. حيدر كريم');
  assert.equal(patPayload.notes, 'صائم');

  const smpPayload = buildSampleCreatePayload(patientWithDoc, tests, makeInvoice({ discountAmount: 2000, discountPercent: 20, netTotal: 8000, paidAmount: 8000 }), doctors);
  assert.equal(smpPayload.patientId, 'pat-77');
  assert.equal(smpPayload.patientName, 'نور الهدى');
  assert.equal(smpPayload.referringDoctorName, 'د. حيدر كريم');
  assert.deepEqual(smpPayload.testIds, ['t-cbc']);
  assert.equal(smpPayload.discount, 2000);
  assert.equal(smpPayload.paidAmount, 8000);

  // 6. Navigation flush coordinator (register, flush, strict-mode safe unregister, error resilience)
  assert.equal(hasRegisteredIntakeFlush(), false);
  const calls: string[] = [];
  const unregisterA = registerIntakeAutoSaveFlush(async (reason) => {
    calls.push(`A:${reason}`);
    return { saved: true, kind: 'sample', sampleId: 'smp-9', sampleNumber: 1009 };
  });
  assert.equal(hasRegisteredIntakeFlush(), true);

  const flushRes = await flushIntakeBeforeNavigation();
  assert.equal(flushRes.saved, true);
  assert.equal(flushRes.kind, 'sample');
  assert.equal(flushRes.sampleNumber, 1009);
  assert.deepEqual(calls, ['A:navigation']);

  // Registering B then calling stale unregisterA must NOT clear B
  const unregisterB = registerIntakeAutoSaveFlush(async () => ({
    saved: true,
    kind: 'patient',
    patientId: 'pat-9',
  }));
  unregisterA();
  assert.equal(hasRegisteredIntakeFlush(), true, 'Stale unregister must not wipe newer handler');
  const flushResB = await flushIntakeBeforeNavigation();
  assert.equal(flushResB.kind, 'patient');
  unregisterB();
  assert.equal(hasRegisteredIntakeFlush(), false);

  // Error inside handler resolves gracefully (never traps navigation)
  const unregisterErr = registerIntakeAutoSaveFlush(async () => {
    throw new Error('network-down');
  });
  const errRes = await flushIntakeBeforeNavigation();
  assert.equal(errRes.saved, false);
  assert.equal(errRes.kind, 'error');
  unregisterErr();

  // 7. UI Wiring Verification across UnifiedActionBar, ReceptionSidebar, ReceptionHeader
  const actionBarSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/widgets/unified-workspace/ui/UnifiedActionBar.tsx'),
    'utf8'
  );
  assert.ok(actionBarSrc.includes('registerIntakeAutoSaveFlush'), 'UnifiedActionBar must register navigation flush handler');
  assert.ok(actionBarSrc.includes("flushCurrentPatient('new-patient')"), 'handleNewPatient must auto-save current patient before reset');
  assert.ok(actionBarSrc.includes("window.addEventListener('pagehide'"), 'UnifiedActionBar must register pagehide keepalive flush');
  assert.ok(
    actionBarSrc.includes('const canPrint = (Boolean(savedSample?.id) || canSave) && !isProcessing;'),
    'UnifiedActionBar must preserve canPrint invariant'
  );

  const sidebarSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/widgets/unified-workspace/ui/ReceptionSidebar.tsx'),
    'utf8'
  );
  assert.ok(sidebarSrc.includes('flushIntakeBeforeNavigation'), 'ReceptionSidebar must flush current patient before navigating to another section');

  const headerSrc = fs.readFileSync(
    path.join(process.cwd(), 'apps/web/src/widgets/unified-workspace/ui/ReceptionHeader.tsx'),
    'utf8'
  );
  assert.ok(headerSrc.includes('flushIntakeBeforeNavigation'), 'ReceptionHeader must flush current patient before navigating to patient log');

  console.log('✅ intakeAutoSave.test.ts: All auto-save & navigation flush assertions passed.');
}

run().catch((err) => {
  console.error('❌ intakeAutoSave.test.ts failed:', err);
  process.exit(1);
});
