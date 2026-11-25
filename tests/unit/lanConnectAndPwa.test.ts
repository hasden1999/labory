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

  // 2. Middleware & networkDeviceManager secret alignment + public icon paths (NO hardcoded fallback secret)
  const middlewareSrc = fs.readFileSync(path.join(root, 'apps/web/src/middleware.ts'), 'utf8');
  const mgrSrc = fs.readFileSync(path.join(root, 'apps/web/src/lib/networkDeviceManager.ts'), 'utf8');
  assert.ok(middlewareSrc.includes("pathname === '/icon-192.png'"));
  assert.ok(middlewareSrc.includes("pathname === '/icon-512.png'"));
  assert.ok(
    !middlewareSrc.includes('labryo_device_seal'),
    'Edge middleware must never contain hardcoded labryo_device_seal fallback secret'
  );
  assert.ok(
    !mgrSrc.includes('labryo_device_seal'),
    'networkDeviceManager must never contain hardcoded labryo_device_seal fallback secret'
  );
  assert.ok(
    middlewareSrc.includes('process.env.LABRYO_DEVICE_SECRET || process.env.JWT_SECRET'),
    'Edge device token verification must resolve LABRYO_DEVICE_SECRET || JWT_SECRET, not BACKUP_ADMIN_SECRET'
  );

  // 3. Connect page avoids stale Next.js <Link href="/"> prefetch loop
  const connectSrc = fs.readFileSync(path.join(root, 'apps/web/src/app/connect/page.tsx'), 'utf8');
  assert.ok(!connectSrc.includes('href="/"'), '/connect must use window.location.assign("/") via handleEnterLab');
  assert.ok(connectSrc.includes("window.location.assign('/')"));

  // 4. Runtime device token signing uses per-install device_seal.key / LABRYO_DEVICE_SECRET & self-heals mismatched tokens
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-net-test-'));
  const prevDataDir = process.env.LABRYO_DATA_DIR;
  const prevBackupSecret = process.env.BACKUP_ADMIN_SECRET;
  const prevJwtSecret = process.env.JWT_SECRET;
  const prevDeviceSecret = process.env.LABRYO_DEVICE_SECRET;
  try {
    process.env.LABRYO_DATA_DIR = tmpDataDir;
    delete process.env.JWT_SECRET;
    delete process.env.LABRYO_DEVICE_SECRET;
    process.env.BACKUP_ADMIN_SECRET = 'mutated_runtime_backup_secret_only_in_node';

    delete (globalThis as any).__labryoNetworkState;
    const mgr = await import(`../../apps/web/src/lib/networkDeviceManager.ts?t=${Date.now()}`);
    const token = mgr.createSignedDeviceToken();
    assert.ok(/^lab_[0-9a-f]{48}$/.test(token), 'token must match Edge regex');

    // Verify a persistent per-install 32-byte random hex key was created at <DATA_DIR>/secrets/device_seal.key
    const sealKeyPath = path.join(tmpDataDir, 'secrets', 'device_seal.key');
    assert.ok(fs.existsSync(sealKeyPath), 'Per-install device_seal.key must be persisted under <DATA_DIR>/secrets/');
    const persistedSecret = fs.readFileSync(sealKeyPath, 'utf8').trim();
    assert.ok(/^[0-9a-f]{64}$/.test(persistedSecret), 'device_seal.key must be a 32-byte (64 hex char) random secret');

    // Verify HMAC matches persisted per-install secret, NOT hardcoded 'labryo_device_seal' or BACKUP_ADMIN_SECRET
    const nonce = token.slice(4, 36);
    const sig = token.slice(36);
    const expectedPersistedSig = crypto
      .createHmac('sha256', persistedSecret)
      .update(`device:${nonce}`)
      .digest('hex')
      .slice(0, 16);
    const forgedLegacySig = crypto
      .createHmac('sha256', 'labryo_device_seal')
      .update(`device:${nonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(sig, expectedPersistedSig, 'Device token signature must use persistent per-install secret');
    assert.notStrictEqual(sig, forgedLegacySig, 'Device token signature must NEVER use hardcoded labryo_device_seal');

    // Now simulate desktop injection of LABRYO_DEVICE_SECRET (shared with Edge middleware) and verify self-healing
    process.env.LABRYO_DEVICE_SECRET = persistedSecret;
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
    const mgrReloaded = await import(`../../apps/web/src/lib/networkDeviceManager.ts?t=${Date.now() + 1}`);
    const verified = mgrReloaded.verifyDeviceToken(legacyToken, '192.168.1.50');
    assert.strictEqual(verified.valid, true, 'Existing paired device should remain valid');
    assert.ok(verified.device?.token && verified.device.token !== legacyToken, 'Mismatched token should be re-signed');

    const newNonce = verified.device!.token.slice(4, 36);
    const newSig = verified.device!.token.slice(36);
    const newExpectedSig = crypto
      .createHmac('sha256', persistedSecret)
      .update(`device:${newNonce}`)
      .digest('hex')
      .slice(0, 16);
    assert.strictEqual(newSig, newExpectedSig, 'Re-signed token must match LABRYO_DEVICE_SECRET shared with Edge middleware');
  } finally {
    if (prevDataDir === undefined) delete process.env.LABRYO_DATA_DIR;
    else process.env.LABRYO_DATA_DIR = prevDataDir;
    if (prevBackupSecret === undefined) delete process.env.BACKUP_ADMIN_SECRET;
    else process.env.BACKUP_ADMIN_SECRET = prevBackupSecret;
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
    if (prevDeviceSecret === undefined) delete process.env.LABRYO_DEVICE_SECRET;
    else process.env.LABRYO_DEVICE_SECRET = prevDeviceSecret;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }

  console.log('[PASS] All LAN connect, device token alignment, and PWA icon checks passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
