import { readdir, readFile, access } from 'node:fs/promises';
const standalone = new Set(['cli', 'diff-doctor', 'handoff', 'yagni-police', 'seatbelt']);
const packages = await readdir('packages');
for (const name of packages) {
  const p = JSON.parse(await readFile(`packages/${name}/package.json`, 'utf8'));
  if (!p.scripts?.build || !p.files?.includes('dist') || !p.description || !p.license || !p.main || !p.types || !p.engines?.node || !p.publishConfig?.access) throw new Error(`${name}: incomplete publish metadata`);
  if (p.private !== !standalone.has(name)) throw new Error(`${name}: unexpected publication policy`);
  if (standalone.has(name)) {
    const runtimeDependencies = Object.keys(p.dependencies ?? {});
    if (runtimeDependencies.some(dependency => dependency.startsWith('@craftkit/') || String(p.dependencies[dependency]).startsWith('workspace:'))) throw new Error(`${name}: publishable package must not depend on workspace packages`);
    if (runtimeDependencies.some(dependency => dependency !== 'commander')) throw new Error(`${name}: unexpected unbundled runtime dependency; only Commander is allowed for public declaration types`);
    if (p.bin) for (const target of Object.values(p.bin)) await access(`packages/${name}/${target}`);
    if (name !== 'cli' && p.exports?.['.']?.types !== p.types) throw new Error(`${name}: conditional exports must resolve declarations`);
  }
  console.log(`✓ ${p.name}: ${p.private ? 'private internal' : 'standalone publish candidate'} metadata`);
}
