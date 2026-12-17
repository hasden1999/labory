import path from 'node:path';
import os from 'node:os';
import { getIsolatedE2eEnv } from '../e2e/harness/isolatedSqlite';

export async function goldenFixtureUrl() {
  const dir = process.env.LABRYO_GOLDEN_DIR;
  if (dir && path.dirname(dir) === os.tmpdir() && path.basename(dir).startsWith('labryo-e2e-suite-')) {
    return `file:${path.join(dir, 'lab.db').replace(/\\/g, '/')}`;
  }
  const { dbPath } = await getIsolatedE2eEnv();
  return `file:${dbPath.replace(/\\/g, '/')}`;
}
