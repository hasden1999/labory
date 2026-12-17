import { prepareSqliteFixture } from '../../helpers/prepareSqliteFixture.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const _require = createRequire(import.meta.url);

export function clampMargin(val: unknown, min: number, max: number, fallback: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export interface IsolatedE2eEnv {
  tmpDir: string;
  dbPath: string;
  repos: typeof import('../../../apps/web/src/lib/repos');
  getBarcodeRoute: (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
  getPrintRoute: (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
  putResultsRoute: (req: Request, ctx: { params: { id: string } }) => Promise<Response>;
}

let _envPromise: Promise<IsolatedE2eEnv> | null = null;

/**
 * Provisions a single isolated SQLite DB in os.tmpdir() for all E2E suites that exercise
 * live repos and Next.js route handlers, preventing any mutation of apps/web/prisma/lab.db.
 */
export function getIsolatedE2eEnv(): Promise<IsolatedE2eEnv> {
  if (!_envPromise) {
    _envPromise = (async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-e2e-suite-'));
      const dbPath = path.join(tmpDir, 'lab.db');
      const dbUrl = prepareSqliteFixture(dbPath);
      const prismaCli = _require.resolve('prisma/build/index.js', { paths: [process.cwd()] });
      const schemaPath = path.resolve(process.cwd(), 'apps/web/prisma/schema.prisma');

      execFileSync(
        process.execPath,
        [prismaCli, 'db', 'push', '--schema', schemaPath, '--skip-generate', '--accept-data-loss'],
        { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: 'ignore', windowsHide: true }
      );

      process.env.DATABASE_URL = dbUrl;
      process.env.LABRYO_DATA_DIR = tmpDir;

      const repos = await import('../../../apps/web/src/lib/repos');
      const { ensureSqliteCatalogSynced } = await import('../../../apps/web/src/lib/sqliteSync');
      await repos.ensureDbReady();
      await ensureSqliteCatalogSynced();

      const { GET: getBarcodeRoute } = await import('../../../apps/web/src/app/api/samples/[id]/barcode/route');
      const { GET: getPrintRoute } = await import('../../../apps/web/src/app/api/samples/[id]/print/route');
      const { PUT: putResultsRoute } = await import('../../../apps/web/src/app/api/samples/[id]/results/route');

      process.once('exit', () => {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
      });

      return {
        tmpDir,
        dbPath,
        repos,
        getBarcodeRoute,
        getPrintRoute,
        putResultsRoute,
      };
    })();
  }
  return _envPromise;
}
