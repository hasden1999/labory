import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { writeFileAtomicDurable } from './atomicFile';
import {
  createBackupSessionToken,
  verifyBackupSessionToken,
  BACKUP_SESSION_TTL_MS,
  timingSafeEqualStr,
} from './backupTokenUtils';

export { createBackupSessionToken, verifyBackupSessionToken };

function resolveSecretPaths(): { secretDir: string; secretFile: string } {
  const dataDir = process.env.LABRYO_DATA_DIR
    ? path.resolve(process.env.LABRYO_DATA_DIR)
    : process.env.VERCEL
      ? path.join('/tmp', 'labryo_data')
      : path.resolve(
          process.cwd().includes('apps')
            ? process.cwd()
            : path.join(process.cwd(), 'apps', 'web'),
          'data'
        );
  const secretDir = path.join(dataDir, 'secrets');
  return {
    secretDir,
    secretFile: path.join(secretDir, 'backup.key'),
  };
}

let lastAutoSecretFile: string | null = null;
let lastAutoSecretValue: string | null = null;

/**
 * Reads `process.env.BACKUP_ADMIN_SECRET`. If not configured externally,
 * reads or generates a persistent 32-byte random hex key at `<DATA_DIR>/secrets/backup.key`,
 * caches it into `process.env.BACKUP_ADMIN_SECRET`, and returns it.
 */
export function getOrCreateBackupSecret(): string {
  const { secretDir, secretFile } = resolveSecretPaths();
  const existing = (process.env.BACKUP_ADMIN_SECRET || '').trim();
  const isFromSameAutoSource =
    lastAutoSecretValue !== null &&
    existing === lastAutoSecretValue &&
    lastAutoSecretFile === secretFile;
  const isExplicitExternalSecret =
    existing.length > 0 && (lastAutoSecretValue === null || existing !== lastAutoSecretValue);

  if (isExplicitExternalSecret || isFromSameAutoSource) {
    return existing;
  }

  try {
    if (fs.existsSync(secretFile)) {
      const stored = fs.readFileSync(secretFile, 'utf-8').trim();
      if (stored.length >= 32) {
        lastAutoSecretFile = secretFile;
        lastAutoSecretValue = stored;
        process.env.BACKUP_ADMIN_SECRET = stored;
        return stored;
      }
    }
  } catch {}

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    if (!fs.existsSync(secretDir)) {
      fs.mkdirSync(secretDir, { recursive: true });
    }
    writeFileAtomicDurable(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {}

  lastAutoSecretFile = secretFile;
  lastAutoSecretValue = generated;
  process.env.BACKUP_ADMIN_SECRET = generated;
  return generated;
}

/**
 * Synchronous verification for Node.js route handlers (`backupSecurity.ts`).
 */
export function verifyBackupSessionTokenSync(
  token: string | null | undefined,
  secret: string
): boolean {
  if (!token || !secret) return false;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  if (!clean) return false;

  if (timingSafeEqualStr(clean, secret)) return true;

  if (!clean.startsWith('lbs1.')) return false;
  const parts = clean.split('.');
  if (parts.length !== 4) return false;

  const [, issuedAtStr, nonce, providedSig] = parts;
  const issuedAt = Number(issuedAtStr);
  if (!Number.isFinite(issuedAt) || !nonce || !providedSig) return false;
  if (Math.abs(Date.now() - issuedAt) > BACKUP_SESSION_TTL_MS) return false;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${issuedAtStr}.${nonce}`)
    .digest('hex');

  return timingSafeEqualStr(providedSig, expectedSig);
}
