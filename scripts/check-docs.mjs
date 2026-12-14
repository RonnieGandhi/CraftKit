import { readFile, readdir, access, stat } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

async function markdownFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await markdownFiles(absolute));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(absolute);
  }
  return files;
}
const roots = [
  ...['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'PROGRESS.md', 'milestone.md', 'AUDIT_REPORT.md', 'RELEASE_CHECKLIST.md', 'REMEDIATION_SUMMARY.md', 'FINAL_RELEASE_READINESS.md'],
  ...await markdownFiles('docs'),
  ...await markdownFiles('packages'),
  ...await markdownFiles('examples'),
  ...await markdownFiles('skills'),
];
let checked = 0;
for (const file of roots) {
  if (!(await stat(file).catch(() => undefined))?.isFile()) throw new Error(`Documentation file is missing: ${file}`);
  const content = await readFile(file, 'utf8');
  for (const match of content.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
    const link = match[2];
    if (!link || /^(https?:|#|mailto:)/i.test(link)) continue;
    const target = decodeURIComponent(link.split('#')[0]);
    if (target) await access(path.resolve(path.dirname(file), target));
    checked++;
  }
}

// Execute only --help for documented CraftKit command paths. Never execute
// utility examples, network listeners, subprocess --run, or package lifecycle.
const cli = path.resolve('packages/cli/dist/index.js');
const commands = new Set();
for (const file of roots) {
  const content = await readFile(file, 'utf8');
  for (const match of content.matchAll(/(?:^|[\s`(])craftkit\s+([^`\n]+)/gm)) {
    const value = match[1].replace(/\\$/g, '').trim();
    const words = value.split(/\s+/).filter(word => word && !/^[|&<>]/.test(word));
    const pathWords = [];
    for (const word of words) {
      if (word.startsWith('-') || word.startsWith('--') || /^[A-Z_][A-Z0-9_]*$/.test(word) || /[<[$({'"*]/.test(word)) break;
      pathWords.push(word.replace(/[),.;:]+$/, ''));
      if (pathWords.length >= 3) break;
    }
    if (pathWords.length) commands.add(pathWords.join(' '));
  }
}
let checkedCommands = 0;
for (const invocation of commands) {
  const args = [...invocation.split(' '), '--help'];
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Documented command path is invalid: craftkit ${invocation}\n${result.stdout}\n${result.stderr}`);
  checkedCommands++;
}
console.log(`✓ ${checked} local documentation links, ${roots.length} Markdown files, and ${checkedCommands} documented CLI paths resolve`);
