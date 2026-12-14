import { readFile, readdir } from 'node:fs/promises';
const expected = process.argv[2] ?? JSON.parse(await readFile('package.json', 'utf8')).version;
if (!expected || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(expected)) throw new Error('Expected a valid semantic version.');
const root = JSON.parse(await readFile('package.json', 'utf8'));
if (root.version !== expected) throw new Error(`Root version ${root.version} does not match ${expected}.`);
for (const directory of await readdir('packages')) {
  const p = JSON.parse(await readFile(`packages/${directory}/package.json`, 'utf8'));
  if (p.version !== expected) throw new Error(`${p.name} version ${p.version} does not match ${expected}. Run pnpm release:version -- ${expected}.`);
}
for (const file of ['packages/cli/src/onboarding/version.ts', 'packages/diff-doctor/src/bin.ts', 'packages/handoff/src/bin.ts', 'packages/yagni-police/src/bin.ts', 'packages/seatbelt/src/bin.ts']) {
  const source = await readFile(file, 'utf8');
  if (!source.includes(`'${expected}'`)) throw new Error(`${file}: CLI version does not match ${expected}.`);
}
console.log(`✓ root, all package manifests, and CLI version literals use ${expected}`);
