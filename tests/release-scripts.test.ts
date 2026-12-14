import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectArchive } from '../scripts/check-artifacts.mjs';
import { assertRegistryVersionsMissing } from '../scripts/check-registry-versions.mjs';
import { analyzeSecretText } from '../packages/secret-guard/dist/index.js';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true }))); });
async function pack(files: Record<string, string>): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-artifact-source-'));
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-artifact-output-'));
  directories.push(root, output);
  for (const [file, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), content);
  }
  execFileSync('pnpm', ['pack', '--pack-destination', output], { cwd: root, stdio: 'pipe' });
  return path.join(output, 'craftkit-0.1.0.tgz');
}
const manifest = JSON.stringify({ name: 'craftkit', version: '0.1.0', types: './dist/index.d.ts', exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } }, bin: { craftkit: './dist/index.js' } });
const files = { 'package.json': manifest, 'dist/index.js': '#!/usr/bin/env node\nconsole.log("safe");\n', 'dist/index.d.ts': 'export declare const safe: true;\n' };

describe('packed release payload validation', () => {
  it('inspects a real tarball, rejects embedded declaration source text, and prevents secret output', async () => {
    const archive = await pack({ ...files, 'dist/index.d.ts.map': JSON.stringify({ version: 3, sources: ['../types/index.d.ts'], sourcesContent: ['private declaration text'] }) });
    expect(() => inspectArchive(archive)).toThrow('source map embeds source text');
    const withoutMap = await pack(files);
    expect(inspectArchive(withoutMap).manifest.name).toBe('craftkit');
  });

  it('scans decompressed package files rather than trusting a repository scan', async () => {
    const archive = await pack({ ...files, 'README.md': 'Synthetic credential: Bearer abcdef1234567890\n' }); // craftkit-ignore:generic-bearer synthetic archive scanner fixture
    expect(() => inspectArchive(archive)).toThrow(/potential credentials.*README\.md/);
    try { inspectArchive(archive); } catch (error) { expect(String(error)).not.toContain('abcdef1234567890'); }
  });

  it('suppresses only the reviewed bundled TypeScript token-kind false positive', async () => {
    const bundled = execFileSync('tar', ['-xOf', 'artifacts/craftkit-0.1.0.tgz', 'package/dist/index.js'], { encoding: 'utf8', maxBuffer: 16_000_000 });
    const lines = bundled.split(/\r?\n/);
    const finding = analyzeSecretText([{ file: 'package/dist/index.js', text: bundled }]).findings.find(item => item.detector === 'generic-entropy' && item.evidence.startsWith('lastTokenInfo.token.kind:'));
    expect(finding?.fingerprint).toBe('aa6f08a1dfe9e96d');
    const tokenKindLine = finding ? lines[finding.location.line - 1] : undefined;
    expect(tokenKindLine).toMatch(/lastTokenInfo\.token\.kind\s*[:=]/);
    const archive = await pack({ ...files, 'dist/index.js': `#!/usr/bin/env node\n${tokenKindLine}\n` });
    expect(inspectArchive(archive).suppressed).toBe(1);
  });
});

describe('registry publication preflight', () => {
  it('checks all five exact coordinates before allowing a first publication', () => {
    const checked: string[] = [];
    assertRegistryVersionsMissing('0.1.0', coordinate => { checked.push(coordinate); return { status: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found' }; });
    expect(checked).toEqual(['craftkit@0.1.0', '@craftkit/diff-doctor@0.1.0', '@craftkit/handoff@0.1.0', '@craftkit/yagni-police@0.1.0', '@craftkit/seatbelt@0.1.0']);
  });

  it('fails closed on existing versions and registry uncertainty', () => {
    let calls = 0;
    expect(() => assertRegistryVersionsMissing('0.1.0', () => { calls++; return { status: calls === 2 ? 0 : 1, stdout: '', stderr: 'E404 Not Found' }; })).toThrow('@craftkit/diff-doctor@0.1.0');
    expect(calls).toBe(2);
    expect(() => assertRegistryVersionsMissing('0.1.0', () => ({ status: 1, stdout: '', stderr: 'ETIMEDOUT' }))).toThrow(/registry\/network uncertainty/);
  });
});
