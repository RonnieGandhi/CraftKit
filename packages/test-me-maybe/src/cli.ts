import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import { emit, getDiff, readText, requireRepository } from '@craftkit/core';
import { analyzeTests } from './analyzer.js';

export function registerTest(program: Command): Command {
  const group = program.command('test').description('Suggest tests for changed code');
  group.command('suggest')
    .description('Analyze changed TypeScript/JavaScript and suggest missing test cases')
    .option('--base <ref>', 'Git base ref used for a three-dot diff')
    .option('--diff [file]', 'Read a unified diff from a file or stdin (-)')
    .option('--skeleton', 'Include editable Vitest test skeletons in suggestions')
    .action(async (options: { base?: string; diff?: string | boolean; skeleton?: boolean }, command: Command) => {
      const root = await requireRepository(process.cwd());
      const diff = await inputDiff(root, options);
      const analysis = await analyzeTests(diff, { root, skeleton: options.skeleton ?? false });
      emit(command, analysis);
      if (command.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings && analysis.findings.length) process.exitCode = 1;
    });
  return group;
}

async function inputDiff(root: string, options: { base?: string; diff?: string | boolean }): Promise<string> {
  if (typeof options.diff === 'string' && options.diff !== '-') {
    if (options.diff.includes('diff --git ')) return options.diff;
    const target = path.resolve(root, options.diff);
    return path.relative(root, target).startsWith('..')
      ? fs.readFile(target, 'utf8')
      : readText(root, target, 10_000_000);
  }
  if (options.diff === '-') return readStdin();
  return getDiff(root, options.base);
}
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}
