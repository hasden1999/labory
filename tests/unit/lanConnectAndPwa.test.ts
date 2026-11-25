import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');

function readPngDimensions(filePath: string): { isPng: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngSig = '89504e470d0a1a0a';
  const isPng = buf.slice(0, 8).toString('hex') === pngSig;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { isPng, width, height };
}

async function run() {
  // 1. Genuine PNG icons & manifest.json checks
  const logoInfo = readPngDimensions(path.join(root, 'apps/web/public/logo.png'));
  assert.strictEqual(logoInfo.isPng, true, 'logo.png must be a real PNG');
  assert.strictEqual(logoInfo.width, 512);
  assert.strictEqual(logoInfo.height, 512);

  const icon192 = readPngDimensions(path.join(root, 'apps/web/public/icon-192.png'));
  assert.strictEqual(icon192.isPng, true, 'icon-192.png must be a real PNG');
  assert.strictEqual(icon192.width, 192);
  assert.strictEqual(icon192.height, 192);

  const icon512 = readPngDimensions(path.join(root, 'apps/web/public/icon-512.png'));
  assert.strictEqual(icon512.isPng, true, 'icon-512.png must be a real PNG');
  assert.strictEqual(icon512.width, 512);
  assert.strictEqual(icon512.height, 512);

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/public/manifest.json'), 'utf8'));
  assert.strictEqual(manifest.start_url, '/');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  assert.ok(manifest.icons.some((i: any) => i.src === '/icon-192.png' && i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/icon-512.png' && i.sizes === '512x512' && i.type === 'image/png'));

  // 2. Middleware & networkDeviceManager secret alignment + public icon paths
  const middlewareSrc = fs.readFileSync(path.join(root, 'apps/web/src/middleware.ts'), 'utf8');
  assert.ok(middlewareSrc.includes("pathname === '/icon-192.png'"));
  assert.ok(middlewareSrc.includes("pathname === '/icon-512.png'"));
  assert.ok(
    middlewareSrc.includes("process.env.JWT_SECRET || process.env.LABRYO_DEVICE_SECRET || 'labryo_device_seal'"),
    'Edge device token verification must use JWT_SECRET / LABRYO_DEVICE_SECRET, not runtime-mutated BACKUP_ADMIN_SECRET'
  );

  // 3. Connect page avoids stale Next.js <Link href="/"> prefetch loop
  const connectSrc = fs.readFileSync(path.join(root, 'apps/web/src/app/connect/page.tsx'), 'utf8');
  assert.ok(!connectSrc.includes('href="/"'), '/connect must use window.location.assign("/") via handleEnterLab');
  assert.ok(connectSrc.includes("window.location.assign('/')"));

  // 4. Runtime device token signing ignores runtime BACKUP_ADMIN_SECRET & self-heals mismatched tokens
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-net-test-'));
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  const prevBackupSecret = process.env.BACKUP_ADMIN_SECRET;
  const prevJwtSecret = process.env.JWT_SECRET;
  try {
    process.env.LABRYO_DATA_DIR = tmpDataDir;
    delete process.env.JWT_SECRET;
    process.env.BACKUP_ADMIN_SECRET = 'mutated_runtime_backup_secret_only_in_node';

    const mgr = await import('../../apps/web/src/lib/networkDeviceManager');
    const token = mgr.createSignedDeviceToken();
    assert.ok(/^lab_[0-9a-f]{48}$/.test(token), 'token must match Edge regex');

    // Verify HMAC matches Edge default secret ('labryo_device_seal'), NOT BACKUP_ADMIN_SECRET
    const nonce = token.slice(4, 36);
    const sig = token.slice(36);
    const expectedEdgeSig = crypto
      .createHmac('sha256', 'labryo_device_seal')
      .update(`device:${nonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(sig, expectedEdgeSig, 'Device token signature must match Edge middleware secret');

    // Simulate legacy device token signed with an old/mismatched secret and verify self-healing
    const badNonce = '0123456789abcdef0123456789abcdef';
    const badSig = 'ffffffffffffffff';
    const legacyToken = `lab_${badNonce}${badSig}`;
    fs.writeFileSync(
      path.join(tmpDataDir, 'network_devices.json'),
      JSON.stringify([
        {
          id: 'dev_legacy_1',
          name: 'Legacy Phone',
          platform: 'android',
          ip: '192.168.1.50',
          token: legacyToken,
          role: 'OPERATOR',
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
          isBlocked: false,
        },
      ]),
      'utf8'
    );

    // Reset singleton state to reload from tmpDataDir
    delete (globalThis as any).__labryoNetworkState;
    const mgrReloaded = await import(`../../apps/web/src/lib/networkDeviceManager.ts?t=${Date.now()}`);
    const verified = mgrReloaded.verifyDeviceToken(legacyToken, '192.168.1.50');
    assert.strictEqual(verified.valid, true, 'Existing paired device should remain valid');
    assert.ok(verified.device?.token && verified.device.token !== legacyToken, 'Mismatched token should be re-signed');

    const newNonce = verified.device!.token.slice(4, 36);
    const newSig = verified.device!.token.slice(36);
    const newExpectedSig = crypto
      .createHmac('sha256', 'labryo_device_seal')
      .update(`device:${newNonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(newSig, newExpectedSig, 'Re-signed token must match Edge middleware secret');
  } finally {
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    if (prevBackupSecret === undefined) delete process.env.BACKUP_ADMIN_SECRET;
    else process.env.BACKUP_ADMIN_SECRET = prevBackupSecret;
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }

  console.log('[PASS] All LAN connect, device token alignment, and PWA icon checks passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
