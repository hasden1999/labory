import { FastifyInstance } from 'fastify';
import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { prisma } from '../prisma';

const BACKUP_DIR = path.join(process.cwd(), 'backups');

export function initBackupCron() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }

  // Schedule daily backup at midnight (00:00)
  cron.schedule('0 0 * * *', async () => {
    await runBackupSnapshot();
  });
}

export async function runBackupSnapshot(): Promise<string> {
  if (!fs.existsSync(BACKUP_DIR)) {
    await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFileName = `lab_backup_${timestamp}.db`;
  const destPath = path.join(BACKUP_DIR, backupFileName);
  const sanitizedDestPath = destPath.replace(/\\/g, '/');

  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${sanitizedDestPath}'`);
    console.log(`Database backup snapshot created: ${backupFileName}`);

    // Prune old backups to prevent unbounded disk growth (keep latest 14 snapshots)
    try {
      const allFiles = await fs.promises.readdir(BACKUP_DIR);
      const dbSnapshots = (
        await Promise.all(
          allFiles
            .filter((f) => f.startsWith('lab_backup_') && f.endsWith('.db'))
            .map(async (f) => {
              const fullPath = path.join(BACKUP_DIR, f);
              const stats = await fs.promises.stat(fullPath);
              return { path: fullPath, mtime: stats.mtime.getTime() };
            })
        )
      ).sort((a, b) => b.mtime - a.mtime);

      if (dbSnapshots.length > 14) {
        for (const old of dbSnapshots.slice(14)) {
          try {
            await fs.promises.unlink(old.path);
          } catch {}
        }
      }
    } catch (pruneErr) {
      console.warn('Backup pruning notice:', pruneErr);
    }

    return backupFileName;
  } catch (error) {
    console.error('Backup failed:', error);
    return '';
  }
}

export async function backupRoutes(fastify: FastifyInstance) {
  fastify.post('/backup/run', { onRequest: [fastify.authenticate, fastify.requireOwner] }, async (request, reply) => {
    const fileName = await runBackupSnapshot();
    if (!fileName) {
      return reply.status(500).send({ message: 'فشل إنشاء النسخة الاحتياطية' });
    }
    return reply.send({
      message: 'تم إنشاء النسخة الاحتياطية بنجاح!',
      fileName,
    });
  });

  fastify.get('/backup/list', { onRequest: [fastify.authenticate, fastify.requireOwner] }, async (request, reply) => {
    if (!fs.existsSync(BACKUP_DIR)) {
      return reply.send([]);
    }

    try {
      const dirEntries = await fs.promises.readdir(BACKUP_DIR);
      const files = await Promise.all(
        dirEntries.map(async (f) => {
          const stats = await fs.promises.stat(path.join(BACKUP_DIR, f));
          return {
            fileName: f,
            sizeBytes: stats.size,
            createdAt: stats.birthtime,
          };
        })
      );

      return reply.send(files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
    } catch (err) {
      console.error('Failed to list backups:', err);
      return reply.send([]);
    }
  });
}
