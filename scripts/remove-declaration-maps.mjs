import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
for (const root of process.argv.slice(2)) {
  async function clean(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await clean(file);
      else if (entry.isFile() && entry.name.endsWith('.d.ts.map')) await rm(file);
    }
  }
  await clean(path.resolve(root));
}
