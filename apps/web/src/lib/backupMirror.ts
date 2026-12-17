import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

// Publish only a verified copy. Retrying this step must not rotate local snapshots.
export async function mirrorBackupFile(source: string, directory: string): Promise<string> {
  const destination = path.resolve(directory, path.basename(source));
  await fs.promises.mkdir(directory, { recursive: true });
  const [local, secondary] = await Promise.all([
    fs.promises.realpath(path.dirname(source)), fs.promises.realpath(directory),
  ]);
  if (path.relative(local, secondary) === '') throw new Error('الوجهة الثانوية تطابق المجلد المحلي');
  const staging = destination + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.promises.copyFile(source, staging, fs.constants.COPYFILE_EXCL);
    const [sourceHash, mirrorHash] = await Promise.all([
      computeFileSha256(source), computeFileSha256(staging),
    ]);
    if (sourceHash !== mirrorHash) throw new Error('فشل التحقق من تطابق النسخة الثانوية');
    await fs.promises.rename(staging, destination);
    return destination;
  } catch (error) {
    await fs.promises.unlink(staging).catch(() => {});
    throw error;
  }
}
