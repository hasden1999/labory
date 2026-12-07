import { PrismaClient } from '@prisma/client';
import path from 'path';
import fs from 'fs';

let prismaInstance: PrismaClient | null = null;
let walConfigured = false;

export function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('file:')) {
    const rawPath = process.env.DATABASE_URL.replace(/^file:/, '').split('?')[0];
    if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
      return process.env.DATABASE_URL;
    }
  }

  const webPrismaDir = path.resolve(__dirname, '..', '..', '..', '..', 'apps', 'web', 'prisma');
  const candidates = [
    process.env.LABRYO_DATA_DIR ? path.resolve(process.env.LABRYO_DATA_DIR) : null,
    path.resolve(process.cwd(), 'apps', 'web', 'prisma'),
    path.resolve(process.cwd(), 'prisma'),
    path.resolve(process.cwd(), 'apps', 'web', 'data'),
    path.resolve(process.cwd(), 'data'),
    webPrismaDir,
  ].filter(Boolean) as string[];

  let dbFile = '';
  for (const dir of candidates) {
    const candidate = path.join(dir, 'lab.db');
    if (fs.existsSync(candidate)) {
      try {
        const stat = fs.statSync(candidate);
        if (stat.size > 10000) {
          dbFile = candidate;
          break;
        }
      } catch {}
    }
  }

  if (!dbFile) {
    dbFile = path.join(webPrismaDir, 'lab.db');
  }

  const normalized = dbFile.replace(/\\/g, '/');
  return `file:${normalized}?connection_limit=1&busy_timeout=10000`;
}

export function getPrismaClient(): PrismaClient {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient({
      datasources: {
        db: {
          url: resolveDatabaseUrl(),
        },
      },
    });
  }
  return prismaInstance;
}

export const prisma = getPrismaClient();

/**
 * AUD-129: Synchronized with the primary SQLite PRAGMA setup (Prisma 5 `$queryRawUnsafe` for PRAGMAs,
 * durable `synchronous = FULL`, `foreign_keys = ON`, `busy_timeout = 10000`, Win32 `mmap_size = 0`).
 */
export async function initDbWAL(): Promise<void> {
  if (walConfigured) return;
  const p = getPrismaClient();
  try {
    await p.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await p.$queryRawUnsafe('PRAGMA synchronous = FULL;');
    await p.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
    await p.$queryRawUnsafe('PRAGMA busy_timeout = 10000;');
    await p.$queryRawUnsafe('PRAGMA cache_size = -64000;');
    await p.$queryRawUnsafe('PRAGMA temp_store = MEMORY;');
    if (process.platform === 'win32') {
      await p.$queryRawUnsafe('PRAGMA mmap_size = 0;');
    }
    walConfigured = true;
  } catch (error) {
    console.error('[Core DB] Failed to configure SQLite Pragmas:', error);
  }
}

export async function checkpointDbWAL(): Promise<void> {
  const p = getPrismaClient();
  try {
    await p.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (error) {
    console.error('[Core DB] Failed to checkpoint WAL journal:', error);
  }
}
