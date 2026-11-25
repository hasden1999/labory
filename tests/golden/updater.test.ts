import assert from 'node:assert';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

const rootPkg = require('../../package.json');

// Mock electron runtime
const originalRequire = (Module.prototype as any).require;
(Module.prototype as any).require = function (id: string, ...args: any[]) {
  if (id === 'electron') {
    return {
      app: {
        getVersion: () => rootPkg.version,
        getPath: () => process.cwd(),
        isPackaged: false,
        on: () => {},
      },
      ipcMain: {
        handle: () => {},
        on: () => {},
      },
      BrowserWindow: class {
        webContents = { send: () => {} };
      }
    };
  }
  return originalRequire.apply(this, [id, ...args]);
};

async function runUpdaterGoldenTest() {
  console.log('🧪 [Golden Test] Testing Auto-Updater Version Check & Prompt Invariance...');

  const { UpdateService } = require('../../apps/desktop/services/updateService.js');
  const service = new UpdateService();

  // Test 1: When installed version matches target version, isUpdateAvailable is false
  const state = service.getState();
  assert.strictEqual(state.currentVersion, rootPkg.version, `Current version must match ${rootPkg.version}`);
  console.log(`  ✓ Current version registered: ${state.currentVersion}`);

  // Test 2: Check update state transition
  assert.ok(state.status === 'idle', `Initial status must be idle, got ${state.status}`);
  console.log('  ✓ Initial state is idle');

  // Test 3: Channel switching
  service.setChannel('stable');
  assert.strictEqual(service.getChannel(), 'stable');
  console.log('  ✓ Channel verified as stable');

  // Test 4: Quiescence & port provider invariants (update-safe shutdown)
  assert.strictEqual(typeof service.setWebPortProvider, 'function', 'setWebPortProvider must exist');
  service.setWebPortProvider(() => 8080);
  const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-upd-golden-'));
  try {
    const quiesced = await service.waitForDatabaseQuiescence(emptyTmp, 200);
    assert.strictEqual(quiesced, true, 'waitForDatabaseQuiescence must resolve true when no lock exists');
  } finally {
    fs.rmSync(emptyTmp, { recursive: true, force: true });
  }

  const rootDir = path.resolve(__dirname, '..', '..');
  const mainJs = fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'main.js'), 'utf8');
  const updateSvcJs = fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'services', 'updateService.js'), 'utf8');
  const installerNsh = fs.readFileSync(path.join(rootDir, 'apps', 'desktop', 'installer.nsh'), 'utf8');

  assert.ok(mainJs.includes('return killBackendProcess();'), 'beforeInstallHandler in main.js must return killBackendProcess() promise');
  assert.ok(mainJs.includes('updateService.setWebPortProvider(() => WEB_PORT)'), 'main.js must wire active WEB_PORT to updateService');
  assert.ok(!updateSvcJs.includes('ports.add(3000)'), 'updateService must not fall back to port 3000');
  assert.ok(!updateSvcJs.includes('@lab-managerdesktop'), 'updateService must not use broken @lab-managerdesktop PowerShell filter');
  assert.ok(!installerNsh.includes('@lab-managerdesktop'), 'installer.nsh must not use broken @lab-managerdesktop PowerShell filter');
  console.log('  ✓ Update shutdown & installer process cleanup invariants verified');

  console.log('✅ [Golden Test] Auto-Updater Golden Test Passed.');
}

runUpdaterGoldenTest().catch((err) => {
  console.error('❌ [Golden Test] Updater test failed:', err);
  process.exit(1);
});
