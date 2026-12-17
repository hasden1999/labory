import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { prepareSqliteFixture } from '../helpers/prepareSqliteFixture.mjs';

const cli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const schema = path.resolve('apps/web/prisma/schema.prisma');

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labryo-qa01-'));
  try {
    assert.throws(() => prepareSqliteFixture(path.join(os.tmpdir(), 'outside.db')), /temporary/);
    const occupied = path.join(root, 'occupied.db');
    fs.writeFileSync(occupied, 'keep');
    assert.throws(() => prepareSqliteFixture(occupied), /Refusing/);
    assert.equal(fs.readFileSync(occupied, 'utf8'), 'keep');
    for (const [index, id] of [...'ABCDDCBA'].entries()) {
      const dir = path.join(root, index + ('CD'.includes(id) ? '-مجلد' : '-test'));
      fs.mkdirSync(dir);
      const file = path.join(dir, 'fixture.db');
      if ('BD'.includes(id)) fs.closeSync(fs.openSync(file, 'wx'));
      const url = prepareSqliteFixture(file);
      assert.equal(fs.statSync(file).size, 0);
      execFileSync(process.execPath, [cli, 'db', 'push', '--schema', schema, '--skip-generate'], {
        windowsHide: true, timeout: 90000, stdio: 'pipe',
        env: { ...process.env, DATABASE_URL: url, LABRYO_DATA_DIR: dir },
      });
      assert.ok(fs.statSync(file).size > 0);
      const db = new PrismaClient({ datasources: { db: { url } } });
      try {
        assert.deepEqual(await db.$queryRawUnsafe('PRAGMA quick_check'), [{ quick_check: 'ok' }]);
        const data = { key: 'qa01', valueJson: JSON.stringify({ index, id }) };
        await db.systemKV.create({ data });
        const row = await db.systemKV.findUniqueOrThrow({ where: { key: data.key } });
        assert.equal(row.valueJson, data.valueJson);
      } finally {
        await db.$disconnect();
      }
      console.log(`[QA-01] ${index + 1}/8 ${id} PASS`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
