import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
it('executes main through a global-style symlink', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-link-'));
  try {
    const link = path.join(directory, 'craftkit');
    await fs.symlink(path.resolve('packages/cli/dist/index.js'), link);
    const result = spawnSync(link, ['--version'], { encoding: 'utf8' });
    expect(result.status).toBe(0); expect(result.stdout.trim()).toBe('0.1.0');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
