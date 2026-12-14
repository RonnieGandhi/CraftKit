import type { RecordUsage, TokenDietAdapter, UsageField } from './types.js';

export type UnknownRecord = Record<string, unknown>;

export function isObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objectAt(value: unknown, key: string): UnknownRecord | undefined {
  if (!isObject(value)) return undefined;
  const child = value[key];
  return isObject(child) ? child : undefined;
}

function usageObject(record: UnknownRecord, adapter: TokenDietAdapter): UnknownRecord | undefined {
  if (adapter === 'codex') return objectAt(record.response, 'usage') ?? objectAt(record, 'usage');
  if (adapter === 'claude') return objectAt(record.message, 'usage') ?? objectAt(record, 'usage');
  return objectAt(record, 'usage') ?? objectAt(record.response, 'usage') ?? objectAt(record.message, 'usage');
}

function invalidUsageObject(record: UnknownRecord, adapter: TokenDietAdapter): boolean {
  const nested = adapter === 'codex' ? objectAt(record, 'response') : adapter === 'claude' ? objectAt(record, 'message') : undefined;
  if (nested && 'usage' in nested && !isObject(nested.usage)) return true;
  return 'usage' in record && !isObject(record.usage);
}

interface Count {
  value: number | null;
  present: boolean;
  invalid: boolean;
}

function count(usage: UnknownRecord | undefined, keys: string[]): Count {
  if (!usage) return { value: null, present: false, invalid: false };
  for (const key of keys) {
    if (!(key in usage)) continue;
    const value = usage[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return { value, present: true, invalid: false };
    return { value: null, present: true, invalid: true };
  }
  return { value: null, present: false, invalid: false };
}

function reportedTotal(usage: UnknownRecord | undefined, adapter: TokenDietAdapter): Count {
  if (!usage) return count(undefined, []);
  if (adapter === 'claude' || adapter === 'codex') return count(usage, ['total_tokens', 'totalTokens']);
  return count(usage, ['totalTokens', 'total_tokens']);
}

/** Read only counters present in the log. Never infer a missing side by subtraction. */
export function extractUsage(record: UnknownRecord, adapter: TokenDietAdapter): RecordUsage {
  const usage = usageObject(record, adapter);
  const input = adapter === 'claude'
    ? count(usage, ['input_tokens', 'inputTokens'])
    : adapter === 'codex'
      ? count(usage, ['input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens'])
      : count(usage, ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']);
  const output = adapter === 'claude'
    ? count(usage, ['output_tokens', 'outputTokens'])
    : adapter === 'codex'
      ? count(usage, ['output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens'])
      : count(usage, ['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens']);
  const details = objectAt(usage, 'input_tokens_details') ?? objectAt(usage, 'inputTokensDetails');
  const cached = adapter === 'codex'
    ? count(details, ['cached_tokens', 'cachedTokens'])
    : count(usage, ['cachedInputTokens', 'cached_input_tokens']);
  const cacheRead = adapter === 'claude' ? count(usage, ['cache_read_input_tokens', 'cacheReadInputTokens']) : cached;
  const cacheCreation = adapter === 'claude'
    ? count(usage, ['cache_creation_input_tokens', 'cacheCreationInputTokens'])
    : count(undefined, []);
  const total = reportedTotal(usage, adapter);
  const missing: UsageField[] = [];
  if (input.value === null) missing.push('inputTokens');
  if (output.value === null) missing.push('outputTokens');

  let totalTokens = total.value;
  let totalDerived = false;
  // OpenAI/Codex cached tokens are already included in input_tokens. Claude's
  // cache counters are separate input components and must be included once.
  if (totalTokens === null && !total.invalid && input.value !== null && output.value !== null) {
    totalTokens = input.value + output.value + (cacheRead.value ?? 0) + (cacheCreation.value ?? 0);
    if (!Number.isSafeInteger(totalTokens)) totalTokens = null;
    else totalDerived = true;
  }
  if (totalTokens === null) missing.push('totalTokens');
  const counts = [input, output, total, cached, cacheRead, cacheCreation];
  const invalid = counts.some(item => item.invalid) || invalidUsageObject(record, adapter);
  const present = counts.some(item => item.present);
  const status = invalid ? 'invalid' : !present ? 'missing' : missing.length ? 'partial' : 'complete';
  return {
    inputTokens: input.value,
    outputTokens: output.value,
    totalTokens,
    cacheReadTokens: cacheRead.value,
    cacheCreationTokens: cacheCreation.value,
    missing,
    status,
    totalDerived,
  };
}

function text(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(text);
  if (!isObject(value)) return value === undefined || value === null ? [] : [JSON.stringify(value)];
  // Tool arguments describe input, not output. Text and tool_result content are
  // the portable output shapes shared by Claude and Codex event logs.
  if (value.type === 'tool_use' || value.type === 'function_call') return [];
  if (value.type === 'tool_result' && 'content' in value) return text(value.content);
  if (value.type === 'function_call_output' && 'output' in value) return text(value.output);
  const keys = ['text', 'content', 'output', 'result'];
  return keys.flatMap(key => key in value ? text(value[key]) : []);
}

/** Extract output text without serializing prompts or tool arguments as output. */
export function extractOutput(record: UnknownRecord, adapter: TokenDietAdapter): string {
  let value: unknown;
  if (adapter === 'codex') {
    const response = objectAt(record, 'response');
    value = response && 'output' in response ? response.output : record.output ?? record.result ?? record.content ?? record.text;
  } else if (adapter === 'claude') {
    const message = objectAt(record, 'message');
    value = message && 'content' in message ? message.content : record.output ?? record.result ?? record.content ?? record.text;
  } else {
    value = record.output ?? record.result ?? record.response ?? record.content ?? record.text;
  }
  return text(value).join('\n');
}
