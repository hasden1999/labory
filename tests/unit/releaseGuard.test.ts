import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..', '..');
const {
  readWorkspaceVersions,
  assertReleaseGitAndVersionGuard,
} = require(path.join(ROOT, 'tools', 'build-standalone-installer.js'));

function runGit(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

function writeVersionFiles(
  repoDir: string,
  versions: {
    root: string;
    desktop?: string;
    web?: string;
    core?: string;
    runtime?: string | null;
    rawRuntimeContent?: string;
  }
) {
  const write = (rel: string, content: string) => {
    const abs = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  };

  write('package.json', JSON.stringify({ name: 'test-mono', version: versions.root }, null, 2) + '\n');
  write(
    'apps/desktop/package.json',
    JSON.stringify({ name: '@lab-manager/desktop', version: versions.desktop ?? versions.root }, null, 2) + '\n'
  );
  write(
    'apps/web/package.json',
    JSON.stringify({ name: '@lab-manager/web', version: versions.web ?? versions.root }, null, 2) + '\n'
  );
  write(
    'packages/core/src/version.ts',
    `export const APP_VERSION = '${versions.core ?? versions.root}';\n`
  );

  const runtimePath = path.join(repoDir, 'apps/web/src/lib/appVersion.ts');
  if (versions.rawRuntimeContent !== undefined) {
    write('apps/web/src/lib/appVersion.ts', versions.rawRuntimeContent);
  } else if (versions.runtime === null) {
    if (fs.existsSync(runtimePath)) {
      fs.unlinkSync(runtimePath);
    }
  } else {
    write(
      'apps/web/src/lib/appVersion.ts',
      `export const APP_RUNTIME_VERSION = '${versions.runtime ?? versions.root}';\n`
    );
  }
}

function initTempGitRepoWithOrigin(tmpRoot: string, initialVersion = '2.5.3') {
  const bareOrigin = path.join(tmpRoot, 'origin.git');
  const workDir = path.join(tmpRoot, 'work');
  fs.mkdirSync(bareOrigin, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  runGit(['init', '--bare'], bareOrigin);
  runGit(['init'], workDir);
  runGit(['config', 'user.name', 'Labryo Test'], workDir);
  runGit(['config', 'user.email', 'test@labryo.local'], workDir);
  runGit(['remote', 'add', 'origin', bareOrigin], workDir);

  writeVersionFiles(workDir, { root: initialVersion });
  runGit(['add', '-A'], workDir);
  runGit(['commit', '-m', `chore: init ${initialVersion}`], workDir);

  return { bareOrigin, workDir };
}

function testVersionConsistencyBranches() {
  console.log('▶ [1/4] Testing mandatory 5-file version parity & SemVer validation...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-guard-ver-'));
  try {
    // 1a. All 5 mandatory files match -> PASS (non-publish)
    writeVersionFiles(tmpDir, { root: '2.5.3' });
    const ok5All = assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false });
    assert.strictEqual(ok5All.ok, true);
    assert.strictEqual(ok5All.version, '2.5.3');
    assert.strictEqual(ok5All.tag, 'v2.5.3');
    assert.strictEqual(Object.keys(ok5All.versions).length, 5);
    assert.strictEqual(ok5All.versions['apps/web/src/lib/appVersion.ts'], '2.5.3');

    // 1b. Desktop mismatch -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', desktop: '2.5.2' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /تعارض بين ملفات الإصدار/
    );

    // 1c. Web mismatch -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', web: '2.5.1' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /تعارض بين ملفات الإصدار/
    );

    // 1d. packages/core/src/version.ts mismatch -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', core: '2.5.0' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /تعارض بين ملفات الإصدار/
    );

    // 1e. Missing mandatory 5th file (apps/web/src/lib/appVersion.ts) -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', runtime: null });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /ملف الإصدار مفقود/
    );

    // 1f. 5th file mismatched -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', runtime: '2.5.2' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /تعارض بين ملفات الإصدار/
    );

    // 1g. 5th file malformed export -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3', rawRuntimeContent: 'export const OTHER = "2.5.3";\n' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /APP_RUNTIME_VERSION/
    );

    // 1h. Invalid SemVer -> REJECT
    writeVersionFiles(tmpDir, { root: 'not-a-semver' });
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: tmpDir, isPublishMode: false }),
      /SemVer/
    );

    // 1i. expectedVersion mismatch -> REJECT
    writeVersionFiles(tmpDir, { root: '2.5.3' });
    assert.throws(
      () =>
        assertReleaseGitAndVersionGuard({
          rootDir: tmpDir,
          isPublishMode: false,
          expectedVersion: '2.5.4',
        }),
      /عدم تطابق الإصدار/
    );

    // 1j. Real workspace check (current repo must pass mandatory 5-file check)
    const realVersions = readWorkspaceVersions(ROOT);
    assert.strictEqual(Object.keys(realVersions).length, 5, 'Workspace must track all 5 version files');
    assert.strictEqual(new Set(Object.values(realVersions)).size, 1, 'Workspace version files must all match');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('   ✓ Version consistency & SemVer checks passed');
}

function testRealGitPublishGuards() {
  console.log('▶ [2/4] Testing real Git clean-tree, tag-matching & remote push guards...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-guard-git-'));
  try {
    const { workDir } = initTempGitRepoWithOrigin(tmpRoot, '2.5.3');

    // 2a. Missing local tag -> REJECT
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true }),
      /غير موجود محلياً/
    );

    // 2b. Create annotated tag locally, but NOT pushed to origin -> REJECT when verifyRemoteTag=true
    runGit(['tag', '-a', 'v2.5.3', '-m', 'Release v2.5.3'], workDir);
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true, verifyRemoteTag: true }),
      /غير مدفوع/
    );

    // 2c. Push tag to bare origin -> PASS!
    runGit(['push', 'origin', 'v2.5.3'], workDir);
    const passRes = assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true, verifyRemoteTag: true });
    assert.strictEqual(passRes.ok, true);
    assert.strictEqual(passRes.tag, 'v2.5.3');
    assert.strictEqual(passRes.remoteTagVerified, true);
    assert.strictEqual(passRes.headSha, passRes.tagSha);

    // 2d. Dirty working tree (untracked file) -> REJECT
    const strayFile = path.join(workDir, 'stray.txt');
    fs.writeFileSync(strayFile, 'untracked', 'utf8');
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true }),
      /شجرة عمل غير نظيفة/
    );
    fs.unlinkSync(strayFile);

    // 2e. Dirty working tree (modified tracked file) -> REJECT
    const pkgPath = path.join(workDir, 'package.json');
    const origPkg = fs.readFileSync(pkgPath, 'utf8');
    fs.writeFileSync(pkgPath, origPkg + '\n', 'utf8');
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true }),
      /شجرة عمل غير نظيفة/
    );
    fs.writeFileSync(pkgPath, origPkg, 'utf8');

    // 2f. New commit AFTER tag v2.5.3 (tag != HEAD) -> REJECT
    fs.writeFileSync(path.join(workDir, 'extra.txt'), 'post-tag change\n', 'utf8');
    runGit(['add', 'extra.txt'], workDir);
    runGit(['commit', '-m', 'chore: post-tag commit'], workDir);
    assert.throws(
      () => assertReleaseGitAndVersionGuard({ rootDir: workDir, isPublishMode: true }),
      /بينما HEAD الحالي/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('   ✓ Real Git publish guard branches passed');
}

function testPrereleaseAndLegacyOnlyBranches() {
  console.log('▶ [3/4] Testing SemVer prerelease (-beta.N) & --legacy-only branches...');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-guard-beta-'));
  try {
    const { workDir } = initTempGitRepoWithOrigin(tmpRoot, '2.4.6');
    runGit(['tag', '-a', 'v2.4.6', '-m', 'Legacy LTS v2.4.6'], workDir);
    runGit(['push', 'origin', 'v2.4.6'], workDir);

    // Bump workspace to prerelease beta version 2.5.3-beta.1
    writeVersionFiles(workDir, { root: '2.5.3-beta.1', runtime: '2.5.3-beta.1' });
    runGit(['add', '-A'], workDir);
    runGit(['commit', '-m', 'chore: bump to 2.5.3-beta.1'], workDir);
    runGit(['tag', '-a', 'v2.5.3-beta.1', '-m', 'Pilot beta 1'], workDir);
    runGit(['push', 'origin', 'v2.5.3-beta.1'], workDir);

    // 3a. Prerelease beta publish -> PASS
    const betaRes = assertReleaseGitAndVersionGuard({
      rootDir: workDir,
      isPublishMode: true,
      expectedVersion: '2.5.3-beta.1',
      expectedTag: 'v2.5.3-beta.1',
      verifyRemoteTag: true,
    });
    assert.strictEqual(betaRes.ok, true);
    assert.strictEqual(betaRes.version, '2.5.3-beta.1');
    assert.strictEqual(betaRes.tag, 'v2.5.3-beta.1');
    assert.strictEqual(betaRes.remoteTagVerified, true);

    // 3b. --legacy-only publish of v2.4.6 from clean 2.5.3-beta.1 branch -> PASS (v2.4.6 tag exists & pushed)
    const legacyRes = assertReleaseGitAndVersionGuard({
      rootDir: workDir,
      isPublishMode: true,
      expectedVersion: '2.4.6',
      expectedTag: 'v2.4.6',
      legacyOnly: true,
      verifyRemoteTag: true,
    });
    assert.strictEqual(legacyRes.ok, true);
    assert.strictEqual(legacyRes.legacyOnly, true);
    assert.strictEqual(legacyRes.tag, 'v2.4.6');
    assert.strictEqual(legacyRes.remoteTagVerified, true);

    // 3c. --legacy-only without expectedVersion -> REJECT
    assert.throws(
      () =>
        assertReleaseGitAndVersionGuard({
          rootDir: workDir,
          isPublishMode: true,
          legacyOnly: true,
        }),
      /expectedVersion/
    );

    // 3d. --legacy-only on dirty tree -> REJECT
    fs.writeFileSync(path.join(workDir, 'dirty.tmp'), 'x', 'utf8');
    assert.throws(
      () =>
        assertReleaseGitAndVersionGuard({
          rootDir: workDir,
          isPublishMode: true,
          expectedVersion: '2.4.6',
          expectedTag: 'v2.4.6',
          legacyOnly: true,
        }),
      /شجرة عمل غير نظيفة/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log('   ✓ Prerelease & --legacy-only guard branches passed');
}

function testPipelineSafetyInvariants() {
  console.log('▶ [4/4] Verifying release.yml disabled, publish_release.js deprecated, and scrub parity...');

  // 4a. .github/workflows/release.yml MUST NOT trigger on push tags
  const releaseYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.ok(!/^\s*tags:\s*$/m.test(releaseYml), 'release.yml must NOT have push tags trigger');
  assert.ok(releaseYml.includes('workflow_dispatch:'), 'release.yml must be manual workflow_dispatch only');
  assert.ok(releaseYml.includes('exit 1'), 'release.yml must fail fast if triggered manually');

  // 4b. tools/publish_release.js MUST fail fast with non-zero exit code
  const legacyPubRes = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'publish_release.js')], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.notStrictEqual(legacyPubRes.status, 0, 'Deprecated tools/publish_release.js must exit non-zero');
  assert.ok(
    (legacyPubRes.stderr || '').includes('DEPRECATED'),
    'Deprecated tools/publish_release.js must print DEPRECATED error'
  );

  // 4c. tools/deploy/publish_desktop_release.js must wire assertReleaseGitAndVersionGuard
  const deployPubSrc = fs.readFileSync(
    path.join(ROOT, 'tools', 'deploy', 'publish_desktop_release.js'),
    'utf8'
  );
  assert.ok(
    deployPubSrc.includes('assertReleaseGitAndVersionGuard'),
    'publish_desktop_release.js must invoke assertReleaseGitAndVersionGuard'
  );

  // 4d. Both installer build scripts must scrub newly covered sensitive runtime files
  const requiredScrubTokens = [
    'outbox_media',
    'device_bridge_spool.ndjson',
    'config_lock_snapshot.json',
    'display-zoom.json',
    'network_server_id.txt',
    'updater_settings.json',
    'upgrade_report.json',
    'pre_update_',
    '.db.lock',
    '.labbak',
  ];
  for (const scriptName of ['build-standalone-installer.js', 'build-legacy-installer.js']) {
    const src = fs.readFileSync(path.join(ROOT, 'tools', scriptName), 'utf8');
    for (const token of requiredScrubTokens) {
      assert.ok(src.includes(token), `tools/${scriptName} must scrub "${token}"`);
    }
  }

  console.log('   ✓ Pipeline safety & scrub parity invariants passed');
}

function main() {
  console.log('🧪 Running Wave 1 Release Guard & Pipeline Safety Unit Suite...');
  testVersionConsistencyBranches();
  testRealGitPublishGuards();
  testPrereleaseAndLegacyOnlyBranches();
  testPipelineSafetyInvariants();
  console.log('✅ ALL RELEASE GUARD & PIPELINE SAFETY TESTS PASSED.');
}

main();
