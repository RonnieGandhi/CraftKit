import { Ajv, type ValidateFunction } from 'ajv';
import formatsPlugin from 'ajv-formats';
import fs from 'node:fs/promises';
const addFormats: (instance: Ajv) => unknown = formatsPlugin as unknown as (instance: Ajv) => unknown;
export async function validateSchemaFile(schemaPath: string, value: unknown): Promise<{ valid: boolean; errors: string[] }> {
  // Per-call validator state avoids duplicate $id registration when consumers
  // validate several values against the same protocol file.
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const schema: unknown = JSON.parse(await fs.readFile(schemaPath, 'utf8'));
  const validate = ajv.compile(schema as object);
  return validateValue(validate, value);
}
export function validateValue(validate: ValidateFunction, value: unknown): { valid: boolean; errors: string[] } {
  const valid = validate(value);
  return { valid: !!valid, errors: (validate.errors ?? []).map(e => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`) };
}
