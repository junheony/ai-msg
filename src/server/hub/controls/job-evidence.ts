import { constants, promises as fs } from 'node:fs';
import path from 'node:path';

/** Snapshot prior evidence before the correction agent starts. Never link mutable originals. */
export async function importJobEvidence(source: string, destination: string): Promise<void> {
  const copied: string[] = [];
  async function copy(relative: string): Promise<void> {
    const from = path.join(source, relative);
    const stat = await fs.lstat(from).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    // Do not traverse links (including links outside the original job) or special files.
    if (!stat || stat.isSymbolicLink()) return;
    const to = path.join(destination, relative);
    if (stat.isDirectory()) {
      await fs.mkdir(to, { recursive: true });
      for (const name of (await fs.readdir(from)).sort()) await copy(path.join(relative, name));
    } else if (stat.isFile()) {
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to, constants.COPYFILE_EXCL);
      // Imported screenshots must not appear to be fresh screenshots of the correction.
      await fs.utimes(to, stat.atime, stat.mtime);
      copied.push(relative);
    }
  }
  for (const dir of ['evidence', 'logs', 'shots', 'screenshots']) await copy(dir);
  for (const name of (await fs.readdir(source)).sort()) {
    if (/\.(?:png|log|txt)$/i.test(name) && !['pid.txt', 'account.txt', 'run.log', 'previous-run.log'].includes(name)) await copy(name);
  }
  // Keep old agent logs distinct from the new process's run.log.
  const log = await fs.lstat(path.join(source, 'run.log')).catch(() => null);
  if (log?.isFile()) {
    await fs.copyFile(path.join(source, 'run.log'), path.join(destination, 'previous-run.log'), constants.COPYFILE_EXCL);
    copied.push('previous-run.log');
  }
  await fs.writeFile(path.join(destination, 'evidence-import.json'), JSON.stringify({ source, copied }, null, 2) + '\n', { flag: 'wx' });
}
