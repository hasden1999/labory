#!/usr/bin/env node
/**
 * Labryo offline license tool (Ed25519).
 *
 * The private key never belongs in the repository or in the client bundle.
 * Default key location: %USERPROFILE%\.labryo\keys (override with LABRYO_KEY_DIR or --dir).
 *
 * Usage:
 *   node scripts/license-keygen.mjs init [--dir <dir>]
 *   node scripts/license-keygen.mjs sign --hwid <HWID> --days <N> --tier <TIER> --lab <NAME> [--dir <dir>]
 *   node scripts/license-keygen.mjs verify --key <LICENSE> --hwid <HWID> [--public-key <base64-der|pem>]
 *   node scripts/license-keygen.mjs migrate-legacy --key <LIC-...> [--dir <dir>]
 *   node scripts/license-keygen.mjs ban --hwid <HWID> [--reason "<TEXT>"] [--publish] [--file <path>] [--repo owner/repo] [--dir <dir>]
 *   node scripts/license-keygen.mjs unban --hwid <HWID> [--publish] [--file <path>] [--repo owner/repo] [--dir <dir>]
 *   node scripts/license-keygen.mjs ban-list [--remote] [--file <path>] [--repo owner/repo] [--dir <dir>]
 *   node scripts/license-keygen.mjs ban-check --hwid <HWID> [--remote] [--file <path>] [--repo owner/repo] [--dir <dir>]
 *   node scripts/license-keygen.mjs ban-publish [--file <path>] [--repo owner/repo] [--dir <dir>]
 *
 * Legacy migration requires LABRYO_LEGACY_LICENSE_SECRET in the environment.
 * GitHub publishing (--publish / ban-publish) uses GH_TOKEN / GITHUB_TOKEN from env or repo .env.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PRIVATE_KEY_FILE = 'license-ed25519-private.pem';
const PUBLIC_KEY_FILE = 'license-ed25519-public.pem';
const DEFAULT_REVOCATION_FILE = 'revoked.json';
const DEFAULT_GITHUB_REPO = 'hasden1999/lab-releases';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function keyDir(args) {
  return path.resolve(args.dir || process.env.LABRYO_KEY_DIR || path.join(os.homedir(), '.labryo', 'keys'));
}

function canonicalPayload(payload) {
  const labName = String(payload.labName || '').replace(/\|/g, '/');
  return [
    'v2',
    String(payload.hwid || '').trim().toUpperCase(),
    String(payload.expiryDate || ''),
    String(payload.tier || ''),
    labName,
    String(payload.issuedAt || new Date().toISOString()),
  ].join('|');
}

function publicKeyToBase64Der(publicKey) {
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
}

function loadPrivateKey(dir) {
  const file = path.join(dir, PRIVATE_KEY_FILE);
  if (!fs.existsSync(file)) {
    throw new Error(`Private key not found at ${file}. Run "init" first.`);
  }
  return crypto.createPrivateKey(fs.readFileSync(file, 'utf8'));
}

function loadPublicKey(dir) {
  const file = path.join(dir, PUBLIC_KEY_FILE);
  if (!fs.existsSync(file)) {
    throw new Error(`Public key not found at ${file}. Run "init" first.`);
  }
  return crypto.createPublicKey(fs.readFileSync(file, 'utf8'));
}

function resolvePublicKey(args) {
  if (args['public-key']) {
    const raw = String(args['public-key']).replace(/\\n/g, '\n');
    if (raw.includes('BEGIN PUBLIC KEY')) return crypto.createPublicKey(raw);
    return crypto.createPublicKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'spki' });
  }
  return loadPublicKey(keyDir(args));
}

function expiryFor(days) {
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error('--days must be a positive number');
  }
  const expiry = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return expiry.toISOString().split('T')[0];
}

function signLicense(args) {
  const dir = keyDir(args);
  const privateKey = loadPrivateKey(dir);
  const hwid = String(args.hwid || '').trim().toUpperCase();
  if (!hwid) throw new Error('--hwid is required');
  const tier = String(args.tier || 'MONTHLY').toUpperCase();
  const days = tier === 'LIFETIME' ? 36525 : Number(args.days || 30);
  const payload = {
    hwid,
    expiryDate: tier === 'LIFETIME' ? '2099-12-31' : expiryFor(days),
    tier,
    labName: String(args.lab || 'مختبر معتمد'),
    issuedAt: new Date().toISOString(),
  };
  const canonical = canonicalPayload(payload);
  const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey);
  const license = `LIC2-${Buffer.from(canonical, 'utf8').toString('base64url')}.${signature.toString('base64url')}`;
  return { license, payload, publicKeyBase64Der: publicKeyToBase64Der(loadPublicKey(dir)) };
}

function parseV2(license) {
  if (!license.startsWith('LIC2-')) throw new Error('Not a LIC2 license');
  const rest = license.slice('LIC2-'.length);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0) throw new Error('Malformed LIC2 license');
  const canonical = Buffer.from(rest.slice(0, dot), 'base64url').toString('utf8');
  const signature = Buffer.from(rest.slice(dot + 1), 'base64url');
  const [version, hwid, expiryDate, tier, labName, issuedAt] = canonical.split('|');
  if (version !== 'v2' || !hwid || !expiryDate || !tier) throw new Error('Malformed LIC2 payload');
  return { canonical, signature, payload: { hwid, expiryDate, tier, labName, issuedAt } };
}

function verifyLicense(args) {
  const license = String(args.key || '').trim();
  const hwid = String(args.hwid || '').trim().toUpperCase();
  if (!license) throw new Error('--key is required');
  if (!hwid) throw new Error('--hwid is required');
  const parsed = parseV2(license);
  const publicKey = resolvePublicKey(args);
  const validSignature = crypto.verify(
    null,
    Buffer.from(parsed.canonical, 'utf8'),
    publicKey,
    parsed.signature
  );
  const hwidMatches = parsed.payload.hwid === hwid;
  const expiry = new Date(`${parsed.payload.expiryDate}T23:59:59Z`);
  const notExpired = Number.isFinite(expiry.getTime()) && Date.now() <= expiry.getTime();
  return { valid: validSignature && hwidMatches && notExpired, validSignature, hwidMatches, notExpired, payload: parsed.payload };
}

function migrateLegacy(args) {
  const legacyKey = String(args.key || '').trim();
  const secret = process.env.LABRYO_LEGACY_LICENSE_SECRET;
  if (!secret) throw new Error('LABRYO_LEGACY_LICENSE_SECRET is required for migration');
  if (!legacyKey.startsWith('LIC-')) throw new Error('Not a legacy LIC- license');
  const parts = legacyKey.replace(/^LIC-/, '').split('-');
  if (parts.length < 2) throw new Error('Malformed legacy license');
  const signature = parts[parts.length - 1].toUpperCase();
  const decoded = Buffer.from(parts.slice(0, -1).join('-'), 'base64url').toString('utf8');
  const expected = crypto
    .createHmac('sha256', secret)
    .update(decoded)
    .digest('hex')
    .substring(0, 10)
    .toUpperCase();
  if (signature !== expected) throw new Error('Legacy license signature is invalid');
  const [hwid, expiryDate, tier, labName] = decoded.split('|');
  if (!hwid || !expiryDate || !tier) throw new Error('Malformed legacy payload');
  const dir = keyDir(args);
  const privateKey = loadPrivateKey(dir);
  const payload = { hwid, expiryDate, tier, labName: labName || '', issuedAt: new Date().toISOString() };
  const canonical = canonicalPayload(payload);
  const newSignature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey);
  return {
    license: `LIC2-${Buffer.from(canonical, 'utf8').toString('base64url')}.${newSignature.toString('base64url')}`,
    payload,
  };
}

// ============================================================================
// Remote Hardware-ID Revocation (Signed Ed25519 revoked.json + GitHub Publish)
// ============================================================================

function hashHardwareIdForRevocation(hwid) {
  const normalized = String(hwid || '').trim().toUpperCase();
  if (!normalized) throw new Error('--hwid is required');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').toLowerCase();
}

function sanitizeRevocationReason(reason) {
  return String(reason || '')
    .replace(/[\r\n|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function buildCanonicalRevocationPayload(manifest) {
  const sorted = [...(manifest.entries || [])]
    .map((entry) => ({
      hwidHash: String(entry.hwidHash || '').trim().toLowerCase(),
      revokedAt: String(entry.revokedAt || '').trim(),
      reason: sanitizeRevocationReason(entry.reason),
    }))
    .sort((a, b) => {
      const hashCmp = a.hwidHash.localeCompare(b.hwidHash);
      if (hashCmp !== 0) return hashCmp;
      return a.revokedAt.localeCompare(b.revokedAt);
    });
  const body = sorted.map((e) => `${e.hwidHash}:${e.revokedAt}:${e.reason}`).join(',');
  return `v${manifest.version}|${String(manifest.updatedAt || '').trim()}|${body}`;
}

function signRevocationManifest(entries, privateKey, publicKey) {
  const normalizedEntries = [...entries]
    .map((e) => {
      const reason = sanitizeRevocationReason(e.reason);
      return reason
        ? {
            hwidHash: String(e.hwidHash).trim().toLowerCase(),
            revokedAt: String(e.revokedAt).trim(),
            reason,
          }
        : {
            hwidHash: String(e.hwidHash).trim().toLowerCase(),
            revokedAt: String(e.revokedAt).trim(),
          };
    })
    .sort((a, b) => a.hwidHash.localeCompare(b.hwidHash));

  const updatedAt = new Date().toISOString();
  const payload = { version: 1, updatedAt, entries: normalizedEntries };
  const canonical = buildCanonicalRevocationPayload(payload);
  const signature = crypto
    .sign(null, Buffer.from(canonical, 'utf8'), privateKey)
    .toString('base64url');

  const verified = crypto.verify(
    null,
    Buffer.from(canonical, 'utf8'),
    publicKey,
    Buffer.from(signature, 'base64url')
  );
  if (!verified) {
    throw new Error('Self-verification of Ed25519 revocation signature failed');
  }

  return { ...payload, signature };
}

function verifyRevocationManifestLocal(manifest, publicKey) {
  if (!manifest || typeof manifest !== 'object' || manifest.version !== 1 || !Array.isArray(manifest.entries)) {
    return { valid: false, error: 'Malformed revocation manifest' };
  }
  const canonical = buildCanonicalRevocationPayload(manifest);
  const signature = Buffer.from(String(manifest.signature || ''), 'base64url');
  const valid = crypto.verify(null, Buffer.from(canonical, 'utf8'), publicKey, signature);
  return { valid, error: valid ? undefined : 'Invalid Ed25519 signature' };
}

function revocationFilePath(args) {
  if (args.file) return path.resolve(String(args.file));
  return path.join(keyDir(args), DEFAULT_REVOCATION_FILE);
}

function resolveGithubRepo(args) {
  const raw = String(args.repo || process.env.LABRYO_RELEASES_REPO || DEFAULT_GITHUB_REPO).trim();
  const parts = raw.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`Invalid --repo value "${raw}". Expected "owner/repo".`);
  }
  return { owner: parts[0], repo: parts[1], full: `${parts[0]}/${parts[1]}` };
}

function resolveGithubToken() {
  let token = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    const envPath = path.join(REPO_ROOT, '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const match = content.match(/^\s*GH_TOKEN\s*=\s*([^\r\n#]+)/m) || content.match(/^\s*GITHUB_TOKEN\s*=\s*([^\r\n#]+)/m);
      if (match && match[1]) {
        token = match[1].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  }
  if (!token) {
    throw new Error('لم يتم العثور على GH_TOKEN أو GITHUB_TOKEN في متغيرات النظام أو ملف .env');
  }
  return token;
}

function githubApiRequest({ apiPath, method = 'GET', token, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request(
      {
        hostname: 'api.github.com',
        port: 443,
        path: apiPath,
        method,
        headers: {
          'User-Agent': 'Labryo-LIMS-LicenseKeygen',
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data = null;
          try {
            data = raw ? JSON.parse(raw) : null;
          } catch {
            data = raw;
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('GitHub API request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function fetchRemoteRevocationManifest(repoInfo) {
  return new Promise((resolve) => {
    const url = `https://raw.githubusercontent.com/${repoInfo.owner}/${repoInfo.repo}/HEAD/${DEFAULT_REVOCATION_FILE}`;
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Labryo-LIMS-LicenseKeygen',
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
        timeout: 10000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function loadExistingRevocationEntries(args, repoInfo) {
  const filePath = revocationFilePath(args);
  if (fs.existsSync(filePath)) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && Array.isArray(parsed.entries)) {
      return parsed.entries;
    }
  }
  if (args.publish || args.remote) {
    const remote = await fetchRemoteRevocationManifest(repoInfo);
    if (remote && Array.isArray(remote.entries)) {
      return remote.entries;
    }
  }
  return [];
}

async function publishRevocationManifestToGithub(manifest, repoInfo, commitMessage) {
  const token = resolveGithubToken();
  const apiPath = `/repos/${repoInfo.owner}/${repoInfo.repo}/contents/${DEFAULT_REVOCATION_FILE}`;

  // Fetch existing file SHA if already present in repository
  const existing = await githubApiRequest({ apiPath, method: 'GET', token });
  let existingSha = undefined;
  if (existing.status === 200 && existing.data && typeof existing.data.sha === 'string') {
    existingSha = existing.data.sha;
  } else if (existing.status !== 404) {
    throw new Error(`GitHub GET contents failed (HTTP ${existing.status}): ${JSON.stringify(existing.data)}`);
  }

  const contentB64 = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8').toString('base64');
  const putRes = await githubApiRequest({
    apiPath,
    method: 'PUT',
    token,
    body: {
      message: commitMessage,
      content: contentB64,
      ...(existingSha ? { sha: existingSha } : {}),
    },
  });

  if (putRes.status !== 200 && putRes.status !== 201) {
    throw new Error(`GitHub PUT contents failed (HTTP ${putRes.status}): ${JSON.stringify(putRes.data)}`);
  }

  return {
    repo: repoInfo.full,
    rawUrl: `https://raw.githubusercontent.com/${repoInfo.owner}/${repoInfo.repo}/HEAD/${DEFAULT_REVOCATION_FILE}`,
    commitSha: putRes.data?.commit?.sha || null,
  };
}

async function handleBanCommand(args) {
  const dir = keyDir(args);
  const privateKey = loadPrivateKey(dir);
  const publicKey = loadPublicKey(dir);
  const repoInfo = resolveGithubRepo(args);
  const hwid = String(args.hwid || '').trim().toUpperCase();
  const hwidHash = hashHardwareIdForRevocation(hwid);
  const reason = sanitizeRevocationReason(
    args.reason || 'تم إيقاف هذه النسخة من البرنامج من قِبل الإدارة. يرجى التواصل مع الدعم الفني.'
  );

  const entries = await loadExistingRevocationEntries(args, repoInfo);
  const nowIso = new Date().toISOString();
  const filtered = entries.filter((e) => String(e.hwidHash || '').toLowerCase() !== hwidHash);
  filtered.push({ hwidHash, revokedAt: nowIso, reason });

  const manifest = signRevocationManifest(filtered, privateKey, publicKey);
  const filePath = revocationFilePath(args);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  let published = null;
  if (args.publish) {
    published = await publishRevocationManifestToGithub(
      manifest,
      repoInfo,
      `chore(license): revoke device ${hwidHash.slice(0, 12)}`
    );
  }

  return {
    action: 'ban',
    hwid,
    hwidHash,
    revokedAt: nowIso,
    reason,
    totalBanned: manifest.entries.length,
    savedFile: filePath,
    published,
  };
}

async function handleUnbanCommand(args) {
  const dir = keyDir(args);
  const privateKey = loadPrivateKey(dir);
  const publicKey = loadPublicKey(dir);
  const repoInfo = resolveGithubRepo(args);
  const hwid = String(args.hwid || '').trim().toUpperCase();
  const hwidHash = hashHardwareIdForRevocation(hwid);

  const entries = await loadExistingRevocationEntries(args, repoInfo);
  const remaining = entries.filter((e) => String(e.hwidHash || '').toLowerCase() !== hwidHash);
  const wasPresent = remaining.length !== entries.length;

  const manifest = signRevocationManifest(remaining, privateKey, publicKey);
  const filePath = revocationFilePath(args);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  let published = null;
  if (args.publish) {
    published = await publishRevocationManifestToGithub(
      manifest,
      repoInfo,
      `chore(license): unban device ${hwidHash.slice(0, 12)}`
    );
  }

  return {
    action: 'unban',
    hwid,
    hwidHash,
    removed: wasPresent,
    totalBanned: manifest.entries.length,
    savedFile: filePath,
    published,
  };
}

async function handleBanListCommand(args) {
  const repoInfo = resolveGithubRepo(args);
  const publicKey = resolvePublicKey(args);
  let manifest = null;
  let source = '';
  if (args.remote) {
    manifest = await fetchRemoteRevocationManifest(repoInfo);
    source = `https://raw.githubusercontent.com/${repoInfo.owner}/${repoInfo.repo}/HEAD/${DEFAULT_REVOCATION_FILE}`;
  } else {
    const filePath = revocationFilePath(args);
    source = filePath;
    if (fs.existsSync(filePath)) {
      manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  }

  if (!manifest) {
    return { source, exists: false, signatureValid: false, totalBanned: 0, entries: [] };
  }

  const check = verifyRevocationManifestLocal(manifest, publicKey);
  return {
    source,
    exists: true,
    signatureValid: check.valid,
    updatedAt: manifest.updatedAt,
    totalBanned: Array.isArray(manifest.entries) ? manifest.entries.length : 0,
    entries: manifest.entries || [],
  };
}

async function handleBanCheckCommand(args) {
  const hwid = String(args.hwid || '').trim().toUpperCase();
  const hwidHash = hashHardwareIdForRevocation(hwid);
  const list = await handleBanListCommand(args);
  const match = (list.entries || []).find((e) => String(e.hwidHash || '').toLowerCase() === hwidHash) || null;
  return {
    source: list.source,
    signatureValid: list.signatureValid,
    hwid,
    hwidHash,
    isBanned: Boolean(list.signatureValid && match),
    entry: match,
  };
}

async function handleBanPublishCommand(args) {
  const filePath = revocationFilePath(args);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Revocation file not found: ${filePath}. Run "ban" or "unban" first.`);
  }
  const publicKey = resolvePublicKey(args);
  const manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const check = verifyRevocationManifestLocal(manifest, publicKey);
  if (!check.valid) {
    throw new Error(`Refusing to publish invalid/unsigned revocation manifest: ${check.error}`);
  }
  const repoInfo = resolveGithubRepo(args);
  const published = await publishRevocationManifestToGithub(
    manifest,
    repoInfo,
    `chore(license): publish revocation manifest (${manifest.entries.length} entries)`
  );
  return {
    action: 'ban-publish',
    totalBanned: manifest.entries.length,
    updatedAt: manifest.updatedAt,
    published,
  };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  if (command === 'init') {
    const dir = keyDir(args);
    fs.mkdirSync(dir, { recursive: true });
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
    const privateFile = path.join(dir, PRIVATE_KEY_FILE);
    const publicFile = path.join(dir, PUBLIC_KEY_FILE);
    if (fs.existsSync(privateFile)) {
      throw new Error(`Refusing to overwrite existing private key: ${privateFile}`);
    }
    fs.writeFileSync(privateFile, privatePem, { mode: 0o600 });
    fs.writeFileSync(publicFile, publicPem, 'utf8');
    const der = publicKey.export({ type: 'spki', format: 'der' });
    console.log(
      JSON.stringify(
        {
          dir,
          privateKeyFile: privateFile,
          publicKeyFile: publicFile,
          publicKeyBase64Der: der.toString('base64'),
          fingerprintSha256: crypto.createHash('sha256').update(der).digest('hex'),
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'sign') {
    console.log(JSON.stringify(signLicense(args), null, 2));
    return;
  }

  if (command === 'verify') {
    console.log(JSON.stringify(verifyLicense(args), null, 2));
    return;
  }

  if (command === 'migrate-legacy') {
    console.log(JSON.stringify(migrateLegacy(args), null, 2));
    return;
  }

  if (command === 'ban') {
    console.log(JSON.stringify(await handleBanCommand(args), null, 2));
    return;
  }

  if (command === 'unban') {
    console.log(JSON.stringify(await handleUnbanCommand(args), null, 2));
    return;
  }

  if (command === 'ban-list') {
    console.log(JSON.stringify(await handleBanListCommand(args), null, 2));
    return;
  }

  if (command === 'ban-check') {
    console.log(JSON.stringify(await handleBanCheckCommand(args), null, 2));
    return;
  }

  if (command === 'ban-publish') {
    console.log(JSON.stringify(await handleBanPublishCommand(args), null, 2));
    return;
  }

  console.error(
    'Unknown command. Use: init | sign | verify | migrate-legacy | ban | unban | ban-list | ban-check | ban-publish'
  );
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exitCode = 1;
});
