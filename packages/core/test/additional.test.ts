import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { discoverPackages, getDiff, git, listFiles, parseUnifiedDiff, safePath, writeAtomic, writeNew } from '../src/index.js';
import { execFileSync } from 'node:child_process';
describe('core filesystem and Git boundaries', () => {
  it('handles binary, renamed and deleted diff files', () => {
    const files = parseUnifiedDiff('diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\ndiff --git a/old.ts b/old.ts\ndeleted file mode 100644\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n');
    expect(files[0]?.binary).toBe(true); expect(files[1]).toMatchObject({ kind: 'deleted', path: 'old.ts' });
  });
  it('rejects absolute paths and enforces exclusive creation', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'core-extra-'));
    try {
      expect(() => safePath(root, '/etc/passwd')).toThrow();
      expect(await writeNew(path.join(root, 'x'), 'one')).toBe(true); expect(await writeNew(path.join(root, 'x'), 'two')).toBe(false);
      await writeAtomic(path.join(root, 'nested', 'state'), 'safe'); expect(await readFile(path.join(root, 'nested', 'state'), 'utf8')).toBe('safe');
      await mkdir(path.join(root, 'node_modules', 'ignored'), { recursive: true }); await writeFile(path.join(root, 'node_modules', 'ignored', 'x.ts'), '');
      await writeFile(path.join(root, 'a.ts'), ''); expect(await listFiles(root, { extensions: ['.ts'] })).toEqual(['a.ts']);
      await mkdir(path.join(root, 'packages', 'p'), { recursive: true }); await writeFile(path.join(root, 'packages', 'p', 'package.json'), '{"name":"p","version":"1.0.0"}');
      expect((await discoverPackages(root))[0]?.name).toBe('p');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('returns actionable errors outside Git and for missing base branches', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'core-git-'));
    try {
      await expect(git(['status'], root)).rejects.toThrow('not a git repository');
      await expect(getDiff(root)).rejects.toThrow('not a git repository');
      execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
      await expect(getDiff(root, 'missing-base')).rejects.toThrow(/unknown revision|bad revision/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
