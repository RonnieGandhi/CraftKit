import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyzeSecretText } from '../packages/secret-guard/dist/index.js';

export const candidates = [
  ['craftkit', 'craftkit'],
  ['@craftkit/diff-doctor', 'craftkit-diff-doctor'],
  ['@craftkit/handoff', 'craftkit-handoff'],
  ['@craftkit/yagni-police', 'craftkit-yagni-police'],
  ['@craftkit/seatbelt', 'craftkit-seatbelt'],
];
const expectedArchives = (version) => new Map(candidates.map(([name, prefix]) => [`${prefix}-${version}.tgz`, name]));
const MAX_MEMBER_BYTES = 16_000_000;
const MAX_TOTAL_BYTES = 64_000_000;
// TypeScript's bundled parser assigns lastTokenInfo.token.kind to a generated
// token-kind expression, not a credential. Suppress only that exact reviewed
// detector fingerprint; every other archive finding remains fatal.
const PAYLOAD_SUPPRESSIONS = [{ id: 'aa6f08a1dfe9e96d', detector: 'generic-entropy' }];

function tar(args, maxBuffer = MAX_TOTAL_BYTES) {
  const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tar ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

function assertMemberPath(file) {
  if (!file.startsWith('package/') || file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Unsafe archive member: ${file}`);
  if (!['package/package.json', 'package/README.md', 'package/LICENSE'].includes(file)) {
    const runtime = /^package\/dist\/.+\.(?:js|d\.ts|d\.ts\.map|md|mdc|json)$/.test(file);
    const types = /^package\/types\/.+\.d\.ts(?:\.map)?$/.test(file);
    const assets = /^package\/assets\/.+\.(?:md|mdc|json)$/.test(file);
    if (!runtime && !types && !assets) throw new Error(`Unexpected archive member: ${file}`);
  }
  if (/(?:^|\/)(?:test|tests|__tests__|src|node_modules)(?:\/|$)/.test(file)) throw new Error(`Internal source/test/dependency tree in archive: ${file}`);
}

export function inspectArchive(file, { scan = analyzeSecretText } = {}) {
  const inventory = tar(['-tzf', file]).split('\n').filter(Boolean);
  if (!inventory.length || new Set(inventory).size !== inventory.length) throw new Error(`${file}: empty or duplicate archive inventory`);
  if (statSync(file).size > MAX_TOTAL_BYTES) throw new Error(`${file}: compressed archive exceeds safety limit`);
  const modes = tar(['-tvzf', file]).split('\n').filter(Boolean);
  if (modes.length !== inventory.length || modes.some(line => !line.startsWith('-'))) throw new Error(`${file}: every archive member must be a regular file`);
  for (const member of inventory.filter(name => name.startsWith('package/dist/assets/'))) {
    if (!inventory.includes(member.replace('package/dist/assets/', 'package/assets/'))) throw new Error(`${file}: missing runtime copy of provider asset ${member}`);
  }
  if (manifestIncludesProviderAssets(inventory) && !inventory.some(name => name.startsWith('package/dist/assets/'))) throw new Error(`${file}: provider assets missing from runtime dist`);
  const manifest = JSON.parse(tar(['-xOf', file, 'package/package.json']));
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const range of Object.values(manifest[section] ?? {})) {
      if (typeof range !== 'string' || range.startsWith('workspace:') || range.startsWith('file:') || range.startsWith('link:')) throw new Error(`${file}: non-registry dependency range in ${section}`);
    }
  }
  for (const dependency of Object.keys(manifest.dependencies ?? {})) if (dependency !== 'commander') throw new Error(`${file}: unexpected runtime dependency ${dependency}`);
  for (const target of [manifest.types, manifest.exports?.['.']?.types, manifest.exports?.['.']?.default, ...Object.values(manifest.bin ?? {})]) {
    if (typeof target !== 'string' || !inventory.includes(`package/${target.replace(/^\.\//, '')}`)) throw new Error(`${file}: missing export/declaration/executable ${target}`);
  }
  const documents = [];
  let totalBytes = 0;
  for (const member of inventory) {
    assertMemberPath(member);
    const content = spawnSync('tar', ['-xOf', file, member], { maxBuffer: MAX_MEMBER_BYTES + 1024 });
    if (content.error) throw content.error;
    if (content.status !== 0) throw new Error(`${file}: cannot extract ${member}`);
    if (content.stdout.length > MAX_MEMBER_BYTES) throw new Error(`${file}: oversized member ${member}`);
    totalBytes += content.stdout.length;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error(`${file}: expanded archive exceeds safety limit`);
    if (member.endsWith('.js') && /(?:from\s*['"]@craftkit\/|require\(['"]@craftkit\/|workspace:)/.test(content.stdout.toString('utf8'))) throw new Error(`${file}: private workspace reference in runtime ${member}`);
    const text = content.stdout.toString('utf8');
    if (text.includes('\0')) continue;
    if (member.endsWith('.map')) {
      const map = JSON.parse(text);
      if ((map.sourcesContent ?? []).some(content => typeof content === 'string' && content.length)) throw new Error(`${file}: source map embeds source text: ${member}`);
    }
    documents.push({ file: `${path.basename(file)}!${member}`, text });
  }
  const secrets = scan(documents, { suppressions: PAYLOAD_SUPPRESSIONS });
  if (secrets.findings.length) {
    const locations = secrets.findings.map(finding => `${finding.location.file}:${finding.location.line}:${finding.detector}`).join(', ');
    throw new Error(`${file}: potential credentials in packed payload (${locations})`);
  }
  return { manifest, files: inventory.length, filesScanned: secrets.data.filesScanned, suppressed: secrets.data.suppressed };
}

export function inspectArtifacts(directory = path.resolve('artifacts'), options = {}) {
  const archives = readdirSync(directory).filter(file => file.endsWith('.tgz'));
  if (!archives.length) throw new Error('No release tarballs found');
  const first = inspectArchive(path.join(directory, archives[0]), options);
  const expected = expectedArchives(first.manifest.version);
  if (archives.length !== expected.size || archives.some(file => !expected.has(file))) throw new Error(`Expected exactly ${[...expected.keys()].join(', ')}; found ${archives.join(', ')}`);
  const results = new Map();
  for (const file of archives.sort()) {
    const result = inspectArchive(path.join(directory, file), options);
    if (result.manifest.name !== expected.get(file) || result.manifest.version !== first.manifest.version) throw new Error(`${file}: archive name/version mismatch`);
    if (result.manifest.publishConfig?.access !== 'public' || result.manifest.publishConfig?.provenance !== true) throw new Error(`${file}: missing public/provenance publish configuration`);
    results.set(file, result);
  }
  return { version: first.manifest.version, archives: results };
}

function manifestIncludesProviderAssets(inventory) {
  return inventory.some(name => name.startsWith('package/assets/integrations/'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const result = inspectArtifacts();
  for (const [file, detail] of result.archives) console.log(`✓ ${file}: ${detail.files} regular files; ${detail.filesScanned} payload files secret-scanned; exports/declarations/assets/dependencies verified`);
  console.log(`✓ exactly five ${result.version} tarballs passed content and secret inspection`);
  for (const file of readdirSync(path.resolve('artifacts')).filter(name => name.endsWith('.tgz')).sort()) console.log(`${createHash('sha256').update(readFileSync(path.join('artifacts', file))).digest('hex')}  ${file}`);
}
