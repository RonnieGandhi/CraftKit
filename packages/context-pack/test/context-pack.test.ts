import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packContext, registerContextPack, writeContextPack } from '../src/index.js';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'craftkit-context-pack-')));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await mkdir(path.join(root, '.craftkit/decisions'), { recursive: true });
  await writeFile(path.join(root, 'src/auth.ts'), "import { session } from './session.js';\nexport function verifyAuthToken(token: string) { return session.verify(token); }\n");
  await writeFile(path.join(root, 'src/other.ts'), 'export const unrelated = true;\n');
  await writeFile(path.join(root, 'docs/auth.md'), '# Authentication\nHow token verification works.\n');
  await writeFile(path.join(root, '.craftkit/decisions/001-auth.md'), '# Decision\nUse short-lived authentication tokens.\n');
  await writeFile(path.join(root, 'PROGRESS.md'), '# Status\nAuthentication is in progress.\n');
});
afterEach(async () => rm(root, { recursive: true, force: true }));

describe('packContext', () => {
  it('deterministically ranks task matches and extracts symbols and imports', async () => {
    const first = await packContext({ root, task: 'verify authentication token', maxFiles: 3 });
    const second = await packContext({ root, task: 'verify authentication token', maxFiles: 3 });
    expect(first).toEqual(second);
    expect(first.data.includedFiles).toHaveLength(3);
    expect(first.data.totalBytes).toBeGreaterThan(0);
    const auth = first.data.files.find(file => file.path === 'src/auth.ts');
    expect(auth).toMatchObject({ status: 'included', symbols: ['verifyAuthToken'], imports: ['./session.js'] });
    expect(auth?.score).toBeGreaterThan(first.data.files.find(file => file.path === 'src/other.ts')?.score ?? 0);
    expect(first.markdown).toContain("import { session } from './session.js';");
    expect(first.markdown).toContain('## Omitted files');
    expect(first.data.files.map(file => file.path)).toEqual([...first.data.files.map(file => file.path)].sort());
  });

  it('prioritizes explicit files and records whole-file limit omissions', async () => {
    const output = await packContext({ root, task: 'unrelated', paths: ['src/other.ts', 'src'], maxFiles: 1 });
    expect(output.data.includedFiles).toEqual(['src/other.ts']);
    expect(output.data.files.find(file => file.path === 'src/other.ts')?.reasons).toContain('explicit --path selection');
    expect(output.data.omittedFiles).toContain('src/auth.ts');
    const small = await packContext({ root, task: 'authentication', maxBytes: 5 });
    expect(small.data.includedFiles).toEqual([]);
    expect(small.data.totalBytes).toBe(0);
    expect(small.markdown).not.toContain('export function verifyAuthToken');
  });

  it('marks oversized and sensitive files without including them', async () => {
    await writeFile(path.join(root, '.env'), 'TOKEN=do-not-copy\n');
    await writeFile(path.join(root, 'large.ts'), 'x'.repeat(100));
    const output = await packContext({ root, task: 'token', maxFileBytes: 20 });
    expect(output.data.files.find(file => file.path === '.env')?.status).toBe('sensitive');
    expect(output.data.files.find(file => file.path === 'large.ts')?.status).toBe('too-large');
    expect(output.markdown).not.toContain('do-not-copy');
  });

  it('rejects traversal and symlink escapes', async () => {
    const outside = path.join(path.dirname(root), `${path.basename(root)}-outside.txt`);
    await expect(packContext({ root, task: 'anything', paths: [path.relative(root, outside)] })).rejects.toThrow('Path escapes');
    await mkdir(path.join(root, 'escape-target'));
    await symlink(path.join(root, 'escape-target'), path.join(root, 'escape'), 'junction');
    const output = await packContext({ root, task: 'anything' });
    expect(output.markdown).toContain('Only local files are read');
    // listFiles skips symlinks; explicit unusual paths also undergo realpath checks.
    await mkdir(path.join(root, 'linked'));
    await symlink(outside, path.join(root, 'linked/file.weird'));
    const linked = await packContext({ root, task: 'anything', paths: ['linked/file.weird'] });
    expect(linked.data.files[0]?.status).toBe('error');
    expect(linked.data.files[0]?.error).toMatch(/ENOENT/);
    await writeFile(outside, 'outside secret\n');
    try { await expect(packContext({ root, task: 'anything', paths: ['linked/file.weird'] })).rejects.toThrow('Path escapes root'); }
    finally { await rm(outside, { force: true }); }
  });
});

describe('writeContextPack and Commander', () => {
  it('writes separate manifest and Markdown files without content in the manifest', async () => {
    const output = await packContext({ root, task: 'authentication', maxFiles: 1 });
    const written = await writeContextPack(root, '.craftkit/packs/test', output);
    const manifest = JSON.parse(await readFile(written.manifest, 'utf8')) as Record<string, unknown>;
    const bundle = await readFile(written.bundle, 'utf8');
    expect(manifest).not.toHaveProperty('markdown');
    expect(bundle).toBe(output.markdown);
    expect(manifest.data).toEqual(output.data);
    await expect(writeContextPack(root, '../escape', output)).rejects.toThrow('Path escapes');
    await symlink(path.dirname(root), path.join(root, 'output-escape'), 'dir');
    await expect(writeContextPack(root, 'output-escape/pack', output)).rejects.toThrow('symlink');
  });

  it('registers the expected command', () => {
    const command = new Command();
    registerContextPack(command);
    expect(command.commands.map(item => item.name())).toEqual(['context']);
    expect(command.commands[0]?.aliases()).toContain('context-pack');
  });
});
