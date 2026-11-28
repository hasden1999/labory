/**
 * Single source of truth for the Labryo canonical catalog sync version.
 * Shared cleanly across `@lab-manager/domain`, `@lab-manager/data`, server SQLite sync,
 * and client `catalogCache.ts` without pulling the 673 KB catalog payload into client bundles.
 */
export const CATALOG_SYNC_VERSION = '2026-11-27-v253-append-only';
