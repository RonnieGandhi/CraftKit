import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
const candidates = ['cli', 'diff-doctor', 'handoff', 'yagni-police', 'seatbelt'];
async function files(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await files(absolute));
    else if (entry.isFile()) output.push(absolute);
  }
  return output;
}
for (const name of candidates) {
  const root = path.join('packages', name);
  const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  for (const target of Object.values(manifest.bin ?? {})) {
    const source = await readFile(path.join(root, target), 'utf8');
    if (!source.startsWith('#!/usr/bin/env node')) throw new Error(`${name}: executable lacks shebang`);
  }
  await access(path.join(root, manifest.types));
  for (const declaration of (await files(path.dirname(path.join(root, manifest.types)))).filter(file => file.endsWith('.d.ts'))) {
    const source = await readFile(declaration, 'utf8');
    if (/from\s+['"]@craftkit\//.test(source)) throw new Error(`${name}: declaration exposes private workspace type in ${declaration}`);
  }
  if (!manifest.exports?.['.']?.types || manifest.exports['.'].types !== manifest.types) throw new Error(`${name}: exports and types metadata disagree`);
  if (!manifest.exports?.['.']?.default) throw new Error(`${name}: missing runtime export`);
  for (const file of await files(path.join(root, 'dist'))) {
    if (!file.endsWith('.js')) continue;
    const source = await readFile(file, 'utf8');
    if (/from\s+['"]@craftkit\//.test(source) || /require\(['"]@craftkit\//.test(source)) throw new Error(`${name}: unresolved workspace import in ${file}`);
    if (/from\s+['"](?:commander|zod|ajv|typescript)['"]/.test(source)) throw new Error(`${name}: unbundled runtime dependency in ${file}`);
  }
  console.log(`✓ ${name}: executable, declarations, and self-contained runtime`);
}
const cliAssets = path.join('packages', 'cli', 'dist', 'assets', 'integrations');
for (const provider of ['claude-code', 'codex', 'cursor', 'opencode']) await access(path.join(cliAssets, provider));
console.log('✓ cli: all four provider integration assets are bundled');
