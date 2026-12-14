import { spawnSync } from 'node:child_process';
import { candidates } from './check-artifacts.mjs';

export function assertRegistryVersionsMissing(version, view = (coordinate) => spawnSync('npm', ['view', coordinate, 'version', '--json'], { encoding: 'utf8', env: { ...process.env, NODE_AUTH_TOKEN: undefined } })) {
  for (const [name] of candidates) {
    const coordinate = `${name}@${version}`;
    const result = view(coordinate);
    if (result.error) throw result.error;
    if (result.status === 0) throw new Error(`Already-published coordinate detected: ${coordinate}. Stop before any publication. Recovery requires renewed owner authorization and publishing only confirmed-missing packages.`);
    const diagnostic = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (!/(?:E404|404 Not Found|is not in this registry)/i.test(diagnostic)) throw new Error(`Cannot establish whether ${coordinate} is unpublished. Stop; do not publish on registry/network uncertainty.\n${diagnostic}`);
  }
  console.log(`✓ all five ${version} package coordinates are absent from npm; safe to proceed with this authorized first-publication attempt`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const version = process.argv[2];
  if (!version) throw new Error('Usage: node scripts/check-registry-versions.mjs <version>');
  assertRegistryVersionsMissing(version);
}
