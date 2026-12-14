import type { ClaimSource, Handoff } from './model.js';
import { migrateHandoff } from './model.js';
function validSource(source: unknown): source is ClaimSource {
  return typeof source === 'object' && source !== null && !Array.isArray(source) && ('kind' in source && (source.kind === 'agent-reported' || source.kind === 'recorded'));
}
function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}
/** Match ajv-formats' full RFC3339 date-time validation, including leap seconds. */
function validDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split(/t|\s/i);
  if (parts.length !== 2) return false;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(parts[0] ?? '');
  const time = /^(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)(z|([+-])(\d{2})(?::?(\d{2}))?)$/i.exec(parts[1] ?? '');
  if (!date || !time) return false;
  const [year, month, day] = date.slice(1).map(Number);
  const [hour, minute, second] = time.slice(1, 4).map(Number);
  const offsetHour = Number(time[6] ?? 0);
  const offsetMinute = Number(time[7] ?? 0);
  if (month! < 1 || month! > 12 || day! < 1 || day! > daysInMonth(year!, month!) || offsetHour > 23 || offsetMinute > 59) return false;
  if (hour! <= 23 && minute! <= 59 && second! < 60) return true;
  const utcMinute = minute! - offsetMinute * (time[5] === '-' ? -1 : 1);
  const utcHour = hour! - offsetHour * (time[5] === '-' ? -1 : 1) - (utcMinute < 0 ? 1 : 0);
  return (utcHour === 23 || utcHour === -1) && (utcMinute === 59 || utcMinute === -1) && second! < 61;
}
export function validateHandoff(value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['Handoff must be an object.'];
  const h = value as Partial<Handoff>;
  if (h.version !== '1.0') errors.push('version must be "1.0".');
  if (!h.task?.trim()) errors.push('task is required.');
  if (!h.objective?.trim()) errors.push('objective is required.');
  if (!['in_progress', 'blocked', 'completed'].includes(h.status ?? '')) errors.push('status must be in_progress, blocked, or completed.');
  for (const field of ['createdAt', 'updatedAt'] as const) {
    if (h[field] !== undefined && !validDateTime(h[field])) errors.push(`${field} must be an RFC3339 date-time.`);
  }
  for (const field of ['completed', 'remaining', 'decisions', 'rejectedAlternatives', 'constraints', 'discoveries', 'risks', 'nextSteps'] as const) {
    if (!Array.isArray(h[field])) errors.push(`${field} must be an array.`);
    else h[field].forEach((item, index) => {
      if (!item.text?.trim()) errors.push(`${field}[${index}].text is required.`);
      if (!validSource(item.source)) errors.push(`${field}[${index}].source must identify agent-reported or recorded provenance.`);
    });
  }
  if (!Array.isArray(h.files)) errors.push('files must be an array.');
  else h.files.forEach((file, index) => {
    if (!file.path?.trim()) errors.push(`files[${index}].path is required.`);
    if (!validSource(file.source)) errors.push(`files[${index}].source must identify provenance.`);
  });
  if (!h.tests || !Array.isArray(h.tests.executed) || !Array.isArray(h.tests.failed)) errors.push('tests.executed and tests.failed must be arrays.');
  else {
    for (const [kind, tests] of [['executed', h.tests.executed], ['failed', h.tests.failed]] as const) tests.forEach((test, index) => {
      if (!test.name?.trim()) errors.push(`tests.${kind}[${index}].name is required.`);
      if (kind === 'failed' && !(test as { error?: string }).error?.trim()) errors.push(`tests.failed[${index}].error is required.`);
      if (!test.evidence?.summary?.trim()) errors.push(`tests.${kind}[${index}].evidence.summary is required.`);
      if (!validSource(test.evidence?.source)) errors.push(`tests.${kind}[${index}].evidence.source must identify provenance.`);
      if (validSource(test.evidence?.source) && test.evidence.source.kind === 'recorded' && !test.evidence.source.reference?.trim()) errors.push(`tests.${kind}[${index}]: recorded evidence requires source.reference.`);
      if (test.evidence?.exitCode !== undefined && !Number.isInteger(test.evidence.exitCode)) errors.push(`tests.${kind}[${index}].evidence.exitCode must be an integer.`);
      if (test.evidence?.recordedAt !== undefined && !validDateTime(test.evidence.recordedAt)) errors.push(`tests.${kind}[${index}].evidence.recordedAt must be an RFC3339 date-time.`);
    });
  }
  return errors;
}
export function assertHandoff(value: unknown): asserts value is Handoff {
  const errors = validateHandoff(value);
  if (errors.length) throw new Error(`Invalid handoff:\n${errors.map(error => `- ${error}`).join('\n')}`);
}
export function parseHandoff(value: unknown): Handoff {
  const handoff = migrateHandoff(value);
  assertHandoff(handoff);
  return handoff;
}
