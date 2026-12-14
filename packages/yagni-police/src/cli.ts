import { readFile } from 'node:fs/promises';
import { emit, getDiff, loadConfig } from '@craftkit/core';
import type { Command } from 'commander';
import { analyzeYagni } from './analyzer.js';

export interface YagniCheckOptions { base?: string; diff?: string }

export function registerYagni(program: Command): void {
  registerYagniCommand(program, 'yagni');
}

/** Register `check` directly for the standalone craftkit-yagni executable. */
export function registerYagniCheck(program: Command): void {
  registerYagniCommand(program, 'check', true);
}

function registerYagniCommand(program: Command, name: string, standalone = false): void {
  const yagni = program.command(name).description('review added diff lines for speculative and unnecessary code');
  const check = standalone ? yagni : yagni.command('check');
  check
    .description('run deterministic YAGNI heuristics against a unified diff')
    .option('--base <ref>', 'analyze changes from the merge base of this Git ref and HEAD')
    .option('--diff <file>', 'read a unified diff from a file instead of invoking Git; use - for stdin')
    .action(async (options: YagniCheckOptions, command: Command) => {
      if (options.base !== undefined && options.diff !== undefined) throw new Error('--base and --diff cannot be used together.');
      if (!(await loadConfig(process.cwd())).yagni.enabled) throw new Error('YAGNI Police is disabled by configuration. Re-enable yagni.enabled before checking a diff.');
      const text = options.diff !== undefined ? await readDiff(options.diff) : await getDiff(process.cwd(), options.base);
      const result = analyzeYagni(text);
      emit(command, result);
      if (result.findings.length && command.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings) process.exitCode = 1;
    });
}

async function readDiff(file: string): Promise<string> {
  if (file !== '-') return readFile(file, 'utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}
