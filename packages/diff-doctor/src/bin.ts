#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { createDiffCommand } from './cli.js';
export * from './index.js';
export async function main(): Promise<void> {
  const program = createDiffCommand().name('craftkit-diff').version('0.1.0').option('--json', 'emit JSON').option('--markdown', 'emit Markdown').showHelpAfterError();
  try { await program.parseAsync(process.argv); } catch (error) { console.error(`craftkit-diff: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
