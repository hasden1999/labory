import crypto from 'node:crypto';
import { getDeviceTokenSecret } from './networkDeviceManager';

const SENSITIVE_VERIFY_TEST_PATTERNS: RegExp[] = [
  /\bhiv\b/i,
  /\bhcv\b/i,
  /\bhbsag\b/i,
  /\bhbv\b/i,
  /\bhepatitis\b/i,
  /\bsyphilis\b/i,
  /\bvdrl\b/i,
  /\btpha\b/i,
  /\brpr\b/i,
  /\bhsv\b/i,
  /\bhpv\b/i,
  /\bchlamydia\b/i,
  /\bgonorrhea\b/i,
  /\btrichomonas\b/i,
  /\b(?:std|sti)\b/i,
  /\b(?:b|beta)[\s-]*hcg\b/i,
  /β[\s-]*hcg/i,
  /\bpregnancy\b/i,
  /\bsfa\b/i,
  /\bseminal\b/i,
  /\bsemen\b/i,
  /\bsperm\b/i,
  /\b(?:drug|opioid|cannabis|thc|amphetamine|cocaine|benzodiazepine|morphine|tramadol|alcohol|toxicology)\b/i,
  /إيدز|ايدز|سائل\s*منوي|حمل\s*رقمي|مخدرات|زهري|كبد\s*وبائي/i,
];

function normalizeVerifyDate(createdAt: Date | string | number | null | undefined): string {
  if (!createdAt) return 'unknown';
  try {
    const d = createdAt instanceof Date ? createdAt : new Date(createdAt);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 19);
    }
  } catch {}
  return String(createdAt).slice(0, 19);
}

/**
 * Computes a deterministic 96-bit (24-hex) HMAC-SHA256 verification token for public QR links (AUD-127).
 * Derived without any database schema changes using the installation's persistent device seal key.
 */
export function computeSampleVerifyToken(
  sampleId: string,
  createdAt: Date | string | number | null | undefined
): string {
  const secret = getDeviceTokenSecret();
  const payload = `verify:v1:${String(sampleId || '').trim()}|${normalizeVerifyDate(createdAt)}`;
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex').slice(0, 24);
}

/**
 * Constant-time HMAC verification for `?t=<sig>` query tokens on `/api/verify/[id]`.
 */
export function verifySampleVerifyToken(
  sampleId: string,
  createdAt: Date | string | number | null | undefined,
  providedToken: string | null | undefined
): boolean {
  const clean = typeof providedToken === 'string' ? providedToken.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{24}$/.test(clean)) return false;
  const expected = computeSampleVerifyToken(sampleId, createdAt);
  try {
    return crypto.timingSafeEqual(Buffer.from(clean, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Redacts clinically sensitive test names (infectious serology, pregnancy, fertility, toxicology)
 * from the unauthenticated public verification endpoint (AUD-127).
 */
export function redactSensitiveVerifyTestName(rawName: unknown): string {
  const name = String(rawName || '').trim();
  if (!name) return 'Clinical Laboratory Test';
  if (SENSITIVE_VERIFY_TEST_PATTERNS.some((re) => re.test(name))) {
    return 'Confidential Clinical Test';
  }
  return name;
}
