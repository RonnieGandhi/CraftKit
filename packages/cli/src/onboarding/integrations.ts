import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assertSafeReadPath, assertSafeWritePath, exists, writeAtomic } from '@craftkit/core';

export const providers = ['claude-code', 'codex', 'cursor', 'opencode'] as const;
export type Provider = (typeof providers)[number];
export interface IntegrationFile { source: string; destination: string }
export interface IntegrationManifest { version: 1; provider: Provider; files: Array<{ path: string; sha256: string }> }

export function isProvider(value: string): value is Provider { return (providers as readonly string[]).includes(value); }
export function providerDirectory(provider: Provider): string {
  return { 'claude-code': '.claude', codex: '.agents', cursor: '.cursor', opencode: '.opencode' }[provider];
}
function manifestDirectory(provider: Provider): string { return provider === 'codex' ? '.craftkit' : providerDirectory(provider); }
function manifestPath(root: string, provider: Provider): string { return path.join(root, manifestDirectory(provider), 'craftkit-integration.json'); }
async function sourceRoot(): Promise<string> {
  const bundled = fileURLToPath(new URL('../assets/integrations/', import.meta.url));
  if (await exists(bundled)) return bundled;
  // Vitest imports TypeScript from src/, while the npm artifact runs in dist/.
  return fileURLToPath(new URL('../../../../integrations/', import.meta.url));
}

export async function integrationFiles(provider: Provider): Promise<IntegrationFile[]> {
  const prefix = `${providerDirectory(provider)}/`;
  const root = path.join(await sourceRoot(), provider);
  const files: IntegrationFile[] = [];
  async function walk(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const relative = path.relative(root, absolute).split(path.sep).join('/');
        if (relative === 'AGENTS.md') files.push({ source: absolute, destination: '.craftkit/integrations/codex/AGENTS.md' });
        else if (relative.startsWith(prefix)) files.push({ source: absolute, destination: relative });
      }
    }
  }
  await walk(root);
  return files.sort((a, b) => a.destination.localeCompare(b.destination));
}
async function digest(file: string): Promise<string> { return createHash('sha256').update(await fs.readFile(file)).digest('hex'); }
function manifestFilePath(provider: Provider, input: unknown): string {
  if (typeof input !== 'string' || !input || input.includes('\0') || path.isAbsolute(input) || input.split(/[\\/]/).some(part => part === '..' || part === '.')) throw new Error(`Invalid path in integration manifest for ${provider}.`);
  return input;
}
async function readManifest(root: string, provider: Provider): Promise<IntegrationManifest | undefined> {
  const file = manifestPath(root, provider);
  // Validate the provider boundary before existence checks: exists() follows
  // links, and a missing target through a symlink is not an absent manifest.
  const safeManifest = await assertSafeReadPath(root, path.relative(root, file));
  if (!(await exists(safeManifest))) return undefined;
  const allowed = new Set((await integrationFiles(provider)).map(item => item.destination));
  let value: unknown;
  try { value = JSON.parse(await fs.readFile(safeManifest, 'utf8')); }
  catch (error) { throw new Error(`Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}. Repair or remove this manifest before modifying integration files.`); }
  if (typeof value !== 'object' || value === null || (value as IntegrationManifest).version !== 1 || (value as IntegrationManifest).provider !== provider || !Array.isArray((value as IntegrationManifest).files)) throw new Error(`Invalid integration manifest: ${file}`);
  const seen = new Set<string>();
  for (const entry of (value as IntegrationManifest).files) {
    if (typeof entry !== 'object' || entry === null || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error(`Invalid integration manifest entry: ${file}`);
    const filePath = manifestFilePath(provider, entry.path);
    if (!allowed.has(filePath)) throw new Error(`Path is not a CraftKit-owned destination for ${provider}: ${filePath}`);
    if (seen.has(filePath)) throw new Error(`Duplicate path in integration manifest: ${filePath}`);
    seen.add(filePath);
  }
  return value as IntegrationManifest;
}

export type IntegrationAction = 'installed' | 'unchanged' | 'conflict' | 'removed' | 'retained' | 'missing';
export interface IntegrationChange { path: string; action: IntegrationAction; message?: string }
export interface IntegrationResult { provider: Provider; installed: boolean; changes: IntegrationChange[]; manifest?: string; conflicts: number }

export async function installIntegration(root: string, provider: Provider, options: { force?: boolean } = {}): Promise<IntegrationResult> {
  const changes: IntegrationChange[] = [], manifestFiles: IntegrationManifest['files'] = [];
  const existing = await readManifest(root, provider);
  const files = await integrationFiles(provider);
  if (provider === 'codex' && !options.force && await exists(path.join(root, 'AGENTS.md')) && !(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8')).includes('<!-- craftkit:codex -->')) {
    return { provider, installed: false, conflicts: 1, changes: [{ path: 'AGENTS.md', action: 'conflict', message: 'Add the CraftKit reference manually or rerun with --force to append without replacing existing content.' }] };
  }
  // Resolve and preflight every target before the first write. A single conflict
  // must not leave a partially installed provider integration behind.
  const targets = new Map<string, string>();
  for (const file of files) targets.set(file.destination, await assertSafeWritePath(root, file.destination));
  await assertSafeWritePath(root, path.relative(root, manifestPath(root, provider)));
  await assertSafeWritePath(root, 'AGENTS.md');
  for (const file of files) {
    const target = targets.get(file.destination)!;
    const bytes = await fs.readFile(file.source);
    if (await exists(target)) {
      const current = await fs.readFile(target);
      if (!current.equals(bytes)) {
        const previous = existing?.files.find(item => item.path === file.destination);
        const owned = previous?.sha256 === createHash('sha256').update(current).digest('hex');
        if (!options.force && !owned) changes.push({ path: file.destination, action: 'conflict', message: 'Existing content differs. Inspect it, then merge manually or use --force.' });
      }
    }
  }
  const conflicts = changes.filter(change => change.action === 'conflict').length;
  if (conflicts) return { provider, installed: false, conflicts, changes };
  for (const file of files) {
    if (changes.some(change => change.path === file.destination && change.action === 'conflict')) {
      const previous = existing?.files.find(item => item.path === file.destination);
      if (!previous) continue;
      // Keep modified, previously owned files in the new manifest so a later
      // uninstall cannot mistake user edits for unchanged CraftKit content.
      manifestFiles.push({ path: file.destination, sha256: previous.sha256 });
      continue;
    }
    const target = targets.get(file.destination)!;
    const bytes = await fs.readFile(file.source);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (await exists(target)) {
      const current = await fs.readFile(target);
      if (current.equals(bytes)) changes.push({ path: file.destination, action: 'unchanged' });
      else {
        await writeAtomic(target, bytes.toString('utf8'), { root });
        changes.push({ path: file.destination, action: 'installed', message: options.force ? 'Replaced after explicit --force.' : 'Updated CraftKit-owned file.' });
      }
    } else {
      await writeAtomic(target, bytes.toString('utf8'), { root });
      changes.push({ path: file.destination, action: 'installed' });
    }
    manifestFiles.push({ path: file.destination, sha256 });
  }
  const manifest = manifestPath(root, provider);
  const content: IntegrationManifest = { version: 1, provider, files: manifestFiles.sort((a, b) => a.path.localeCompare(b.path)) };
  await writeAtomic(manifest, `${JSON.stringify(content, null, 2)}\n`, { root });
  if (provider === 'codex') {
    const agents = path.join(root, 'AGENTS.md');
    const marker = '<!-- craftkit:codex -->';
    const reference = `${marker}\nCraftKit agent instructions: .craftkit/integrations/codex/AGENTS.md\nRun craftkit doctor to verify local setup.\n`;
    if (await exists(agents)) {
      const current = await fs.readFile(agents, 'utf8');
      if (!current.includes(marker)) {
        if (!options.force) return { provider, installed: false, conflicts: 1, changes: [...changes, { path: 'AGENTS.md', action: 'conflict', message: 'Add the CraftKit reference manually or rerun with --force to append without replacing existing content.' }] };
        await writeAtomic(agents, `${current.trimEnd()}\n\n${reference}`, { root });
        changes.push({ path: 'AGENTS.md', action: 'installed', message: 'Appended reference; existing instructions preserved.' });
      }
    } else {
      await writeAtomic(agents, reference, { root });
      changes.push({ path: 'AGENTS.md', action: 'installed' });
    }
  }
  return { provider, installed: true, conflicts: 0, changes, manifest: path.relative(root, manifest) };
}

export async function integrationStatus(root: string, provider: Provider): Promise<IntegrationResult> {
  const manifest = await readManifest(root, provider);
  if (!manifest) return { provider, installed: false, conflicts: 0, changes: [] };
  const changes: IntegrationChange[] = [];
  for (const file of manifest.files) {
    const target = await assertSafeReadPath(root, file.path);
    if (!(await exists(target))) changes.push({ path: file.path, action: 'missing' });
    else if (await digest(target) !== file.sha256) changes.push({ path: file.path, action: 'conflict', message: 'Locally modified; uninstall will retain it.' });
    else changes.push({ path: file.path, action: 'unchanged' });
  }
  return { provider, installed: true, conflicts: changes.filter(change => change.action === 'conflict').length, changes, manifest: path.relative(root, manifestPath(root, provider)) };
}

export async function uninstallIntegration(root: string, provider: Provider): Promise<IntegrationResult> {
  const manifest = await readManifest(root, provider);
  if (!manifest) return { provider, installed: false, conflicts: 0, changes: [{ path: manifestDirectory(provider), action: 'missing', message: 'No CraftKit installation manifest found.' }] };
  const changes: IntegrationChange[] = [];
  for (const file of manifest.files) {
    const target = await assertSafeReadPath(root, file.path);
    if (!(await exists(target))) changes.push({ path: file.path, action: 'missing' });
    else if (await digest(target) !== file.sha256) changes.push({ path: file.path, action: 'retained', message: 'Modified since installation; retained for safety.' });
    else {
      const info = await fs.lstat(target);
      if (info.isSymbolicLink()) changes.push({ path: file.path, action: 'retained', message: 'Symbolic link retained for safety; only the manifest reference is managed.' });
      else { await fs.unlink(target); changes.push({ path: file.path, action: 'removed' }); }
    }
  }
  const file = manifestPath(root, provider);
  if (changes.some(change => change.action === 'retained')) {
    const retained: IntegrationManifest = { version: 1, provider, files: manifest.files.filter(file => changes.find(change => change.path === file.path)?.action === 'retained') };
    await writeAtomic(file, `${JSON.stringify(retained, null, 2)}\n`, { root });
  } else await fs.unlink(file);
  if (provider === 'codex' && await exists(path.join(root, 'AGENTS.md'))) {
    const agents = path.join(root, 'AGENTS.md');
    const current = await fs.readFile(agents, 'utf8');
    const cleaned = current.replace(/\n?<!-- craftkit:codex -->\nCraftKit agent instructions: \.craftkit\/integrations\/codex\/AGENTS\.md\nRun craftkit doctor to verify local setup\.\n?/g, '\n');
    if (cleaned !== current) await writeAtomic(agents, cleaned, { root });
  }
  return { provider, installed: changes.some(change => change.action === 'retained'), conflicts: 0, changes };
}
