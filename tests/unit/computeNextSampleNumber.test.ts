import assert from 'node:assert';
import { computeNextSampleNumber } from '../../apps/web/src/lib/labStoreTypes';

console.log('🧪 Testing computeNextSampleNumber scalability and call stack limits...');

// Test 1: Empty or undefined samples
assert.strictEqual(computeNextSampleNumber([]), 1001, 'Empty array must return 1001');
assert.strictEqual(computeNextSampleNumber(undefined), 1001, 'Undefined must return 1001');

// Test 2: Standard small samples
const smallSamples = [
  { sampleNumber: 1001 },
  { sampleNumber: 1005 },
  { sampleNumber: 1002 },
];
assert.strictEqual(computeNextSampleNumber(smallSamples), 1006, 'Must return max + 1');

// Test 3: Scalability stress test with 150,000 samples (would crash with Math.max(...array))
console.log('  Generating 150,000 synthetic samples to test call stack overflow resilience...');
const hugeSamples: { sampleNumber: number }[] = [];
for (let i = 1; i <= 150000; i++) {
  hugeSamples.push({ sampleNumber: 1000 + i });
}

const startTime = Date.now();
const nextNumber = computeNextSampleNumber(hugeSamples);
const elapsed = Date.now() - startTime;

assert.strictEqual(nextNumber, 151001, 'Must accurately compute next number for 150,000 samples');
console.log(`  ✓ Successfully processed 150,000 samples in ${elapsed}ms without RangeError!`);
console.log('✅ computeNextSampleNumber test passed 100%!\n');
