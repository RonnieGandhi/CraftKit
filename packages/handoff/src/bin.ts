#!/usr/bin/env node
import { Command } from 'commander';
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { registerHandoff } from './cli.js';
export * from './index.js';
export async function main(): Promise<void> {
  const program = new Command().name('craftkit-handoff').description('Create and inspect evidence-aware agent handoffs').version('0.1.0').option('--json', 'emit JSON').option('--markdown', 'emit Markdown').showHelpAfterError();
  registerHandoff(program, { standalone: true });
  try { await program.parseAsync(process.argv); } catch (error) { console.error(`craftkit-handoff: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
