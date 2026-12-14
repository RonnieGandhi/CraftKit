import path from 'node:path';
import { emit } from '@craftkit/core';
import type { Command } from 'commander';
import { initializeProject, isProvider, providers, runDoctor, type IntegrationResult } from './index.js';
import { installIntegration, uninstallIntegration } from './integrations.js';

function printIntegration(result: IntegrationResult): void {
  const lines = [`${result.provider}: ${result.installed ? 'installed' : 'not installed'}${result.conflicts ? `; ${result.conflicts} conflict(s)` : ''}`];
  for (const change of result.changes) lines.push(`  ${change.action}: ${change.path}${change.message ? ` — ${change.message}` : ''}`);
  console.log(lines.join('\n'));
}
export function registerOnboarding(program: Command): void {
  program.command('init')
    .description('detect the project and initialize CraftKit with safe, non-destructive defaults')
    .option('-y, --yes', 'non-interactive setup with safe defaults')
    .option('--config', 'create .craftkitrc.json if absent')
    .option('--agents <agents...>', `agents to configure: ${providers.join(', ')}, or none`)
    .option('--utilities <utilities...>', 'utilities to record as enabled (comma or space separated)')
    .option('--force', 'replace conflicting integration files; existing configuration is still preserved')
    .action(async (options: { yes?: boolean; config?: boolean; agents?: string[]; utilities?: string[]; force?: boolean }, command: Command) => {
      const result = await initializeProject(options);
      if (command.optsWithGlobals<{ json?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, result);
      else {
        console.log(`Project: ${(result.project as { projectTypes: string[] }).projectTypes.join(', ')}\nConfiguration: ${String(result.configuration)}\nUtilities: ${(result.utilities as string[]).join(', ')}`);
        for (const integration of result.integrations as IntegrationResult[]) printIntegration(integration);
        const conflicts = result.conflicts as string[];
        if (conflicts.length) console.log(`\nConflicts preserved:\n${conflicts.map(item => `- ${item}`).join('\n')}`);
        console.log(`\nNext steps:\n${(result.nextSteps as string[]).map(item => `  ${item}`).join('\n')}`);
      }
      if (!result.initialized) process.exitCode = 1;
    });

  const install = program.command('install').description('install project-level agent integrations without silently overwriting configuration');
  for (const provider of providers) install.command(provider)
    .description(`install ${provider} integration into ${provider === 'claude-code' ? '.claude' : provider === 'codex' ? '.agents and AGENTS.md' : provider === 'cursor' ? '.cursor' : '.opencode'}`)
    .option('--cwd <directory>', 'project root', process.cwd())
    .option('--force', 'replace conflicting integration files (append to Codex AGENTS.md without replacing it)')
    .action(async (options: { cwd: string; force?: boolean }, command: Command) => {
      const result = await installIntegration(path.resolve(options.cwd), provider, { ...(options.force ? { force: true } : {}) });
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, result); else printIntegration(result);
      if (!result.installed) process.exitCode = 1;
    });
  install.command('status').description('show project-level agent integration status')
    .option('--cwd <directory>', 'project root', process.cwd())
    .action(async (options: { cwd: string }, command: Command) => {
      const { integrationStatus } = await import('./integrations.js');
      const results = await Promise.all(providers.map(provider => integrationStatus(path.resolve(options.cwd), provider)));
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, results);
      else for (const result of results) printIntegration(result);
    });
  install.command('uninstall').alias('remove').description('remove only unmodified CraftKit-owned integration files')
    .argument('<provider>', `one of ${providers.join(', ')}`)
    .option('--cwd <directory>', 'project root', process.cwd())
    .action(async (providerName: string, options: { cwd: string }, command: Command) => {
      if (!isProvider(providerName)) throw new Error(`Unknown provider. Choose ${providers.join(', ')}.`);
      const result = await uninstallIntegration(path.resolve(options.cwd), providerName);
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, result); else printIntegration(result);
    });

  program.command('uninstall').description('uninstall an agent integration (alias for install uninstall)')
    .argument('<provider>', `one of ${providers.join(', ')}`)
    .option('--cwd <directory>', 'project root', process.cwd())
    .action(async (providerName: string, options: { cwd: string }, command: Command) => {
      if (!isProvider(providerName)) throw new Error(`Unknown provider. Choose ${providers.join(', ')}.`);
      const result = await uninstallIntegration(path.resolve(options.cwd), providerName);
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, result); else printIntegration(result);
    });

  program.command('doctor').description('check runtime, configuration, integrations, Git, dependencies, and filesystem health')
    .option('--cwd <directory>', 'project root', process.cwd())
    .option('--fix', 'create missing .craftkit directories; do not alter configuration or integrations')
    .action(async (options: { cwd: string; fix?: boolean }, command: Command) => {
      const result = await runDoctor(options);
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json || command.optsWithGlobals<{ markdown?: boolean }>().markdown) emit(command, result);
      else {
        console.log(`CraftKit ${result.version} on ${result.platform}`);
        for (const check of result.checks) console.log(`[${check.status.toUpperCase()}] ${check.id}: ${check.message}${check.remediation ? `\n  Fix: ${check.remediation}` : ''}`);
        console.log(result.healthy ? 'Health checks passed; warnings above explain optional setup.' : 'Health checks failed; apply the remediation above.');
      }
      if (!result.healthy) process.exitCode = 1;
    });
}
