import path from 'node:path';
import { emit, listFiles, readText, report } from '@craftkit/core';
import type { Command } from 'commander';
import type { Finding } from '@craftkit/core';
import { analyzeFailures, supportedSourceExtensions } from './analyzer.js';

/** Register `craftkit failure [files...]`. Read and analysis errors become report limitations. */
export function registerFailure(program: Command): Command {
  const command = program.command('failure')
    .description('find unhandled failures, unsafe retries, missing timeouts, and partial side effects in TypeScript/JavaScript')
    .argument('[files...]', 'source files relative to the current working directory (default: discover supported source files)')
    .action(async (files: string[], _options: unknown, actionCommand: Command) => {
      const root = process.cwd();
      const limitations: string[] = [];
      const findings: Finding[] = [];
      let selected: string[];
      try {
        selected = files.length > 0 ? files : await listFiles(root, {
          extensions: [...supportedSourceExtensions],
          ignore: /(^|\/)(node_modules|\.git|dist|coverage|build|\.next|\.nuxt|\.turbo|\.craftkit)(\/|$)/,
        });
      } catch (error) {
        selected = [];
        limitations.push(`Unable to list source files under ${root}: ${error instanceof Error ? error.message : String(error)}`);
      }
      let analyzed = 0;
      for (const file of selected) {
        const displayName = file.split(path.sep).join('/');
        try {
          const source = await readText(root, file);
          const result = analyzeFailures(source, displayName);
          findings.push(...result.findings);
          limitations.push(...result.limitations);
          if ((supportedSourceExtensions as readonly string[]).includes(path.extname(file).toLowerCase())) analyzed += 1;
        } catch (error) {
          limitations.push(`${displayName}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (selected.length === 0 && limitations.length === 0) limitations.push(`No supported TypeScript or JavaScript source files found under ${root}.`);
      findings.sort((left, right) => (left.location?.file ?? '').localeCompare(right.location?.file ?? '') || (left.location?.line ?? 0) - (right.location?.line ?? 0) || left.id.localeCompare(right.id));
      const result = report('failure-finder', findings, [...new Set(limitations)], `${analyzed} source file${analyzed === 1 ? '' : 's'} analyzed; ${findings.length} failure-handling finding${findings.length === 1 ? '' : 's'}. Absence of findings is not proof of safety.`);
      emit(actionCommand, result);
      if (actionCommand.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings && findings.length > 0) process.exitCode = 1;
    });
  return command;
}
