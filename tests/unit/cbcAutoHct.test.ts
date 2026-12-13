import assert from 'node:assert';
import { calculateHctFromRbcMcv } from '../../packages/domain/src/clinicalIntelligence';
import {
  EMPTY_CBC_DATA,
  applyCbcErythroidChange,
  type CbcAutoFilledFlags,
} from '../../apps/web/src/components/workstations/CbcModal';

function runTests() {
  console.log('🧪 Testing CBC Auto-HCT Calculation & Erythroid Bidirectional Safety...');

  // 1. Pure domain formula calculateHctFromRbcMcv
  assert.strictEqual(calculateHctFromRbcMcv(4.8, 90.6), 43.5, 'HCT = (4.8 * 90.6) / 10 = 43.5%');
  assert.strictEqual(calculateHctFromRbcMcv(4.5, 80.0), 36.0, 'HCT = (4.5 * 80.0) / 10 = 36.0%');
  assert.strictEqual(calculateHctFromRbcMcv(3.3, 65.2), 21.5, 'Microcytic anemia HCT calculation');
  assert.strictEqual(calculateHctFromRbcMcv(0, 90), undefined, 'Zero RBC must return undefined');
  assert.strictEqual(calculateHctFromRbcMcv(4.8, 0), undefined, 'Zero MCV must return undefined');
  assert.strictEqual(calculateHctFromRbcMcv(-4.8, 90), undefined, 'Negative RBC must return undefined');
  assert.strictEqual(calculateHctFromRbcMcv(Number.NaN, 90), undefined, 'NaN must return undefined');

  // 2. Typing RBC then MCV incrementally ("9" -> "90" -> "90.6") updates HCT cleanly without keystroke trap
  let data = { ...EMPTY_CBC_DATA };
  let auto: CbcAutoFilledFlags = {};

  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'rbc', '4.8', auto));
  assert.strictEqual(data.hct, '', 'HCT stays empty when only RBC is entered');

  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'mcv', '9', auto));
  assert.strictEqual(data.hct, '4.3', 'First keystroke computes provisional HCT');
  assert.strictEqual(auto.hct, true, 'HCT flagged as auto-filled');

  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'mcv', '90', auto));
  assert.strictEqual(data.hct, '43.2', 'Second keystroke updates auto-filled HCT instead of getting stuck');
  assert.strictEqual(auto.hct, true);

  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'mcv', '90.6', auto));
  assert.strictEqual(data.hct, '43.5', 'Final MCV value yields accurate HCT 43.5%');
  assert.strictEqual(auto.hct, true);

  // 3. Adding HGB after auto-HCT calculates MCH and MCHC without mutating user-entered MCV
  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'hgb', '14.5', auto));
  assert.strictEqual(data.hct, '43.5', 'Auto HCT preserved when HGB is entered');
  assert.strictEqual(data.mcv, '90.6', 'User-entered MCV must never be overwritten');
  assert.strictEqual(data.mch, '30.2', 'MCH auto-calculated from HGB & RBC');
  assert.strictEqual(data.mchc, '33.3', 'MCHC auto-calculated from HGB & auto-HCT');
  assert.strictEqual(auto.mch, true);
  assert.strictEqual(auto.mchc, true);
  assert.strictEqual(auto.mcv, false);

  // 4. Manual override of HCT takes ownership and prevents subsequent auto-overwrites
  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'hct', '42.0', auto));
  assert.strictEqual(data.hct, '42.0');
  assert.strictEqual(auto.hct, false, 'Manual HCT edit clears auto-filled flag');
  assert.strictEqual(data.mchc, '34.5', 'Auto-filled MCHC updates with new manual HCT');

  ({ nextData: data, nextAutoFilled: auto } = applyCbcErythroidChange(data, 'mcv', '95.0', auto));
  assert.strictEqual(data.hct, '42.0', 'Manual HCT must NEVER be overwritten when MCV changes');

  // 5. Existing device/saved HCT is protected when RBC or MCV is edited
  const deviceData = { ...EMPTY_CBC_DATA, rbc: '4.50', hgb: '13.5', hct: '40.5', mcv: '90.0' };
  const afterRbcEdit = applyCbcErythroidChange(deviceData, 'rbc', '4.60', {});
  assert.strictEqual(afterRbcEdit.nextData.hct, '40.5', 'Existing HCT from device/DB must not be overwritten');

  // 6. Clearing MCV clears stale auto-filled HCT
  let clearData = { ...EMPTY_CBC_DATA };
  let clearAuto: CbcAutoFilledFlags = {};
  ({ nextData: clearData, nextAutoFilled: clearAuto } = applyCbcErythroidChange(clearData, 'mcv', '88', clearAuto));
  ({ nextData: clearData, nextAutoFilled: clearAuto } = applyCbcErythroidChange(clearData, 'rbc', '5.0', clearAuto));
  assert.strictEqual(clearData.hct, '44.0', 'Entering MCV first then RBC also auto-calculates HCT');
  ({ nextData: clearData, nextAutoFilled: clearAuto } = applyCbcErythroidChange(clearData, 'mcv', '', clearAuto));
  assert.strictEqual(clearData.hct, '', 'Clearing MCV clears stale auto-calculated HCT');
  assert.strictEqual(clearAuto.hct, false);

  // 7. Classic direction (RBC + HGB + HCT -> MCV, MCH, MCHC) still works and updates cleanly
  let classicData = { ...EMPTY_CBC_DATA };
  let classicAuto: CbcAutoFilledFlags = {};
  ({ nextData: classicData, nextAutoFilled: classicAuto } = applyCbcErythroidChange(classicData, 'rbc', '4.8', classicAuto));
  ({ nextData: classicData, nextAutoFilled: classicAuto } = applyCbcErythroidChange(classicData, 'hgb', '14.5', classicAuto));
  ({ nextData: classicData, nextAutoFilled: classicAuto } = applyCbcErythroidChange(classicData, 'hct', '43.5', classicAuto));
  assert.strictEqual(classicData.mcv, '90.6', 'Classic MCV computed from HCT & RBC');
  assert.strictEqual(classicData.mch, '30.2', 'Classic MCH computed from HGB & RBC');
  assert.strictEqual(classicData.mchc, '33.3', 'Classic MCHC computed from HGB & HCT');

  // 8. Arabic digits normalization
  let arabicData = { ...EMPTY_CBC_DATA };
  let arabicAuto: CbcAutoFilledFlags = {};
  ({ nextData: arabicData, nextAutoFilled: arabicAuto } = applyCbcErythroidChange(arabicData, 'rbc', '٤.٨', arabicAuto));
  ({ nextData: arabicData, nextAutoFilled: arabicAuto } = applyCbcErythroidChange(arabicData, 'mcv', '٩٠', arabicAuto));
  assert.strictEqual(arabicData.rbc, '4.8');
  assert.strictEqual(arabicData.mcv, '90');
  assert.strictEqual(arabicData.hct, '43.2', 'Arabic digits normalized before HCT auto-calculation');

  console.log('✅ All CBC Auto-HCT & Erythroid Safety tests passed!');
}

runTests();
