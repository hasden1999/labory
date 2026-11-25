import assert from 'node:assert';
import {
  calculateControlStatistics,
  evaluateWestgardRules,
  generateLeveyJenningsData,
} from '../qualityControl';

function runQCTests() {
  console.log('🧪 Testing Clinical Quality Control (QC) & Westgard Rules Engine...');

  // 1. Statistical Calculations (Mean, SD, CV%)
  const dataset = [98, 102, 100, 101, 99];
  const stats = calculateControlStatistics(dataset);
  assert.strictEqual(stats.mean, 100);
  assert.ok(stats.sd > 1.5 && stats.sd < 1.6, `SD should be ~1.58, got ${stats.sd}`);
  assert.ok(stats.cvPercent > 1.5 && stats.cvPercent < 1.6, `CV% should be ~1.58, got ${stats.cvPercent}`);
  console.log('  ✓ calculateControlStatistics verified');

  // 2. Normal Acceptance (< 2s)
  const targetMean = 100;
  const targetSd = 2; // +1s = 102, +2s = 104, +3s = 106
  const acceptRun = evaluateWestgardRules(101.5, [], targetMean, targetSd);
  assert.strictEqual(acceptRun.status, 'ACCEPT');
  assert.strictEqual(acceptRun.violatedRules.length, 0);
  console.log('  ✓ Normal QC run accepted');

  // 3. 1_2s Warning (Z > 2, but < 3)
  const warnRun = evaluateWestgardRules(104.5, [], targetMean, targetSd); // Z = 2.25
  assert.strictEqual(warnRun.status, 'WARNING');
  assert.ok(warnRun.violatedRules.includes('1_2s'));
  console.log('  ✓ Rule 1_2s warning verified');

  // 4. 1_3s Rejection (Z > 3, Random Error)
  const reject13s = evaluateWestgardRules(107, [], targetMean, targetSd); // Z = 3.5
  assert.strictEqual(reject13s.status, 'REJECT');
  assert.ok(reject13s.violatedRules.includes('1_3s'));
  assert.strictEqual(reject13s.isRandomError, true);
  console.log('  ✓ Rule 1_3s random error rejection verified');

  // 5. 2_2s Rejection (2 consecutive > 2s, Systematic Error)
  const reject22s = evaluateWestgardRules(104.5, [104.2], targetMean, targetSd);
  assert.strictEqual(reject22s.status, 'REJECT');
  assert.ok(reject22s.violatedRules.includes('2_2s'));
  assert.strictEqual(reject22s.isSystematicError, true);
  console.log('  ✓ Rule 2_2s systematic error rejection verified');

  // 6. R_4s Rejection (one > +2s, one < -2s, diff >= 4s, Random Error)
  const rejectR4s = evaluateWestgardRules(104.5, [95.5], targetMean, targetSd); // prev = -2.25s, cur = +2.25s (diff = 4.5s)
  assert.strictEqual(rejectR4s.status, 'REJECT');
  assert.ok(rejectR4s.violatedRules.includes('R_4s'));
  assert.strictEqual(rejectR4s.isRandomError, true);
  console.log('  ✓ Rule R_4s random error rejection verified');

  // 7. 4_1s Rejection (4 consecutive > 1s, Systematic Error)
  const reject41s = evaluateWestgardRules(102.5, [102.2, 102.8, 102.1], targetMean, targetSd);
  assert.strictEqual(reject41s.status, 'REJECT');
  assert.ok(reject41s.violatedRules.includes('4_1s'));
  assert.strictEqual(reject41s.isSystematicError, true);
  console.log('  ✓ Rule 4_1s systematic trend rejection verified');

  // 8. 10_x Rejection (10 consecutive on same side of mean, Systematic Error)
  const prior9 = [100.5, 101, 100.2, 100.8, 101.2, 100.3, 100.7, 100.9, 100.4];
  const reject10x = evaluateWestgardRules(100.6, prior9, targetMean, targetSd);
  assert.strictEqual(reject10x.status, 'REJECT');
  assert.ok(reject10x.violatedRules.includes('10_x'));
  assert.strictEqual(reject10x.isSystematicError, true);
  console.log('  ✓ Rule 10_x systematic bias rejection verified');

  // 9. Levey-Jennings Chart Data Model
  const chartData = generateLeveyJenningsData(targetMean, targetSd, [
    { id: '1', date: '2026-11-01', value: 100.2 },
    { id: '2', date: '2026-11-02', value: 104.5 },
    { id: '3', date: '2026-11-03', value: 107.0 },
  ]);
  assert.strictEqual(chartData.limits.mean, 100);
  assert.strictEqual(chartData.limits.plus3SD, 106);
  assert.strictEqual(chartData.limits.minus3SD, 94);
  assert.strictEqual(chartData.totalRuns, 3);
  assert.strictEqual(chartData.warningRunsCount, 1);
  assert.strictEqual(chartData.rejectedRunsCount, 1);
  assert.strictEqual(chartData.points[0].status, 'ACCEPT');
  assert.strictEqual(chartData.points[1].status, 'WARNING');
  assert.strictEqual(chartData.points[2].status, 'REJECT');
  console.log('  ✓ Levey-Jennings chart structure and categorization verified');

  console.log('🎉 All Clinical Quality Control tests passed successfully!\n');
}

runQCTests();
