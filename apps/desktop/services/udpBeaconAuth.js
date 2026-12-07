'use strict';

/**
 * Signed UDP 41234 LAN Discovery Beacon & Server Identity Pinning (AUD-48).
 *
 * Prevents rogue hosts on shared Wi-Fi / LAN from spoofing `LABRYO_LIMS` UDP discovery
 * replies or silently hijacking a paired client's `lan-client.json` `serverUrl` / `serverId`.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const UDP_BEACON_TTL_MS = 120_000; // 2 minutes clock-skew tolerance

function computeServerKeyFingerprint(secret) {
  if (!secret || typeof secret !== 'string') return '';
  return crypto.createHash('sha256').update(`labryo-udp-fp-v1:${secret}`, 'utf8').digest('hex').slice(0, 32);
}

/**
 * Canonical signing payload for UDP 41234 beacon replies.
 */
function canonicalizeBeaconFields(fields) {
  const ips = Array.isArray(fields.ips) ? fields.ips.map(String).sort().join(',') : '';
  return [
    'LABRYO_UDP_V2',
    String(fields.serverId || '').trim(),
    String(fields.hostname || '').trim(),
    String(Number(fields.port) || 0),
    ips,
    String(fields.fingerprint || '').trim(),
    String(Number(fields.ts) || 0),
    String(fields.nonce || '').trim(),
    String(fields.challenge || '').trim(),
  ].join('|');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b || a.length !== b.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Loads or generates the host's persistent UDP beacon HMAC secret under `<dataDir>/secrets/udp_beacon.key`.
 * Optionally seals/unseals via Electron DPAPI (`windowsAclHelper.readOrMigrateDpapiSecretFile`).
 */
function resolveOrCreateUdpBeaconSecret(dataDir, options = {}) {
  if (process.env.LABRYO_UDP_BEACON_SECRET && process.env.LABRYO_UDP_BEACON_SECRET.trim().length >= 32) {
    return process.env.LABRYO_UDP_BEACON_SECRET.trim();
  }
  if (!dataDir) {
    return crypto.randomBytes(32).toString('hex');
  }
  const keyPath = path.join(path.resolve(dataDir), 'secrets', 'udp_beacon.key');
  const aclHelper = options.aclHelper || null;
  if (aclHelper && typeof aclHelper.readOrMigrateDpapiSecretFile === 'function') {
    try {
      const secret = aclHelper.readOrMigrateDpapiSecretFile(keyPath, {
        safeStorage: options.safeStorage,
        writeFileAtomic: options.writeFileAtomic,
        generateSecret: () => crypto.randomBytes(32).toString('hex'),
      });
      if (secret && secret.length >= 32) return secret;
    } catch {}
  }

  try {
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing && !existing.startsWith('DPAPIv1:') && existing.length >= 32) {
        return existing;
      }
    }
  } catch {}

  const created = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
    if (typeof options.writeFileAtomic === 'function') {
      options.writeFileAtomic(keyPath, created, 'utf8');
    } else {
      fs.writeFileSync(keyPath, created, { encoding: 'utf8', mode: 0o600 });
    }
  } catch {}
  return created;
}

/**
 * Builds a signed UDP discovery response packet.
 */
function signUdpBeaconPayload(payload, secret, options = {}) {
  const ts = Number.isFinite(Number(options.ts)) ? Math.trunc(Number(options.ts)) : Date.now();
  const nonce = typeof options.nonce === 'string' && options.nonce ? options.nonce : crypto.randomBytes(12).toString('hex');
  const challenge = typeof options.challenge === 'string' ? options.challenge.trim().slice(0, 64) : '';
  const fingerprint = computeServerKeyFingerprint(secret);

  const base = {
    service: 'LABRYO_LIMS',
    protocolVersion: 2,
    serverId: String(payload.serverId || '').trim(),
    hostname: String(payload.hostname || '').trim(),
    port: Number(payload.port) || 8080,
    ips: Array.isArray(payload.ips) ? payload.ips.map(String) : [],
    fingerprint,
    ts,
    nonce,
    ...(challenge ? { challenge } : {}),
  };

  const canonical = canonicalizeBeaconFields(base);
  const sig = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');

  return {
    ...base,
    sig,
  };
}

/**
 * Verifies a received UDP beacon packet on the LAN Client.
 * - Rejects malformed packets, invalid ports, stale timestamps, or mismatched challenges.
 * - When `expectedServerId` / `expectedFingerprint` is pinned in `lan-client.json`, strictly enforces match.
 * - When `sharedSecret` is known (e.g. unit test or pre-shared LAN secret), verifies HMAC-SHA256 strictly.
 */
function verifyUdpBeaconPayload(parsed, options = {}) {
  if (!parsed || typeof parsed !== 'object' || parsed.service !== 'LABRYO_LIMS') {
    return { valid: false, reason: 'invalid_service' };
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { valid: false, reason: 'invalid_port' };
  }
  const serverId = typeof parsed.serverId === 'string' ? parsed.serverId.trim() : '';
  const fingerprint = typeof parsed.fingerprint === 'string' ? parsed.fingerprint.trim().toLowerCase() : '';
  const sig = typeof parsed.sig === 'string' ? parsed.sig.trim().toLowerCase() : '';

  if (options.requireSigned !== false) {
    if (!serverId) {
      return { valid: false, reason: 'missing_server_id' };
    }
    if (!/^[0-9a-f]{32}$/.test(fingerprint)) {
      return { valid: false, reason: 'missing_or_invalid_fingerprint' };
    }
    if (!/^[0-9a-f]{64}$/.test(sig)) {
      return { valid: false, reason: 'missing_or_invalid_signature' };
    }
    const ts = Number(parsed.ts);
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > UDP_BEACON_TTL_MS) {
      return { valid: false, reason: 'stale_or_invalid_timestamp' };
    }
    if (options.expectedChallenge) {
      if (String(parsed.challenge || '').trim() !== String(options.expectedChallenge).trim()) {
        return { valid: false, reason: 'challenge_mismatch' };
      }
    }
  }

  if (options.sharedSecret) {
    const expectedFp = computeServerKeyFingerprint(options.sharedSecret);
    if (!timingSafeHexEqual(fingerprint, expectedFp)) {
      return { valid: false, reason: 'fingerprint_mismatch' };
    }
    const canonical = canonicalizeBeaconFields(parsed);
    const expectedSig = crypto
      .createHmac('sha256', options.sharedSecret)
      .update(canonical, 'utf8')
      .digest('hex');
    if (!timingSafeHexEqual(sig, expectedSig)) {
      return { valid: false, reason: 'hmac_signature_invalid' };
    }
  }

  const expectedServerId = typeof options.expectedServerId === 'string' ? options.expectedServerId.trim() : '';
  if (expectedServerId && serverId && serverId !== expectedServerId) {
    return { valid: false, reason: 'pinned_server_id_mismatch' };
  }

  const expectedFingerprint =
    typeof options.expectedFingerprint === 'string' ? options.expectedFingerprint.trim().toLowerCase() : '';
  if (expectedFingerprint && fingerprint && !timingSafeHexEqual(fingerprint, expectedFingerprint)) {
    return { valid: false, reason: 'pinned_fingerprint_mismatch' };
  }

  return {
    valid: true,
    serverId,
    fingerprint,
    signed: /^[0-9a-f]{64}$/.test(sig),
  };
}

/**
 * Guards `lan-client.json` persistence against silent server hijacking (AUD-48).
 * Refuses overwriting a pinned `serverId` or `serverFingerprint` unless `allowServerSwitch: true`
 * (explicit manual user action in the LAN Setup UI).
 */
function canUpdateLanClientConfig(existingConfig, nextPatch, options = {}) {
  const allowServerSwitch = Boolean(options.allowServerSwitch);
  if (allowServerSwitch) {
    return { allowed: true };
  }
  const existing = existingConfig && typeof existingConfig === 'object' ? existingConfig : {};
  const patch = nextPatch && typeof nextPatch === 'object' ? nextPatch : {};

  const prevId = typeof existing.serverId === 'string' ? existing.serverId.trim() : '';
  const nextId = typeof patch.serverId === 'string' ? patch.serverId.trim() : '';
  if (prevId && nextId && prevId !== nextId) {
    return {
      allowed: false,
      reason: 'server_id_mismatch',
      detail: `Refused automatic server switch from ${prevId} to ${nextId} without explicit user confirmation`,
    };
  }

  const prevFp =
    typeof existing.serverFingerprint === 'string' ? existing.serverFingerprint.trim().toLowerCase() : '';
  const nextFp =
    typeof patch.serverFingerprint === 'string' ? patch.serverFingerprint.trim().toLowerCase() : '';
  if (prevFp && nextFp && !timingSafeHexEqual(prevFp, nextFp)) {
    return {
      allowed: false,
      reason: 'server_fingerprint_mismatch',
      detail: 'Refused automatic server switch due to server signing fingerprint mismatch',
    };
  }

  return { allowed: true };
}

module.exports = {
  UDP_BEACON_TTL_MS,
  computeServerKeyFingerprint,
  canonicalizeBeaconFields,
  resolveOrCreateUdpBeaconSecret,
  signUdpBeaconPayload,
  verifyUdpBeaconPayload,
  canUpdateLanClientConfig,
};
