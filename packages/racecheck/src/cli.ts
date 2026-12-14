import path from 'node:path';
import type { Command } from 'commander';
import { emit, listFiles, readText, report, type Finding, type RiskReport } from '@craftkit/core';
import { analyzeRacecheck } from './analyzer.js';
import { supportedExtensions } from './model.js';

function supported(file: string): boolean {
  return supportedExtensions.some(extension => file.toLowerCase().endsWith(extension));
}

/** Register `racecheck [files...]`; paths are interpreted below the current cwd. */
export function registerRacecheck(program: Command): Command {
  const command = program.command('racecheck')
    .description('find async check-then-act and shared-state races in TypeScript/JavaScript')
    .argument('[files...]', 'source files to scan (defaults to supported files below cwd)')
    .action(async (files: string[], _options: object, actionCommand: Command) => {
      const root = process.cwd();
      const selected = files.length ? files : await listFiles(root, { extensions: [...supportedExtensions] });
      const findings: Finding[] = [];
      const limitations: string[] = [];
      let scanned = 0;
      for (const input of selected) {
        if (!supported(input)) {
          limitations.push(`${input}: unsupported language; only TypeScript/JavaScript (${supportedExtensions.join(', ')}) are analyzed.`);
          continue;
        }
        const relative = path.relative(root, path.resolve(root, input)).split(path.sep).join('/');
        try {
          const source = await readText(root, input);
          const result = analyzeRacecheck(source, relative);
          scanned += 1;
          findings.push(...result.findings);
          // File-specific parse diagnostics are useful, but keep global heuristic
          // limitations once on the aggregate report rather than repeating them.
          limitations.push(...result.limitations.filter(item => item.includes('parse diagnostic') || item.includes('control-flow')).map(item => `${relative}: ${item}`));
        } catch (error) {
          limitations.push(`${input}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!selected.length) limitations.push('No supported TypeScript/JavaScript source files found below the current working directory.');
      const result: RiskReport = report('racecheck', findings, [...new Set(limitations)], `${findings.length} race pattern${findings.length === 1 ? '' : 's'} across ${scanned} scanned file${scanned === 1 ? '' : 's'}; absence of findings is not proof of safety.`);
      emit(actionCommand, result);
      if (actionCommand.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings && findings.length) process.exitCode = 1;
    });
  return command;
}
