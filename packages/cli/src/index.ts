#!/usr/bin/env node
import { Command } from 'commander';
import { loadConfig } from '@craftkit/core';
import { registerOnboarding } from './onboarding/cli.js';
import { CRAFTKIT_VERSION } from './onboarding/version.js';
import { registerHandoff } from '@craftkit/handoff';
import { registerDiff } from '@craftkit/diff-doctor';
import { registerYagni } from '@craftkit/yagni-police';
import { registerComplexity } from '@craftkit/complexity-check';
import { registerBlastRadius } from '@craftkit/blast-radius';
import { registerTest } from '@craftkit/test-me-maybe';
import { registerRacecheck } from '@craftkit/racecheck';
import { registerFailure } from '@craftkit/failure-finder';
import { registerReplay } from '@craftkit/replay';
import { registerDecisions } from '@craftkit/breadcrumbs';
import { registerContextPack } from '@craftkit/context-pack';
import { registerSeatbelt } from '@craftkit/seatbelt';
import { registerSecrets } from '@craftkit/secret-guard';
import { registerScope } from '@craftkit/scope-guard';
import { registerTokenDiet } from '@craftkit/token-diet';
import { registerLoopDetect } from '@craftkit/loop-detector';
import { registerContextPrune } from '@craftkit/context-pruner';
import { registerEnv } from '@craftkit/env-doctor';
import { registerWebhook } from '@craftkit/webhook-inspector';
import { registerCommand } from '@craftkit/command-doctor';

export function createCli(): Command {
  const program = new Command();
  program.name('craftkit').description('Engineering tools for AI agents.\nSmall, local-first utilities for code quality, reliability, handoffs, safety, and context.').version(CRAFTKIT_VERSION).option('--json', 'emit machine-readable JSON').option('--markdown', 'emit Markdown').option('--fail-on-findings', 'exit 1 when a report has findings', false).option('--fail-on-high-risk', 'exit 1 for high or critical overall risk', false).showHelpAfterError('(Run craftkit --help for usage.)').configureOutput({ outputError: (str, write) => write(`Error: ${str}`) });
  registerOnboarding(program);
  registerHandoff(program); registerDiff(program); registerYagni(program); registerComplexity(program);
  registerBlastRadius(program); registerTest(program); registerRacecheck(program); registerFailure(program);
  registerReplay(program); registerDecisions(program); registerContextPack(program); registerSeatbelt(program);
  registerSecrets(program); registerScope(program); registerTokenDiet(program); registerLoopDetect(program);
  registerContextPrune(program); registerEnv(program); registerWebhook(program); registerCommand(program);
  program.addHelpText('after', '\nSafety: analysis is local and heuristic. No findings does not mean code is safe.\nDocs: https://github.com/craftkit-dev/craftkit (placeholder until a repository is published)');
  return program;
}

export async function main(argv = process.argv): Promise<void> {
  const program = createCli();
  try {
    if (!argv.includes('--help') && !argv.includes('--version')) {
      if (argv.includes('--json') && argv.includes('--markdown')) throw new Error('--json and --markdown cannot be used together.');
      const config = await loadConfig(process.cwd());
      if (config.general.output === 'json' && !argv.includes('--markdown')) program.setOptionValue('json', true);
      if (config.general.output === 'markdown' && !argv.includes('--json')) program.setOptionValue('markdown', true);
      if (config.general.failOnHighRisk) program.setOptionValue('failOnHighRisk', true);
    }
    await program.parseAsync(argv);
  }
  catch (error) {
    console.error(`craftkit: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
const invokedPath = process.argv[1];
if (invokedPath) {
  const { realpathSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  if (import.meta.url === pathToFileURL(realpathSync(invokedPath)).href) await main();
}
