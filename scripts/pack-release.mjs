import { mkdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { selectCommand } from './select-command.mjs';
const output = path.resolve('artifacts');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const directory of ['cli', 'diff-doctor', 'handoff', 'yagni-police', 'seatbelt']) {
  const selected = selectCommand('pnpm', ['pack', '--pack-destination', output]);
  const result = spawnSync(selected.command, selected.args, { cwd: path.join('packages', directory), encoding: 'utf8', windowsVerbatimArguments: true });
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  console.log(result.stdout.trim().split('\n').at(-1));
}
