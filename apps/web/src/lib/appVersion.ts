/**
 * Edge-safe, Browser-safe, and Node-safe canonical runtime version metadata.
 * Kept strictly free of Prisma/Node/heavy catalog imports so `middleware.ts`
 * (Next.js Edge Runtime) and client bundles can import it with 0 KB bloat.
 *
 * Parity with `package.json`, `apps/{web,desktop}/package.json`, and
 * `packages/core/src/version.ts` is enforced by `tools/verify_build_version.js`
 * and `tools/build-standalone-installer.js`.
 */

export const APP_RUNTIME_VERSION = '2.5.5-beta.1';
export const APP_SCHEMA_VERSION = '153';
export const MIN_COMPATIBLE_WEB_VERSION = '2.5.0';
export const MIN_COMPATIBLE_DESKTOP_SHELL_VERSION = '2.4.0';

export const LABRYO_VERSION_HEADERS = {
  VERSION: 'x-labryo-version',
  SCHEMA_VERSION: 'x-labryo-schema-version',
  MIN_CLIENT_VERSION: 'x-labryo-min-client-version',
} as const;

export function normalizeSemverString(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^v/i, '');
}

/**
 * Compares two SemVer strings (`major.minor.patch[-prerelease]`).
 * Returns `1` if `a > b`, `-1` if `a < b`, `0` if equal.
 */
export function compareSemverVersions(a: string | null | undefined, b: string | null | undefined): number {
  const cleanA = normalizeSemverString(a);
  const cleanB = normalizeSemverString(b);
  if (!cleanA && !cleanB) return 0;
  if (!cleanA) return -1;
  if (!cleanB) return 1;

  const [coreA, preA = ''] = cleanA.split('-', 2);
  const [coreB, preB = ''] = cleanB.split('-', 2);
  const partsA = coreA.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = coreB.split('.').map((n) => parseInt(n, 10) || 0);

  const maxLen = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < maxLen; i++) {
    const na = partsA[i] || 0;
    const nb = partsB[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }

  // Stable release is newer than a prerelease of the same core version
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  if (preA === preB) return 0;
  return preA.localeCompare(preB, undefined, { numeric: true });
}
