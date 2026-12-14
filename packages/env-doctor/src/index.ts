import path from 'node:path';
import { emit } from '@craftkit/core';
import { Command } from 'commander';
import { analyzeEnv } from './analyze.js';
import { writeExample } from './example.js';

export { analyzeEnv, isSecret, REDACTED } from './analyze.js';
export type { AnalyzeEnvOptions, EnvAnalysis, EnvDifference, EnvIssue, EnvReport } from './analyze.js';
export { createExample, writeExample } from './example.js';
export type { WriteExampleOptions, WriteExampleResult } from './example.js';
export { parseEnv, parseEnvDocument } from './parser.js';
export type { EnvDocument, EnvParseIssue } from './parser.js';
export { loadSchema, parseSchema, validateValue } from './schema.js';
export type { EnvSchema, EnvType, EnvVariableSchema } from './schema.js';

export interface EnvCommandOptions {
  cwd?: string;
  file?: string;
  example?: string;
  schema?: string;
  writeExample?: boolean;
  replace?: boolean;
}

/** Register `craftkit env`; returns the parent program for Commander chaining. */
export function registerEnv(program: Command): Command {
  const run = async (options: EnvCommandOptions, command: Command): Promise<void> => {
    const cwd = path.resolve(options.cwd ?? process.cwd());
    const common = {
      cwd,
      ...(options.file !== undefined ? { envFile: options.file } : {}),
      ...(options.example !== undefined ? { exampleFile: options.example } : {}),
      ...(options.schema !== undefined ? { schemaFile: options.schema } : {})
    };
    if (options.replace && !options.writeExample) throw new Error('--replace requires --write-example.');
    if (options.writeExample) {
      const result = await writeExample({ ...common, ...(options.replace !== undefined ? { replace: options.replace } : {}) });
      emit(command, { ...(await analyzeEnv(common)), written: result.file });
    } else emit(command, await analyzeEnv(common));
  };
  const env = program.command('env')
    .description('validate .env, compare .env.example, and report potentially unused variables')
    .option('--cwd <directory>', 'project directory', process.cwd())
    .option('--file <path>', 'actual dotenv file', '.env')
    .option('--example <path>', 'example dotenv file', '.env.example')
    .option('--schema <path>', 'schema file', '.craftkit/env.schema.json')
    .option('--write-example', 'create or update the example file (the only operation that writes)')
    .option('--replace', 'with --write-example, replace the example rather than preserving it', false)
    .action(run);
  env.command('check').description('validate environment configuration (same options as env)')
    .option('--cwd <directory>', 'project directory', process.cwd())
    .option('--file <path>', 'actual dotenv file', '.env')
    .option('--example <path>', 'example dotenv file', '.env.example')
    .option('--schema <path>', 'schema file', '.craftkit/env.schema.json')
    .option('--write-example', 'create or update the example file')
    .option('--replace', 'with --write-example, replace the example', false)
    .action(run);
  return program;
}
