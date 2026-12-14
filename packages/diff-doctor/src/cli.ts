import { emit, getDiff, loadConfig } from '@craftkit/core';
import { Command } from 'commander';
import { access, readFile } from 'node:fs/promises';
import { analyzeDiff } from './analyze.js';

/** Build the standalone `diff` command. */
export function createDiffCommand(): Command {
  return new Command('diff')
    .description('Inspect a Git diff for deterministic review risks (not a semantic review)')
    .option('--base <ref>', 'compare the merge base of this ref with HEAD (defaults to diffDoctor.baseBranch)')
    .option('--diff <file>', 'read a unified diff file, or - for stdin')
    .option('--fail-on-findings', 'exit 1 when findings are present')
    .option('--severity-threshold <severity>', 'omit findings below low, medium, high, or critical (defaults to diffDoctor.severityThreshold)')
    .action(async (options: { base?: string; diff?: string; severityThreshold?: string }, command: Command) => {
      if (options.base && options.diff) throw new Error('--base and --diff cannot be used together.');
      const hasConfig = await access('.craftkitrc.json').then(() => true, () => false);
      const config = await loadConfig(process.cwd());
      const base = options.base ?? (options.diff || !hasConfig ? undefined : config.diffDoctor.baseBranch);
      const severityThreshold = options.severityThreshold ?? config.diffDoctor.severityThreshold;
      const rank = { low: 0, medium: 1, high: 2, critical: 3 } as const;
      if (!Object.hasOwn(rank, severityThreshold)) throw new Error('--severity-threshold must be low, medium, high, or critical.');
      let text: string;
      if (options.diff === '-') {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
        text = Buffer.concat(chunks).toString('utf8');
      } else text = options.diff ? await readFile(options.diff, 'utf8') : await getDiff(process.cwd(), base);
      const threshold = rank[severityThreshold as keyof typeof rank];
      const analysis = analyzeDiff(text);
      const result = { ...analysis, findings: analysis.findings.filter(finding => (rank[finding.severity as keyof typeof rank] ?? -1) >= threshold) };
      emit(command, result);
      if (result.findings.length && command.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings) process.exitCode = 1;
    });
}

export const registerDiffDoctorCli = registerDiffDoctor;
export const registerDiff = registerDiffDoctor;
/** Register the `diff` command on a CraftKit Commander program. */
export function registerDiffDoctor(program: Command): Command {
  const command = createDiffCommand();
  program.addCommand(command);
  return command;
}
