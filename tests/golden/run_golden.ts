import { execFileSync } from 'child_process';
import path from 'path';
import { getIsolatedE2eEnv } from '../e2e/harness/isolatedSqlite';

async function runAllGoldenTests() {
  console.log('======================================================');
  console.log('🌟 EXECUTING SUITE OF ALL GOLDEN REGRESSION TESTS');
  console.log('======================================================\n');

  const tests = [
    'tests/golden/catalog_count.test.ts',
    'tests/golden/api_snapshots.test.ts',
    'tests/golden/pdf_render.test.ts',
    'tests/golden/pdf_arabic_and_flags.test.ts',
    'tests/golden/updater.test.ts',
    'tests/golden/smoke_inventory.test.ts'
  ];

  const repoRoot = path.resolve(__dirname, '../..');
  const { repos, dbPath, tmpDir } = await getIsolatedE2eEnv();
  const { shutdownDbCleanly } = await import('../../apps/web/src/lib/prisma');
  try {
    await repos.updateSettingsSql({ labName: 'مختبر الاختبار', isConfigured: true });
    const patient = await repos.createPatientSql({ name: 'مريض تجريبي', age: 30, gender: 'MALE' });
    await repos.createSampleSql({ patientId: patient.id, testIds: ['t-fbs'] });
  } finally {
    await shutdownDbCleanly();
  }
  const env = {
    ...process.env,
    LABRYO_DATA_DIR: tmpDir,
    DATABASE_URL: `file:${dbPath.replace(/\\/g, '/')}`,
    LABRYO_GOLDEN_DIR: tmpDir,
  };
  let passed = 0;
  for (const t of tests) {
    console.log(`\n▶️ Running: ${t}...`);
    try {
      execFileSync(process.execPath, [require.resolve('tsx/cli'), t], {
        cwd: repoRoot, env, stdio: 'inherit', windowsHide: true,
      });
      passed++;
      console.log(`✅ ${t} PASSED`);
    } catch (err: any) {
      console.error(`❌ ${t} FAILED`);
      process.exit(1);
    }
  }

  console.log('\n======================================================');
  console.log(`🎉 ALL ${passed}/${tests.length} GOLDEN TESTS PASSED WITH ZERO REGRESSIONS!`);
  console.log('======================================================');
}

runAllGoldenTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
