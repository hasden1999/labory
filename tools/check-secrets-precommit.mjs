#!/usr/bin/env node
/**
 * Labryo Pre-Commit Secret & PHI Guard (AUD-07)
 * ---------------------------------------------
 * Scans staged Git files (`git diff --cached`) and blocks commits containing:
 * - Secret key files (`.env`, `*.key`, `*.pem`, `wa_auth.key`, `device_seal.key`, `backup.key`)
 * - Databases, backups, and PHI stores (`*.db`, `*.sqlite`, `*.labbak`, `lab_store*.json`)
 * - Hardcoded private keys (`BEGIN PRIVATE KEY`), GitHub PATs (`ghp_`/`github_pat_`), or AWS keys
 *
 * Usage:
 *   node tools/check-secrets-precommit.mjs
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const BLOCKED_PATH_PATTERNS = [
  /(^|\/)\.env($|\.(?!example$))/i,
  /(^|\/)secrets\/.*\.(key|pem|json)$/i,
  /(^|\/)(device_seal|backup|wa_auth|license_private)\.key$/i,
  /\.(pem|p12|pfx|key)$/i,
  /(^|\/)lab_store[^/]*\.json$/i,
  /(^|\/)auto_snapshot_[^/]*\.json$/i,
  /(^|\/)whatsapp_auth\//i,
  /\.(db|db-wal|db-shm|sqlite|sqlite3|labbak)$/i,
];

export const BLOCKED_CONTENT_PATTERNS = [
  { name: 'Private Key Block', re: /-----BEGIN (?:RSA |EC |OPENSSH |ED25519 )?PRIVATE KEY-----/ },
  { name: 'GitHub Personal Access Token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: 'GitHub Fine-Grained Token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'AWS Access Key', re: /\bAKIA[0-9A-Z]{16}\b/ },
];

const ALLOWLIST_PATHS = new Set([
  'tools/check-secrets-precommit.mjs',
  'tests/security/phase1_security.test.ts',
]);

function getStagedFiles() {
  try {
    const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
      encoding: 'utf8',
    });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch (err) {
    console.error('[SecretGuard] Failed to inspect git staged files:', err?.message || err);
    process.exit(2);
  }
}

function getStagedContent(filePath) {
  try {
    return execFileSync('git', ['show', `:${filePath}`], {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch {
    return '';
  }
}

export function scanStagedSecrets(files = getStagedFiles()) {
  const violations = [];
  for (const file of files) {
    const normalized = file.replace(/\\/g, '/');
    if (ALLOWLIST_PATHS.has(normalized)) continue;

    for (const pathRe of BLOCKED_PATH_PATTERNS) {
      if (pathRe.test(normalized)) {
        violations.push(`Blocked sensitive path: ${normalized}`);
        break;
      }
    }

    const content = getStagedContent(normalized);
    if (!content) continue;

    for (const pat of BLOCKED_CONTENT_PATTERNS) {
      if (pat.re.test(content)) {
        violations.push(`Detected ${pat.name} in staged file: ${normalized}`);
      }
    }
  }
  return violations;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = getStagedFiles();
  const violations = scanStagedSecrets(files);
  if (violations.length > 0) {
    console.error('\n❌ [Labryo Secret Guard] Commit blocked due to sensitive material:\n');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    console.error('\nRemove or unstage these files before committing.\n');
    process.exit(1);
  }
  console.log(`✅ [Labryo Secret Guard] Passed (${files.length} staged file(s) clean).`);
}
