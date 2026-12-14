import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const repositoryRoot = path.resolve(packageRoot, '../..');
await mkdir(path.join(packageRoot, 'dist/assets'), { recursive: true });
for (const directory of ['integrations', 'skills']) await cp(path.join(repositoryRoot, directory), path.join(packageRoot, 'dist/assets', directory), { recursive: true });
