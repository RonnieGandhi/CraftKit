import path from 'node:path';
import type { Command } from 'commander';
import { emit, result } from '@craftkit/core';
import { analyzeBlastRadius } from './analyzer.js';

export interface BlastRadiusCliOptions { graph?: boolean }

/** Register `craftkit blast-radius <file> [--graph]`. */
export function registerBlastRadius(program: Command): void {
  program.command('blast-radius')
    .description('show files affected by changes through TypeScript/JavaScript imports and re-exports')
    .argument('<file>', 'target file, relative to the current working directory')
    .option('--graph', 'include the complete dependency graph')
    .action((file: string, options: BlastRadiusCliOptions, command: Command) => {
      const root = process.cwd();
      const graph = analyzeBlastRadius(root, file);
      const summary = { target: graph.target ?? path.normalize(file), affected: graph.affected, directDependents: graph.directDependents, dependencies: graph.dependencies, unresolved: graph.unresolved };
      emit(command, result('blast-radius', options.graph ? { ...summary, graph } : summary));
    });
}
