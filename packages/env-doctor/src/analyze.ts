import path from 'node:path';
import { exists, listFiles, readText } from '@craftkit/core';
import { parseEnvDocument } from './parser.js';
import { loadSchema, validateValue, type EnvSchema } from './schema.js';

export const REDACTED = '[REDACTED]';
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.cs', '.php', '.swift'];
const SOURCE_IGNORE = /(^|\/)(?:node_modules|\.git|dist|coverage|build|\.next|\.nuxt|\.output|vendor|\.craftkit)(?:\/|$)|(^|\/)\.env(?:\..+)?$/;
const SECRET_NAME = /(?:^|_)(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIALS?|AUTH(?:ORIZATION)?|COOKIE|SESSION)(?:$|_)/;

export interface AnalyzeEnvOptions {
  cwd?: string;
  envFile?: string;
  exampleFile?: string;
  /** Explicit schema path, relative to cwd. Defaults to .craftkit/env.schema.json. */
  schemaFile?: string;
  /** Optional in-memory schema, useful to callers that already loaded it. */
  schema?: EnvSchema;
  /** Maximum source files inspected for static references. Defaults to 2,000. */
  maxSourceFiles?: number;
  /** Maximum size of each source file. Defaults to 1 MB. */
  maxSourceBytes?: number;
}

export interface EnvIssue {
  code: 'env-parse' | 'example-parse' | 'required-missing' | 'invalid-value' | 'schema-invalid';
  variable?: string;
  line?: number;
  message: string;
}

export interface EnvDifference {
  variable: string;
  kind: 'missing-example' | 'missing-actual' | 'different';
  actual?: string;
  example?: string;
}

export interface EnvAnalysis {
  envFile: string;
  exampleFile: string;
  schemaFile: string;
  schemaLoaded: boolean;
  actual: Record<string, string>;
  example: Record<string, string>;
  issues: EnvIssue[];
  differences: EnvDifference[];
  unusedVariables: string[];
  codeReferences: Record<string, string[]>;
  limitations: string[];
}

export interface EnvReport {
  version: '1.0';
  tool: 'env-doctor';
  status: 'success' | 'findings';
  summary: string;
  data: EnvAnalysis;
}

/** True for conventional sensitive names or an explicit schema secret marker. */
export function isSecret(name: string, schema?: EnvSchema): boolean {
  return schema?.variables[name]?.secret === true || SECRET_NAME.test(name);
}

function safeValue(name: string, value: string, schema?: EnvSchema): string {
  return isSecret(name, schema) ? REDACTED : value;
}

function redactValues(values: Record<string, string>, schema?: EnvSchema): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, safeValue(name, value, schema)]));
}

interface SourceScan {
  references: Record<string, string[]>;
  limitations: string[];
}

async function scanReferences(cwd: string, names: Set<string>, maxFiles: number, maxBytes: number): Promise<SourceScan> {
  const references: Record<string, string[]> = Object.fromEntries([...names].map(name => [name, []]));
  const limitations = [
    'Static source-text references are heuristic: dynamic access, configuration indirection, and unsupported languages can cause false unused-variable reports.'
  ];
  let files: string[];
  try {
    files = await listFiles(cwd, { extensions: SOURCE_EXTENSIONS, ignore: SOURCE_IGNORE, limit: maxFiles });
  } catch (error) {
    limitations.push(`Source scan failed: ${error instanceof Error ? error.message : String(error)}`);
    return { references, limitations };
  }
  if (files.length >= maxFiles) limitations.push(`Source scan reached the ${maxFiles}-file limit; unused-variable results may be incomplete.`);

  for (const file of files) {
    let source: string;
    try {
      source = await readText(cwd, file, maxBytes);
    } catch (error) {
      limitations.push(`Skipped source file ${file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    for (const name of names) {
      const locations = references[name];
      if (!locations) continue;
      const pattern = new RegExp(`\\b${name}\\b`, 'g');
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(source)) !== null) {
        const line = source.slice(0, match.index).split('\n').length;
        const location = `${file}:${line}`;
        if (!locations.includes(location)) locations.push(location);
      }
    }
  }
  return { references, limitations };
}

/**
 * Analyze a project without changing any files. Returned values, differences,
 * and diagnostics are redacted; raw dotenv values never enter the report.
 */
export async function analyzeEnv(options: AnalyzeEnvOptions = {}): Promise<EnvReport> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const envFile = options.envFile ?? '.env';
  const exampleFile = options.exampleFile ?? '.env.example';
  const maxFiles = Math.max(1, Math.floor(options.maxSourceFiles ?? 2_000));
  const maxBytes = Math.max(1, Math.floor(options.maxSourceBytes ?? 1_000_000));
  const issues: EnvIssue[] = [];
  const limitations: string[] = [];

  const schemaFile = options.schemaFile ?? '.craftkit/env.schema.json';
  const loadedSchema = options.schema ? { schema: options.schema } : await loadSchema(cwd, schemaFile);
  const schema = loadedSchema.schema;
  if (loadedSchema.error) issues.push({ code: 'schema-invalid', message: loadedSchema.error });

  let actualValues: Record<string, string> = {};
  if (await exists(path.join(cwd, envFile))) {
    try {
      const parsed = parseEnvDocument(await readText(cwd, envFile, 2_000_000));
      actualValues = parsed.values;
      for (const issue of parsed.issues) issues.push({ code: 'env-parse', line: issue.line, message: `${envFile}:${issue.line}: ${issue.message}` });
    } catch (error) {
      issues.push({ code: 'env-parse', message: `${envFile}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  let exampleValues: Record<string, string> = {};
  if (await exists(path.join(cwd, exampleFile))) {
    try {
      const parsed = parseEnvDocument(await readText(cwd, exampleFile, 2_000_000));
      exampleValues = parsed.values;
      for (const issue of parsed.issues) issues.push({ code: 'example-parse', line: issue.line, message: `${exampleFile}:${issue.line}: ${issue.message}` });
    } catch (error) {
      issues.push({ code: 'example-parse', message: `${exampleFile}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  if (schema) {
    for (const [name, definition] of Object.entries(schema.variables)) {
      const value = actualValues[name];
      if (value === undefined) {
        if (definition.required) issues.push({ code: 'required-missing', variable: name, message: `Required variable ${name} is missing from ${envFile}.` });
      } else {
        const error = validateValue(name, value, definition);
        if (error) issues.push({ code: 'invalid-value', variable: name, message: isSecret(name, schema) ? `Invalid ${name}: value does not satisfy type ${definition.type}.` : error });
      }
    }
  }

  const differences: EnvDifference[] = [];
  const comparisonNames = new Set([...Object.keys(actualValues), ...Object.keys(exampleValues)]);
  for (const name of [...comparisonNames].sort()) {
    const actual = actualValues[name];
    const example = exampleValues[name];
    if (actual !== undefined && example === undefined) {
      differences.push({ variable: name, kind: 'missing-example', actual: safeValue(name, actual, schema) });
    } else if (actual === undefined && example !== undefined) {
      differences.push({ variable: name, kind: 'missing-actual', example: safeValue(name, example, schema) });
    } else if (actual !== undefined && example !== undefined && actual !== example) {
      differences.push({ variable: name, kind: 'different', actual: safeValue(name, actual, schema), example: safeValue(name, example, schema) });
    }
  }

  const names = new Set([...comparisonNames, ...Object.keys(schema?.variables ?? {})]);
  const scan = await scanReferences(cwd, names, maxFiles, maxBytes);
  limitations.push(...scan.limitations);
  const unusedVariables = Object.keys(actualValues).filter(name => (scan.references[name]?.length ?? 0) === 0).sort();
  const data: EnvAnalysis = {
    envFile,
    exampleFile,
    schemaFile,
    schemaLoaded: schema !== undefined,
    actual: redactValues(actualValues, schema),
    example: redactValues(exampleValues, schema),
    issues,
    differences,
    unusedVariables,
    codeReferences: scan.references,
    limitations
  };
  const summary = `${issues.length} issue${issues.length === 1 ? '' : 's'}, ${differences.length} example difference${differences.length === 1 ? '' : 's'}, ${unusedVariables.length} potentially unused variable${unusedVariables.length === 1 ? '' : 's'}.`;
  return { version: '1.0', tool: 'env-doctor', status: issues.length || differences.length || unusedVariables.length ? 'findings' : 'success', summary, data };
}
