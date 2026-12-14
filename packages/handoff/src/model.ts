/** Provenance for a statement or observation. `recorded` is reserved for captured evidence. */
export interface ClaimSource {
  kind: 'agent-reported' | 'recorded';
  by?: string;
  /** Recording identifier, file, or other concrete provenance reference. */
  reference?: string;
  [key: string]: unknown;
}
export interface Claim { text: string; source: ClaimSource; [key: string]: unknown }
export interface HandoffFile { path: string; description?: string; source: ClaimSource; [key: string]: unknown }
export interface TestEvidence {
  source: ClaimSource;
  summary: string;
  command?: string;
  exitCode?: number;
  output?: string;
  recordedAt?: string;
  [key: string]: unknown;
}
export interface ExecutedTest { name: string; evidence: TestEvidence; [key: string]: unknown }
export interface FailedTest extends ExecutedTest { error: string }
export type HandoffStatus = 'in_progress' | 'blocked' | 'completed';
export interface Handoff {
  version: '1.0';
  task: string;
  status: HandoffStatus;
  objective: string;
  createdAt?: string;
  updatedAt?: string;
  completed: Claim[];
  remaining: Claim[];
  files: HandoffFile[];
  decisions: Claim[];
  rejectedAlternatives: Claim[];
  constraints: Claim[];
  tests: { executed: ExecutedTest[]; failed: FailedTest[]; [key: string]: unknown };
  discoveries: Claim[];
  risks: Claim[];
  nextSteps: Claim[];
  [key: string]: unknown;
}
export interface HandoffInput {
  task: string;
  status?: HandoffStatus;
  objective: string;
  completed?: Claim[];
  remaining?: Claim[];
  files?: HandoffFile[];
  decisions?: Claim[];
  rejectedAlternatives?: Claim[];
  constraints?: Claim[];
  tests?: Handoff['tests'];
  discoveries?: Claim[];
  risks?: Claim[];
  nextSteps?: Claim[];
  [key: string]: unknown;
}
export function claim(text: string, by = 'agent', reference?: string): Claim {
  return { text, source: { kind: 'agent-reported', by, ...(reference === undefined ? {} : { reference }) } };
}
export function agentEvidence(summary: string, by = 'agent', command?: string): TestEvidence {
  return { source: { kind: 'agent-reported', by }, summary, ...(command === undefined ? {} : { command }) };
}
/** Construct evidence only from an actually captured result. */
export function recordedEvidence(input: {
  reference: string; summary: string; command?: string; exitCode?: number; output?: string; recordedAt?: string; by?: string;
}): TestEvidence {
  return {
    ...input,
    source: { kind: 'recorded', reference: input.reference, ...(input.by === undefined ? {} : { by: input.by }) },
  };
}
export function createHandoff(input: HandoffInput): Handoff {
  return {
    ...input,
    version: '1.0',
    task: input.task,
    status: input.status ?? 'in_progress',
    objective: input.objective,
    completed: input.completed ?? [],
    remaining: input.remaining ?? [],
    files: input.files ?? [],
    decisions: input.decisions ?? [],
    rejectedAlternatives: input.rejectedAlternatives ?? [],
    constraints: input.constraints ?? [],
    tests: input.tests ?? { executed: [], failed: [] },
    discoveries: input.discoveries ?? [],
    risks: input.risks ?? [],
    nextSteps: input.nextSteps ?? [],
  };
}
const claimFields = ['completed', 'remaining', 'decisions', 'rejectedAlternatives', 'constraints', 'discoveries', 'risks', 'nextSteps'] as const;
function stringValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && 'text' in value && typeof value.text === 'string') return value.text;
  return undefined;
}
function migrateClaims(value: unknown): Claim[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (typeof item === 'object' && item !== null && 'source' in item) return item as Claim;
    return { text: stringValue(item) ?? JSON.stringify(item), source: { kind: 'agent-reported', by: 'legacy-handoff', reference: 'migrated legacy value' } };
  });
}
/** Migrate permissive pre-v1 documents; missing test details remain unknown, never fabricated. */
export function migrateHandoff(value: unknown): Handoff {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Handoff must be a JSON object.');
  const old = value as Record<string, unknown>;
  if (old.version !== undefined && old.version !== '1.0' && old.version !== 1) throw new Error(`Unsupported handoff version: ${JSON.stringify(old.version)}`);
  if (typeof old.task !== 'string' || typeof old.objective !== 'string') throw new Error('Handoff requires string task and objective fields.');
  const statusAliases: Record<string, HandoffStatus> = { 'in-progress': 'in_progress', in_progress: 'in_progress', blocked: 'blocked', complete: 'completed', completed: 'completed', done: 'completed' };
  const rawStatus = old.status ?? 'in_progress';
  const status = typeof rawStatus === 'string' ? statusAliases[rawStatus] : undefined;
  if (!status) throw new Error(`Invalid handoff status: ${JSON.stringify(rawStatus)}`);
  const oldTests = typeof old.tests === 'object' && old.tests !== null ? old.tests as Record<string, unknown> : {};
  const executed = (Array.isArray(oldTests.executed) ? oldTests.executed : []).map((item): ExecutedTest => {
    if (typeof item === 'object' && item !== null && 'evidence' in item) return item as ExecutedTest;
    return { name: stringValue(item) ?? 'Unnamed legacy test', evidence: agentEvidence('Legacy handoff reported execution; original result details were not preserved.', 'legacy-handoff') };
  });
  const failed = (Array.isArray(oldTests.failed) ? oldTests.failed : []).map((item): FailedTest => {
    if (typeof item === 'object' && item !== null && 'evidence' in item && 'error' in item) return item as FailedTest;
    const name = typeof item === 'object' && item !== null && 'name' in item && typeof item.name === 'string' ? item.name : stringValue(item) ?? 'Unnamed legacy test';
    const error = typeof item === 'object' && item !== null && 'error' in item && typeof item.error === 'string' ? item.error : 'Legacy failure details unavailable.';
    return { name, error, evidence: agentEvidence('Legacy handoff reported failure; original result details were not preserved.', 'legacy-handoff') };
  });
  const files = (Array.isArray(old.files) ? old.files : []).map((item): HandoffFile => {
    if (typeof item === 'object' && item !== null && 'source' in item && 'path' in item) return item as HandoffFile;
    const file = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {};
    return { ...file, path: typeof file.path === 'string' ? file.path : String(item), source: { kind: 'agent-reported', by: 'legacy-handoff', reference: 'migrated legacy value' } };
  });
  const result: Record<string, unknown> = { ...old, version: '1.0', task: old.task, objective: old.objective, status, files, tests: { ...oldTests, executed, failed } };
  for (const field of claimFields) result[field] = migrateClaims(old[field]);
  return result as unknown as Handoff;
}
