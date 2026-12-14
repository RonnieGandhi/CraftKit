import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeSecretText, analyzeSecrets, globMatch, scanText, scanTextWithLineNumbers, shannonEntropy } from '../src/index.js';

// Construct test material at runtime so test source and reports never contain a complete credential.
const testToken = ['ghp', 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ'].join('_');
const testKeyBody = ['MC4CAQAwBQYDK2VwBCIEIB', 'abcdefghijklmnopqrstuvwxyz1234567890'].join('');
// Synthetic incomplete key material for parser tests only; not a usable credential.
const testPrivateKey = [`-----BEGIN ${'PRIVATE KEY'}-----`, testKeyBody, `-----END ${'PRIVATE KEY'}-----`].join('\n');
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('text scanning', () => {
  it('detects a provider credential without retaining its full value', () => {
    const result = scanText(`export const token = "${testToken}";`, { file: 'src/config.ts' });
    expect(result.status).toBe('findings');
    expect(result.findings.some(item => item.detector === 'github-token')).toBe(true);
    expect(JSON.stringify(result)).not.toContain(testToken);
    expect(JSON.stringify(result)).toContain('[REDACTED]');
    expect(result.findings[0]?.location).toEqual({ file: 'src/config.ts', line: 1 });
  });

  it('detects multiline private keys and redacts the entire block', () => {
    const result = scanText(`before\n${testPrivateKey}\nafter`, { file: 'key.pem' });
    expect(result.findings.map(item => item.detector)).toContain('private-key');
    expect(result.findings[0]?.location.line).toBe(2);
    expect(JSON.stringify(result)).not.toContain(testKeyBody);
    expect(JSON.stringify(result)).not.toContain('BEGIN PRIVATE KEY');
  });

  it('finds high-entropy assignments but ignores placeholders and ordinary values', () => {
    const highEntropy = 'aB3dE5gH7jK9mN2pQ4rS6tU8vW';
    const result = scanText(`const apiSecret = "${highEntropy}";\nconst password = "change-me";\nconst token = "ordinary-lowercase-value";`); // craftkit-ignore: synthetic high-entropy fixture
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.detector).toBe('generic-entropy');
    expect(JSON.stringify(result)).not.toContain(highEntropy);
  });

  it('does not mistake telemetry fields, identifiers, or regular expressions for credentials', () => {
    expect(scanText('const cacheCreationTokens = value.input;\nconst COMMON_TOKEN = /ghp_[A-Za-z0-9]{20,}/g;').findings).toEqual([]);
  });

  it('supports inline, next-line, fingerprint, and structured suppressions', () => {
    const inline = scanText(`const token = "${testToken}"; // craftkit-ignore`);
    expect(inline.findings).toHaveLength(0);
    expect(inline.data.suppressed).toBeGreaterThan(0);
    const next = scanText(`// craftkit-ignore-next-line\nconst token = "${testToken}";`);
    expect(next.findings).toHaveLength(0);
    const detected = scanText(testToken);
    const fingerprint = detected.findings[0]?.fingerprint;
    expect(fingerprint).toBeDefined();
    expect(scanText(testToken, { suppressions: [fingerprint ?? ''] }).findings).toHaveLength(0);
    expect(scanText(testToken, { file: 'a.ts', suppressions: [{ detector: 'github-token', file: 'a.ts', line: 1 }] }).findings).toHaveLength(0);
  });

  it('supports exclusions and batched text scans', () => {
    expect(scanText(testToken, { file: 'fixtures/a.ts', exclusions: ['fixtures/**'] }).data.filesScanned).toBe(0);
    const result = analyzeSecretText([{ file: 'a.ts', text: testToken }, { file: 'b.ts', text: 'safe' }], { exclusions: ['b.ts'] });
    expect(result.data.filesScanned).toBe(1);
    expect(result.findings).toHaveLength(1);
    expect(globMatch('src/**/*.ts', 'src/a/b.ts')).toBe(true);
    expect(shannonEntropy('')).toBe(0);
  });

  it('uses patch line numbers for suppression and locations', () => {
    const result = scanTextWithLineNumbers(`safe\n${testToken}`, [40, 42], { file: 'a.ts' });
    expect(result.findings[0]?.location.line).toBe(42);
    expect(scanTextWithLineNumbers(testToken, [42], { file: 'a.ts', suppressions: [{ detector: 'github-token', line: 42 }] }).findings).toHaveLength(0);
  });
});

describe('repository scanning', () => {
  it('scans only additions in diff mode and includes untracked files in working-tree mode', async () => {
    const root = await makeRepository();
    await writeFile(path.join(root, 'safe.txt'), 'unchanged\n');
    git(root, 'add', 'safe.txt');
    git(root, 'commit', '-m', 'initial');
    await writeFile(path.join(root, 'safe.txt'), `unchanged\n${testToken}\n`);
    const diff = await analyzeSecrets({ cwd: root, source: 'diff' });
    expect(diff.findings.some(item => item.location.file === 'safe.txt' && item.location.line === 2)).toBe(true);
    await writeFile(path.join(root, 'untracked.txt'), testToken);
    const tracked = await analyzeSecrets({ cwd: root, source: 'tracked' });
    expect(tracked.findings.some(item => item.location.file === 'untracked.txt')).toBe(false);
    const workingTree = await analyzeSecrets({ cwd: root, source: 'working-tree' });
    expect(workingTree.findings.some(item => item.location.file === 'untracked.txt')).toBe(true);
    expect(JSON.stringify(workingTree)).not.toContain(testToken);
  });

  it('does not report removed diff lines and honors file exclusions', async () => {
    const patch = `diff --git a/removed.ts b/removed.ts\n--- a/removed.ts\n+++ b/removed.ts\n@@ -1 +1 @@\n-${testToken}\n+safe\n`;
    expect((await analyzeSecrets({ diffText: patch })).findings).toHaveLength(0);
    const added = patch.replace('+safe', `+${testToken}`);
    expect((await analyzeSecrets({ diffText: added })).findings).toHaveLength(1);
    expect((await analyzeSecrets({ diffText: added, exclusions: ['removed.ts'] })).findings).toHaveLength(0);
  });
});

async function makeRepository(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'craftkit-secret-guard-'));
  temporaryDirectories.push(root);
  git(root, 'init');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'config', 'user.name', 'Test');
  return root;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}
