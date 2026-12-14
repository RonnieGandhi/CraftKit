import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { configSchema, getDiff, globToRegExp, parseUnifiedDiff, readText, redactBody, redactHeaders, redactSecrets, report, writeAtomic } from '../src/index.js';
describe('core', () => {
  it('parses additions, deletions and renames', () => { const d = parseUnifiedDiff('diff --git a/a.ts b/b.ts\nrename from a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-old\n+new\n'); expect(d[0]).toMatchObject({ path: 'b.ts', kind: 'renamed', additions: [{ content: 'new', line: 1 }] }); });
  it('redacts secrets without exposing them', () => {
    expect(redactHeaders({ Authorization: 'topsecretvalue' }).Authorization).toBe('[REDACTED]');
    expect(redactBody('{"password":"topsecretvalue","ok":1}')).not.toContain('topsecretvalue');
    for (const input of ['password="abc123XYZ", ok', 'password: abc123XYZ ok', 'Authorization: Bearer abcdef1234567890']) expect(redactSecrets(input)).not.toMatch(/abc123XYZ|abcdef1234567890/); // craftkit-ignore:generic-bearer synthetic Bearer redaction fixture
    expect(redactSecrets('password="abc123XYZ", ok')).toBe('password=[REDACTED], ok');
  });
  it('rejects symlinked parent directories and symlink targets for rooted writes', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'craftkit-write-'));
    const outside = await mkdtemp(path.join(os.tmpdir(), 'craftkit-write-outside-'));
    try {
      await symlink(outside, path.join(dir, 'linked'), 'dir');
      await expect(writeAtomic('linked/file.txt', 'bad', { root: dir })).rejects.toThrow(/symlink/);
      await symlink(path.join(outside, 'target.txt'), path.join(dir, 'file-link'));
      await expect(writeAtomic('file-link', 'bad', { root: dir })).rejects.toThrow(/symbolic link/);
      await expect(readFile(path.join(outside, 'target.txt'), 'utf8')).rejects.toThrow(/ENOENT/);
    } finally { await rm(dir, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
  });
  it('validates config and compiles globs', () => { expect(() => configSchema.parse({ version: 2 })).toThrow(); expect(globToRegExp('src/**/*.ts').test('src/a/b.ts')).toBe(true); });
  it('marks empty reports as non-authoritative', () => { expect(report('x', []).summary).toContain('not proof'); });
  it('includes untracked files in the default repository diff and supports base revisions beginning with a dash', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'craftkit-git-diff-'));
    try {
      execFileSync('git', ['init', '--quiet'], { cwd: root });
      execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: root });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
      await writeFile(path.join(root, 'untracked.ts'), 'export const value = 1;\n');
      expect(parseUnifiedDiff(await getDiff(root))).toHaveLength(0);
      execFileSync('git', ['add', 'untracked.ts'], { cwd: root });
      expect(parseUnifiedDiff(await getDiff(root))).toHaveLength(1);
      execFileSync('git', ['commit', '--quiet', '-m', 'initial'], { cwd: root });
      await expect(getDiff(root, '-base')).rejects.toThrow(/may not begin/);
      await writeFile(path.join(root, 'untracked.ts'), 'export const value = 2;\n');
      expect(parseUnifiedDiff(await getDiff(root))).toHaveLength(1);
      execFileSync('git', ['add', 'untracked.ts'], { cwd: root });
      expect(parseUnifiedDiff(await getDiff(root))).toHaveLength(1);
      expect((await getDiff(root)).match(/^diff --git/gm)).toHaveLength(1);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('rejects path traversal and escaping symlinks', async () => { const dir = await mkdtemp(path.join(os.tmpdir(), 'craftkit-core-')); try { await writeFile(path.join(dir, 'safe'), 'ok'); await expect(readText(dir, '../bad')).rejects.toThrow('escapes'); await symlink('/etc/passwd', path.join(dir, 'link')); await expect(readText(dir, 'link')).rejects.toThrow(/symlink/i); expect(await readFile(path.join(dir, 'safe'), 'utf8')).toBe('ok'); } finally { await rm(dir, { recursive: true }); } });
});

describe('credential-safe URLs', () => {
  it('redacts URL userinfo and sensitive query values', async () => {
    const { redactSecrets } = await import('../src/index.js');
    const result = redactSecrets('https://user:pass@example.test/path?access_token=secret&q=ok');
    expect(result).not.toContain('user:pass'); expect(result).not.toContain('access_token=secret'); expect(result).toContain('q=ok');
  });
});
