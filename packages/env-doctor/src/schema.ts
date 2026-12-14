import path from 'node:path';
import { exists, readText } from '@craftkit/core';

export type EnvType = 'string' | 'number' | 'boolean' | 'enum' | 'url' | 'json';

export interface EnvVariableSchema {
  type: EnvType;
  required: boolean;
  values?: string[];
  description?: string;
  example?: string;
  secret?: boolean;
}

export interface EnvSchema {
  variables: Record<string, EnvVariableSchema>;
}

type JsonObject = Record<string, unknown>;

function object(value: unknown, label: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as JsonObject;
}

function optionalString(source: JsonObject, key: string, label: string): string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${label}.${key} must be a string.`);
  return value;
}

function knownKeys(source: JsonObject, allowed: string[], label: string): void {
  const unknown = Object.keys(source).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error(`${label} has unknown ${unknown.length === 1 ? 'property' : 'properties'}: ${unknown.join(', ')}.`);
}

/** Normalize both supported schema layouts into one strict representation. */
export function parseSchema(input: unknown): EnvSchema {
  const source = object(input, 'Schema');
  knownKeys(source, ['version', 'variables'], 'Schema');
  if (source.version !== undefined && source.version !== 1) throw new Error('Schema.version must be 1 when provided.');
  const rawVariables = object(source.variables, 'Schema.variables');
  const variables: Record<string, EnvVariableSchema> = {};
  for (const [name, inputDefinition] of Object.entries(rawVariables)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid environment variable name: ${name}.`);
    const definition = object(inputDefinition, `Variable ${name}`);
    knownKeys(definition, ['type', 'required', 'optional', 'values', 'enum', 'description', 'example', 'secret'], `Variable ${name}`);
    if (definition.type !== 'string' && definition.type !== 'number' && definition.type !== 'boolean' && definition.type !== 'enum' && definition.type !== 'url' && definition.type !== 'json') {
      throw new Error(`Variable ${name}.type must be string, number, boolean, enum, url, or json.`);
    }
    if (definition.required !== undefined && typeof definition.required !== 'boolean') throw new Error(`Variable ${name}.required must be a boolean.`);
    if (definition.optional !== undefined && typeof definition.optional !== 'boolean') throw new Error(`Variable ${name}.optional must be a boolean.`);
    if (definition.required !== undefined && definition.optional !== undefined) throw new Error(`Variable ${name} cannot specify both required and optional.`);
    const required = definition.optional === true ? false : definition.required !== false;
    const rawValues = definition.values ?? definition.enum;
    let values: string[] | undefined;
    if (rawValues !== undefined) {
      if (definition.type !== 'enum' || !Array.isArray(rawValues) || !rawValues.length || rawValues.some(value => typeof value !== 'string')) {
        throw new Error(`Variable ${name} enum values must be a non-empty string array and require type "enum".`);
      }
      values = [...new Set(rawValues as string[])];
    }
    if (definition.type === 'enum' && !values) throw new Error(`Variable ${name} requires a non-empty values array for type "enum".`);
    if (definition.secret !== undefined && typeof definition.secret !== 'boolean') throw new Error(`Variable ${name}.secret must be a boolean.`);
    const description = optionalString(definition, 'description', `Variable ${name}`);
    const exampleValue = definition.example;
    if (exampleValue !== undefined && !['string', 'number', 'boolean'].includes(typeof exampleValue)) throw new Error(`Variable ${name}.example must be a string, number, or boolean.`);
    const example = typeof exampleValue === 'string' ? exampleValue : typeof exampleValue === 'number' || typeof exampleValue === 'boolean' ? String(exampleValue) : undefined;
    variables[name] = {
      type: definition.type,
      required,
      ...(values ? { values } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(example !== undefined ? { example } : {}),
      ...(definition.secret !== undefined ? { secret: definition.secret } : {})
    };
  }
  return { variables };
}

export async function loadSchema(cwd: string, file = '.craftkit/env.schema.json'): Promise<{ schema?: EnvSchema; error?: string }> {
  if (!(await exists(path.join(cwd, file)))) return {};
  try {
    const raw: unknown = JSON.parse(await readText(cwd, file, 1_000_000));
    return { schema: parseSchema(raw) };
  } catch (error) {
    return { error: `${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Validate one parsed string against its schema. An empty string is a present value. */
export function validateValue(name: string, value: string, definition: EnvVariableSchema): string | undefined {
  let valid = true;
  switch (definition.type) {
    case 'string':
      break;
    case 'number': {
      const number = Number(value);
      valid = value.trim() !== '' && Number.isFinite(number);
      break;
    }
    case 'boolean':
      valid = /^(?:true|false|1|0|yes|no|on|off)$/i.test(value);
      break;
    case 'enum':
      valid = definition.values?.includes(value) ?? false;
      break;
    case 'url':
      try {
        const url = new URL(value);
        valid = url.protocol === 'http:' || url.protocol === 'https:';
      } catch { valid = false; }
      break;
    case 'json':
      try { JSON.parse(value); } catch { valid = false; }
      break;
  }
  return valid ? undefined : `Invalid ${name}: expected ${describeType(definition)}; received ${JSON.stringify(value)}.`;
}

function describeType(definition: EnvVariableSchema): string {
  if (definition.type === 'enum') return `one of ${(definition.values ?? []).map(value => JSON.stringify(value)).join(', ')}`;
  if (definition.type === 'boolean') return 'a boolean (true/false, 1/0, yes/no, or on/off)';
  if (definition.type === 'url') return 'an absolute HTTP(S) URL';
  return `a valid ${definition.type}`;
}
