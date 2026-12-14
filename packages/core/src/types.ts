export const severities = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof severities)[number];
export interface SourceLocation { file: string; line?: number; endLine?: number }
export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  message: string;
  evidence?: string;
  suggestion?: string;
  location?: SourceLocation;
  confidence?: 'heuristic' | 'potential' | 'confirmed';
}
export interface RiskReport {
  version: '1.0';
  tool: string;
  summary: string;
  overallRisk: 'critical' | 'high' | 'medium' | 'low';
  findings: Finding[];
  limitations: string[];
}
export interface ToolResult<T = unknown> {
  version: '1.0';
  tool: string;
  status: 'success' | 'findings' | 'error';
  data?: T;
  findings?: Finding[];
  errors?: string[];
}
export interface LogEntry {
  timestamp?: string;
  tool?: string;
  command?: string;
  arguments?: unknown;
  file?: string;
  input?: string;
  output?: string;
  error?: string;
  success?: boolean;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
  [key: string]: unknown;
}
const rank: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
export function overallRisk(findings: Finding[]): RiskReport['overallRisk'] {
  const max = findings.reduce((n, f) => Math.max(n, rank[f.severity]), 0);
  return (['low', 'low', 'medium', 'high', 'critical'] as const)[max] ?? 'low';
}
export function finding(input: Finding): Finding { return input; }
export function report(tool: string, findings: Finding[], limitations: string[] = [], summary?: string): RiskReport {
  return { version: '1.0', tool, summary: summary ?? `${findings.length} heuristic finding${findings.length === 1 ? '' : 's'}; absence of findings is not proof of safety.`, overallRisk: overallRisk(findings), findings, limitations };
}
