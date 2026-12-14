function validDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split(/t|\s/i);
  if (parts.length !== 2) return false;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(parts[0] ?? '');
  const time = /^(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)(z|([+-])(\d{2})(?::?(\d{2}))?)$/i.exec(parts[1] ?? '');
  if (!date || !time) return false;
  const year = Number(date[1]);
  const month = Number(date[2]);
  const day = Number(date[3]);
  const hour = Number(time[1]);
  const minute = Number(time[2]);
  const second = Number(time[3]);
  const offsetHour = Number(time[6] ?? 0);
  const offsetMinute = Number(time[7] ?? 0);
  const days = month === 2 && (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (month < 1 || month > 12 || day < 1 || day > days || offsetHour > 23 || offsetMinute > 59) return false;
  if (hour <= 23 && minute <= 59 && second < 60) return true;
  const utcMinute = minute - offsetMinute * (time[5] === '-' ? -1 : 1);
  const utcHour = hour - offsetHour * (time[5] === '-' ? -1 : 1) - (utcMinute < 0 ? 1 : 0);
  return (utcHour === 23 || utcHour === -1) && (utcMinute === 59 || utcMinute === -1) && second < 61;
}

export type DecisionStatus = 'proposed' | 'approved';
export interface Decision {
  version: '1.0';
  id: string;
  title: string;
  decision: string;
  status: DecisionStatus;
  context?: string;
  author?: string;
  createdAt: string;
  tags?: string[];
  alternatives?: string[];
  consequences?: string[];
  approvedBy?: string;
  approvedAt?: string;
  [key: string]: unknown;
}
export interface DecisionInput {
  id?: string;
  title: string;
  decision: string;
  context?: string;
  author?: string;
  tags?: string[];
  alternatives?: string[];
  consequences?: string[];
  [key: string]: unknown;
}
export const DECISION_DIRECTORY = '.craftkit/decisions';
export function createDecision(input: DecisionInput, now = new Date()): Decision {
  const id = input.id ?? input.title.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const decision: Decision = {
    version: '1.0', id, title: input.title, decision: input.decision, status: 'proposed', createdAt: now.toISOString(),
    ...(input.context === undefined ? {} : { context: input.context }), ...(input.author === undefined ? {} : { author: input.author }),
    ...(input.tags?.length ? { tags: [...new Set(input.tags)] } : {}), ...(input.alternatives?.length ? { alternatives: input.alternatives } : {}),
    ...(input.consequences?.length ? { consequences: input.consequences } : {}),
  };
  assertDecision(decision);
  return decision;
}
/** Only an explicit human identity can approve a decision; no content-based inference. */
export function approveDecision(decision: Decision, approvedBy: string, now = new Date()): Decision {
  assertDecision(decision);
  if (decision.status === 'approved') throw new Error(`Decision ${decision.id} is already approved by ${decision.approvedBy ?? 'an unspecified approver'}.`);
  if (!approvedBy.trim()) throw new Error('A non-empty human approver identity is required.');
  return { ...decision, status: 'approved', approvedBy: approvedBy.trim(), approvedAt: now.toISOString() };
}
export function validateDecision(value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['Decision must be an object.'];
  const d = value as Partial<Decision>;
  if (d.version !== '1.0') errors.push('version must be "1.0".');
  if (!d.id || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(d.id)) errors.push('id must contain only letters, numbers, dots, underscores, and hyphens.');
  if (!d.title?.trim()) errors.push('title is required.');
  if (!d.decision?.trim()) errors.push('decision is required.');
  if (d.status !== 'proposed' && d.status !== 'approved') errors.push('status must be proposed or approved.');
  if (!validDateTime(d.createdAt)) errors.push('createdAt must be an ISO date-time.');
  if (d.approvedAt !== undefined && !validDateTime(d.approvedAt)) errors.push('approvedAt must be an ISO date-time.');
  if (d.status === 'approved' && (!d.approvedBy?.trim() || !d.approvedAt)) errors.push('approved decisions require approvedBy and approvedAt.');
  for (const field of ['tags', 'alternatives', 'consequences'] as const) {
    const items = d[field];
    if (items === undefined) continue;
    if (!Array.isArray(items)) { errors.push(`${field} must be an array of strings.`); continue; }
    if (items.some(item => typeof item !== 'string' || (field === 'tags' && !item.trim()))) errors.push(`${field} must be an array of ${field === 'tags' ? 'non-empty ' : ''}strings.`);
    if (field === 'tags' && new Set(items).size !== items.length) errors.push('tags must contain unique values.');
  }
  return errors;
}
export function assertDecision(value: unknown): asserts value is Decision {
  const errors = validateDecision(value);
  if (errors.length) throw new Error(`Invalid decision:\n${errors.map(error => `- ${error}`).join('\n')}`);
}
