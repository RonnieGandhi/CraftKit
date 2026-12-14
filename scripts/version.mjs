import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { selectCommand } from './select-command.mjs';
const version = process.argv.filter(argument => argument !== '--')[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Usage: pnpm release:version -- <semver>, e.g. 0.2.0');
const rootManifest = JSON.parse(await readFile('package.json', 'utf8'));
const previousVersion = rootManifest.version;
if (typeof previousVersion !== 'string' || !previousVersion) throw new Error('Root package version is missing.');
rootManifest.version = version;
await writeFile('package.json', `${JSON.stringify(rootManifest, null, 2)}\n`);
for (const directory of await readdir('packages')) {
  const file = path.join('packages', directory, 'package.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.version = version;
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [dependency, range] of Object.entries(manifest[section] ?? {})) {
      if (dependency.startsWith('@craftkit/') && typeof range === 'string' && /^workspace:(?:\*|\^|~|\d)/.test(range)) {
        const prefix = range === 'workspace:*' ? '' : range.startsWith('workspace:^') ? '^' : range.startsWith('workspace:~') ? '~' : '';
        manifest[section][dependency] = `workspace:${prefix}${version}`;
      }
    }
  }
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
}
for (const file of ['packages/cli/src/onboarding/version.ts', 'packages/diff-doctor/src/bin.ts', 'packages/handoff/src/bin.ts', 'packages/yagni-police/src/bin.ts', 'packages/seatbelt/src/bin.ts', 'tests/cli.test.ts', 'packages/cli/test/symlink-entry.test.ts']) {
  const source = await readFile(file, 'utf8');
  const updated = source.replaceAll(previousVersion, version);
  if (source === updated) throw new Error(`${file}: expected version literal ${previousVersion} was not found.`);
  await writeFile(file, updated);
}
const lockfileCommand = selectCommand('pnpm', ['install', '--lockfile-only']);
const lockfile = spawnSync(lockfileCommand.command, lockfileCommand.args, { encoding: 'utf8', windowsVerbatimArguments: true });
if (lockfile.status !== 0) throw new Error(`Version update changed manifests but lockfile refresh failed:\n${lockfile.stdout}\n${lockfile.stderr}`);
console.log(`Updated local workspace versions, CLI versions, workspace ranges, and lockfile to ${version}. Review the diff and run pnpm release:check. No commit, tag, or release was created.`);
