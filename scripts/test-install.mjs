import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { selectCommand } from './select-command.mjs';
const root = process.cwd();
const artifacts = path.join(root, 'artifacts');
const environment = { ...process.env, CI: '1', NO_UPDATE_NOTIFIER: '1', npm_config_audit: 'false', npm_config_fund: 'false' };
function run(command, args, cwd, allowFailure = false, options) {
  const selected = selectCommand(command, args, options);
  const result = spawnSync(selected.command, selected.args, { cwd, env: environment, encoding: 'utf8', maxBuffer: 8e6, windowsVerbatimArguments: true });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}\n${result.stderr}`);
  return result;
}
function pack(packageName) {
  const directory = path.join(root, 'packages', packageName);
  run('pnpm', ['pack', '--pack-destination', artifacts], directory);
  const prefix = packageName === 'cli' ? 'craftkit-' : `craftkit-${packageName}-`;
  const name = readdirSync(artifacts).find(file => file.startsWith(prefix) && file.endsWith('.tgz'));
  if (!name) throw new Error(`No tarball found for ${packageName}`);
  return path.join(artifacts, name);
}
try {
  const cliTarball = pack('cli');
  const cliManifest = JSON.parse(readFileSync(path.join(root, 'packages/cli/package.json'), 'utf8'));
  if (Object.keys(cliManifest.dependencies ?? {}).some(name => name !== 'commander')) throw new Error('CLI runtime dependencies must be self-contained except for Commander declaration types.');
  const prefix = mkdtempSync(path.join(os.tmpdir(), 'craftkit-global-'));
  run('npm', ['install', '--global', '--prefix', prefix, '--cache', path.join(prefix, '.npm-cache'), '--ignore-scripts', '--no-audit', '--no-fund', cliTarball], prefix);
  const executable = process.platform === 'win32' ? path.join(prefix, 'craftkit.cmd') : path.join(prefix, 'bin', 'craftkit');
  // Windows .cmd shims require a command interpreter; Unix launchers execute directly.
  const runCli = (args, cwd, allowFailure = false) => process.platform === 'win32'
    ? run(executable, args, cwd, allowFailure, { commandShim: true })
    : run(executable, args, cwd, allowFailure);
  runCli(['--help'], prefix);
  runCli(['--version'], prefix);
  runCli(['doctor', '--json'], prefix);
  const project = mkdtempSync(path.join(os.tmpdir(), 'craftkit-project-'));
  writeFileSync(path.join(project, 'package.json'), '{"name":"fresh-project","private":true}\n');
  run('git', ['init', '--quiet'], project);
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', cliTarball, 'typescript@5.9.3'], project);
  writeFileSync(path.join(project, 'consumer.ts'), `import { createCli } from ${JSON.stringify(cliManifest.name)};\nconst cli = createCli();\nconsole.log(cli.name());\n`);
  writeFileSync(path.join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"module":"NodeNext","moduleResolution":"NodeNext","target":"ES2022","skipLibCheck":false},"include":["consumer.ts"]}\n');
  run('pnpm', ['exec', 'tsc', '--noEmit', '--project', 'tsconfig.json'], project);
  run(process.execPath, ['--input-type=module', '--eval', `import { createCli } from ${JSON.stringify(cliManifest.name)}; if (createCli().name() !== 'craftkit') throw new Error('Invalid packed CLI API');`], project);
  runCli(['init', '--yes', '--agents', 'claude-code', '--utilities', 'handoff'], project);
  runCli(['install', 'status'], project);
  if (!existsSync(path.join(project, '.claude/skills/handoff/SKILL.md'))) throw new Error('Agent skill was not installed.');
  runCli(['handoff', 'save', '--task', 'Verify installation', '--objective', 'Use the globally installed CLI'], project);
  runCli(['handoff', 'inspect'], project);
  writeFileSync(path.join(project, 'base.txt'), 'safe\n');
  runCli(['secrets', 'scan', '--working-tree'], project);
  runCli(['diff', '--diff', path.join(root, 'examples/sample.diff')], project);
  runCli(['install', 'uninstall', 'claude-code'], project);
  if (existsSync(path.join(project, '.claude/skills/handoff/SKILL.md'))) throw new Error('Unchanged integration file was not uninstalled.');
  // Exercise npx's package-install path without contacting a registry.
  run('npm', ['exec', '--yes', '--package', cliTarball, '--', 'craftkit', '--version'], project);
  run('npm', ['exec', '--yes', '--package', cliTarball, '--', 'craftkit', 'diff', '--diff', path.join(root, 'examples/sample.diff')], project);
  run('npm', ['exec', '--yes', '--package', cliTarball, '--', 'craftkit', 'handoff', 'save', '--task', 'npx check', '--objective', 'Verify zero-install execution', '--output', '.craftkit/NPX-HANDOFF.json'], project);
  for (const name of ['diff-doctor', 'handoff', 'yagni-police', 'seatbelt']) {
    const tarball = pack(name);
    const installRoot = mkdtempSync(path.join(os.tmpdir(), `craftkit-${name}-`));
    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarball], installRoot);
    const manifest = JSON.parse(readFileSync(path.join(root, 'packages', name, 'package.json'), 'utf8'));
    const [bin] = Object.keys(manifest.bin);
    const binPath = path.join(installRoot, 'node_modules', '.bin', process.platform === 'win32' ? `${bin}.cmd` : bin);
    const runBin = (args) => process.platform === 'win32'
      ? run(binPath, args, installRoot, false, { commandShim: true })
      : run(binPath, args, installRoot);
    runBin(['--help']);
    const versionResult = runBin(['--version']);
    if (versionResult.stdout.trim() !== manifest.version) throw new Error(`${manifest.name}: standalone version ${versionResult.stdout.trim()} does not match ${manifest.version}`);
    if (name === 'diff-doctor') runBin(['--diff', path.join(root, 'examples/sample.diff')]);
    if (name === 'handoff') {
      runBin(['save', '--task', 'Standalone package', '--objective', 'Verify documented direct CLI']);
      runBin(['inspect']);
    }
    if (name === 'yagni-police') runBin(['check', '--diff', path.join(root, 'examples/sample.diff')]);
    if (name === 'seatbelt') runBin(['check', '--no-log', 'printf safe']);
    run(process.execPath, ['--input-type=module', '--eval', `import * as api from ${JSON.stringify(manifest.name)}; if (Object.keys(api).length === 0) throw new Error('Empty package API'); console.log('API exports:', Object.keys(api).length);`], installRoot);
    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', 'typescript@5.9.3'], installRoot);
    writeFileSync(path.join(installRoot, 'consumer.ts'), `import * as api from ${JSON.stringify(manifest.name)};\nconsole.log(Object.keys(api).length);\n`);
    writeFileSync(path.join(installRoot, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"module":"NodeNext","moduleResolution":"NodeNext","target":"ES2022","skipLibCheck":false},"include":["consumer.ts"]}\n');
    run('pnpm', ['exec', 'tsc', '--noEmit', '--project', 'tsconfig.json'], installRoot);
    console.log(`✓ standalone ${manifest.name} tarball installs, ${bin} runs, and declarations typecheck`);
  }
  console.log(`✓ global install, init/doctor/install lifecycle, Handoff, secrets, diff, npm exec, and standalone tarballs passed (${cliTarball})`);
} finally {
  // Keep artifacts/ for release inspection; temporary install prefixes are OS-managed.
}
