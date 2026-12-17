import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Prisma 5 can fail before creating a missing SQLite file on Windows.
// Only accept empty fixtures inside the test suite's temporary directories.
export function prepareSqliteFixture(file) {
  const parent = fs.realpathSync(path.dirname(file));
  const relative = path.relative(fs.realpathSync(os.tmpdir()), parent);
  if (!path.isAbsolute(file) || !/^labryo-[^/\\]+/.test(relative) || !/\.db$/.test(file)) {
    throw new Error('Expected a temporary Labryo SQLite fixture');
  }
  const target = path.join(parent, path.basename(file));
  try {
    fs.closeSync(fs.openSync(target, 'wx'));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.size !== 0 || stat.nlink !== 1) {
      throw new Error('Refusing to reuse a nonempty or linked SQLite fixture');
    }
  }
  return `file:${target.replace(/\\/g, '/')}`;
}
