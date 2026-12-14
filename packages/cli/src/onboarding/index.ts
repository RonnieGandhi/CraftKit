import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { stdin as input, stdout as output } from 'node:process';
import { assertSafeWritePath, defaultConfig, exists, git, loadConfig, runProcess, writeNew } from '@craftkit/core';
import { installIntegration, integrationStatus, isProvider, providers, providerDirectory, uninstallIntegration, type IntegrationResult, type Provider } from './integrations.js';
import { CRAFTKIT_VERSION } from './version.js';

export { installIntegration, integrationStatus, isProvider, providers, uninstallIntegration };
export type { IntegrationResult, Provider };
async function assetRoot(): Promise<string> {
  const bundled = new URL('../assets/', import.meta.url);
  if (await exists(fileURLToPath(bundled))) return bundled.href;
  return new URL('../../../../', import.meta.url).href;
}
export const selectableUtilities = ['diff-doctor', 'handoff', 'yagni-police', 'test-me-maybe', 'breadcrumbs'] as const;
export type Utility = (typeof selectableUtilities)[number];

export interface InitOptions {
  cwd?: string;
  yes?: boolean;
  config?: boolean;
  agents?: string[];
  utilities?: string[];
  force?: boolean;
}
export interface ProjectDetection {
  root: string;
  gitRepository: boolean;
  projectTypes: string[];
  detectedAgents: Provider[];
}
export async function detectProject(cwd = process.cwd()): Promise<ProjectDetection> {
  const root = path.resolve(cwd);
  const projectTypes: string[] = [];
  if (await exists(path.join(root, 'package.json'))) {
    projectTypes.push('Node.js');
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
      if (dependencies.typescript) projectTypes.push('TypeScript');
      if (dependencies.react || dependencies.next) projectTypes.push('React');
    } catch { projectTypes.push('Node.js (unreadable package.json)'); }
  }
  for (const [file, name] of [['pyproject.toml', 'Python'], ['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pom.xml', 'Java/Maven'], ['build.gradle', 'Java/Gradle']] as const) if (await exists(path.join(root, file))) projectTypes.push(name);
  if (!projectTypes.length) projectTypes.push('General project');
  const detectedAgents: Provider[] = [];
  for (const provider of providers) if (await exists(path.join(root, providerDirectory(provider)))) detectedAgents.push(provider);
  let gitRepository = false;
  try { await git(['rev-parse', '--is-inside-work-tree'], root); gitRepository = true; } catch { /* Non-Git projects are supported by local utilities. */ }
  return { root, gitRepository, projectTypes, detectedAgents };
}
function validUtilities(values: string[] | undefined): Utility[] {
  if (!values?.length) return [];
  return [...new Set(values.flatMap(value => value.split(',')).map(value => value.trim()).filter(Boolean))].map(value => {
    if (!(selectableUtilities as readonly string[]).includes(value)) throw new Error(`Unknown utility "${value}". Choose ${selectableUtilities.join(', ')}.`);
    return value as Utility;
  });
}
function validAgents(values: string[] | undefined): Provider[] {
  if (!values?.length) return [];
  return [...new Set(values.flatMap(value => value.split(',')).map(value => value.trim()).filter(Boolean))].map(value => {
    if (value === 'none') return undefined;
    if (!isProvider(value)) throw new Error(`Unknown agent "${value}". Choose ${providers.join(', ')}, or none.`);
    return value;
  }).filter((value): value is Provider => value !== undefined);
}
async function promptInit(detection: ProjectDetection): Promise<{ agents: Provider[]; utilities: Utility[]; configure: boolean }> {
  const rl = createInterface({ input, output });
  try {
    console.log(`Project: ${detection.projectTypes.join(', ')}; Git: ${detection.gitRepository ? 'detected' : 'not detected'}`);
    const agentAnswer = (await rl.question(`Agents to configure (${providers.join(', ')}, comma-separated; none to skip) [${detection.detectedAgents.join(',') || 'none'}]: `)).trim();
    const agents = validAgents(agentAnswer ? [agentAnswer] : detection.detectedAgents);
    const utilityAnswer = (await rl.question(`Utilities to enable (${selectableUtilities.join(', ')}) [all]: `)).trim();
    const utilities = utilityAnswer ? validUtilities([utilityAnswer]) : [...selectableUtilities];
    const configAnswer = (await rl.question('Create .craftkitrc.json with safe defaults? [Y/n]: ')).trim().toLowerCase();
    return { agents, utilities, configure: configAnswer !== 'n' && configAnswer !== 'no' };
  } finally { rl.close(); }
}

export async function initializeProject(options: InitOptions = {}): Promise<Record<string, unknown>> {
  const detection = await detectProject(options.cwd);
  let agents = validAgents(options.agents), utilities = validUtilities(options.utilities), configure = options.config ?? false;
  if (!options.yes && input.isTTY && output.isTTY) {
    const prompted = await promptInit(detection);
    agents = prompted.agents; utilities = prompted.utilities; configure = prompted.configure;
  } else {
    if (!options.agents) agents = detection.detectedAgents;
    if (!options.utilities) utilities = [...selectableUtilities];
    if (options.config === undefined) configure = true;
  }
  await assertSafeWritePath(detection.root, '.craftkit/decisions');
  await fs.mkdir(path.join(detection.root, '.craftkit', 'decisions'), { recursive: true });
  let configCreated = false;
  if (configure) {
    const selected = { ...defaultConfig, onboarding: { version: 1 as const, utilities } };
    configCreated = await writeNew(path.join(detection.root, '.craftkitrc.json'), `${JSON.stringify(selected, null, 2)}\n`, { root: detection.root });
  }
  const integrations: IntegrationResult[] = [];
  for (const provider of agents) integrations.push(await installIntegration(detection.root, provider, { ...(options.force ? { force: true } : {}) }));
  const conflicts = integrations.flatMap(result => result.changes.filter(change => change.action === 'conflict').map(change => `${result.provider}: ${change.path}`));
  const health = await runDoctor({ cwd: detection.root, fix: false });
  return {
    initialized: conflicts.length === 0,
    project: detection,
    utilities,
    configuration: configure ? (configCreated ? 'created' : 'existing; preserved') : 'not requested',
    integrations,
    conflicts,
    doctor: health,
    nextSteps: [
      'craftkit doctor',
      'craftkit diff --base main',
      'craftkit handoff save --task "Describe your task" --objective "Desired outcome"',
      'craftkit secrets scan',
    ],
  };
}

export type HealthStatus = 'pass' | 'warn' | 'fail';
export interface HealthCheck { id: string; status: HealthStatus; message: string; remediation?: string | undefined }
async function writable(directory: string): Promise<boolean> {
  try { await fs.access(directory, fs.constants.W_OK); return true; } catch { return false; }
}
export async function runDoctor(options: { cwd?: string; fix?: boolean } = {}): Promise<{ healthy: boolean; version: string; platform: string; checks: HealthCheck[] }> {
  const root = path.resolve(options.cwd ?? process.cwd());
  const checks: HealthCheck[] = [];
  const [major, minor] = process.versions.node.split('.').map(Number);
  const nodePass = (major ?? 0) > 20 || (major === 20 && (minor ?? 0) >= 19);
  checks.push({ id: 'node', status: nodePass ? 'pass' : 'fail', message: `Node.js ${process.versions.node} on ${process.platform}/${process.arch}`, ...(nodePass ? {} : { remediation: 'Install Node.js 20.19 or newer from https://nodejs.org/.' }) });
  try {
    const { readdir } = await import('node:fs/promises');
    const assets = await readdir(new URL(`${await assetRoot()}integrations/`, import.meta.url));
    checks.push({ id: 'installation', status: assets.length === 4 ? 'pass' : 'fail', message: assets.length === 4 ? 'Bundled executable and integration assets are present.' : 'Integration assets are incomplete.', ...(assets.length === 4 ? {} : { remediation: 'Reinstall craftkit from a complete npm artifact.' }) });
  } catch { checks.push({ id: 'installation', status: 'fail', message: 'Integration assets cannot be read.', remediation: 'Reinstall craftkit or run pnpm build in a source checkout.' }); }
  try {
    const config = await loadConfig(root);
    checks.push({ id: 'configuration', status: 'pass', message: `Configuration is valid (version ${config.version}).` });
  } catch (error) { checks.push({ id: 'configuration', status: 'fail', message: error instanceof Error ? error.message : String(error), remediation: 'Fix .craftkitrc.json or move it aside and run craftkit init --yes --config.' }); }
  let gitAvailable = true;
  try { const result = await runProcess('git', ['--version'], { cwd: root }); checks.push({ id: 'git', status: result.code === 0 ? 'pass' : 'warn', message: result.code === 0 ? result.stdout.trim() : 'Git is unavailable.', remediation: result.code === 0 ? undefined : 'Install Git for diff, scope, and repository analysis. File-based utilities still work.' }); }
  catch { gitAvailable = false; checks.push({ id: 'git', status: 'warn', message: 'Git executable was not found.', remediation: 'Install Git for diff, scope, and repository analysis. File-based utilities still work.' }); }
  if (gitAvailable) {
    try { await git(['rev-parse', '--is-inside-work-tree'], root); checks.push({ id: 'repository', status: 'pass', message: 'Git repository detected.' }); }
    catch { checks.push({ id: 'repository', status: 'warn', message: 'Current directory is not a Git repository.', remediation: 'Run inside a repository or use file/diff-input commands.' }); }
  }
  for (const provider of providers) {
    try {
      const status = await integrationStatus(root, provider);
      const local = await exists(path.join(root, providerDirectory(provider)));
      checks.push({ id: `integration.${provider}`, status: status.installed ? (status.conflicts ? 'warn' : 'pass') : (local ? 'warn' : 'pass'), message: status.installed ? `${provider}: ${status.changes.length} managed files${status.conflicts ? `, ${status.conflicts} locally modified` : ''}.` : local ? `${provider}: project directory detected but not managed by CraftKit.` : `${provider}: not installed.`, ...(status.conflicts || !status.installed ? { remediation: status.conflicts ? `Review modifications; craftkit install ${provider} --force only if replacement is intended.` : `Run craftkit install ${provider} to install project-level integration.` } : {}) });
    } catch (error) { checks.push({ id: `integration.${provider}`, status: 'fail', message: error instanceof Error ? error.message : String(error), remediation: 'Repair the integration manifest before installation.' }); }
  }
  for (const directory of ['.craftkit', '.craftkit/decisions']) {
    const absolute = path.join(root, directory);
    if (options.fix) {
      await assertSafeWritePath(root, directory);
      await fs.mkdir(absolute, { recursive: true });
    }
    if (!(await exists(absolute))) checks.push({ id: `filesystem.${directory}`, status: 'warn', message: `${directory} does not exist.`, remediation: 'Run craftkit init --yes or craftkit doctor --fix.' });
    else checks.push({ id: `filesystem.${directory}`, status: await writable(absolute) ? 'pass' : 'fail', message: `${directory} is ${await writable(absolute) ? 'writable' : 'not writable'}.`, remediation: await writable(absolute) ? undefined : 'Grant the current user write permission to the project directory.' });
  }
  try {
    const assetsRoot = await assetRoot();
    const requiredAssets = await Promise.all(providers.map(async provider => fs.readdir(new URL(`${assetsRoot}integrations/${provider}/`, import.meta.url))));
    checks.push({ id: 'dependencies', status: requiredAssets.every(files => files.length > 0) ? 'pass' : 'fail', message: requiredAssets.every(files => files.length > 0) ? 'Bundled runtime modules and all provider assets resolve correctly.' : 'One or more bundled provider assets are missing.', remediation: requiredAssets.every(files => files.length > 0) ? undefined : 'Reinstall craftkit from a complete npm artifact.' });
  } catch { checks.push({ id: 'dependencies', status: 'fail', message: 'Bundled provider assets cannot be resolved.', remediation: 'Reinstall craftkit or run pnpm build in a source checkout.' }); }
  return { healthy: checks.every(check => check.status !== 'fail'), version: CRAFTKIT_VERSION, platform: `${process.platform}/${process.arch}`, checks };
}
export async function removeIntegration(root: string, provider: Provider): Promise<IntegrationResult> { return uninstallIntegration(path.resolve(root), provider); }
