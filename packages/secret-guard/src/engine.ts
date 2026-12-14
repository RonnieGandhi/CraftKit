import { createHash } from 'node:crypto';
import type { Finding, Severity } from '@craftkit/core';

export type SecretScanSource = 'diff' | 'tracked' | 'working-tree';

export interface SecretFinding extends Finding {
  location: { file: string; line: number };
  /** Provider or detector identifier, not credential material. */
  detector: string;
  /** A truncated SHA-256 fingerprint for suppression/deduplication, not the credential. */
  fingerprint: string;
}

export interface SecretSuppression {
  /** Stable finding ID or fingerprint. */
  id?: string;
  /** Provider/detector ID. */
  detector?: string;
  /** Relative file path. */
  file?: string;
  /** Optional 1-based line number; omit to suppress the rule in the whole file. */
  line?: number;
}

export interface SecretScanOptions {
  /** Glob exclusions, matched against repository-relative paths. */
  exclusions?: readonly string[];
  /** Stable finding IDs or fingerprints, or structured suppression rules. */
  suppressions?: readonly (string | SecretSuppression)[];
  /** Minimum Shannon entropy for generic assignments. Defaults to 3.5. */
  entropyThreshold?: number;
  /** Maximum file size in bytes. Defaults to 2 MiB. */
  maxFileBytes?: number;
}

export interface SecretAnalysis {
  version: '1.0';
  tool: 'secret-guard';
  status: 'success' | 'findings';
  source: SecretScanSource | 'text';
  data: {
    filesScanned: number;
    linesScanned: number;
    suppressed: number;
    filesSkipped: number;
    findings: SecretFinding[];
  };
  findings: SecretFinding[];
  limitations: string[];
}

interface ProviderRule {
  id: string;
  title: string;
  severity: Severity;
  regex: RegExp;
  secretGroup?: number;
}

// All rules are offline: no provider SDKs, network calls, or credential validation.
const providers: readonly ProviderRule[] = [
  { id: 'github-token', title: 'GitHub access token', severity: 'critical', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g },
  { id: 'gitlab-token', title: 'GitLab access token', severity: 'critical', regex: /\bglpat-[A-Za-z0-9_-]{20,100}\b/g },
  { id: 'slack-token', title: 'Slack access token', severity: 'critical', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,250}\b/g },
  { id: 'stripe-live-key', title: 'Stripe live secret key', severity: 'critical', regex: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,100}\b/g },
  { id: 'openai-key', title: 'OpenAI API key', severity: 'critical', regex: /\bsk-(?!live_)(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,200}\b/g },
  { id: 'anthropic-key', title: 'Anthropic API key', severity: 'critical', regex: /\bsk-ant-[A-Za-z0-9_-]{20,200}\b/g },
  { id: 'google-api-key', title: 'Google API key', severity: 'critical', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'aws-access-key', title: 'AWS access key ID', severity: 'high', regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/g },
  { id: 'twilio-key', title: 'Twilio API key', severity: 'high', regex: /\bSK[0-9a-f]{32}\b/g },
  { id: 'sendgrid-key', title: 'SendGrid API key', severity: 'critical', regex: /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{16,64}\b/g },
  { id: 'mailgun-key', title: 'Mailgun API key', severity: 'high', regex: /\bkey-[0-9a-f]{32}\b/g },
  { id: 'npm-token', title: 'npm access token', severity: 'critical', regex: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'pypi-token', title: 'PyPI upload token', severity: 'critical', regex: /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{20,500}\b/g },
  { id: 'shopify-token', title: 'Shopify access token', severity: 'critical', regex: /\bshp(?:at|ca|pa|ss)_[0-9a-f]{32}\b/g },
  { id: 'age-private-key', title: 'age private key', severity: 'critical', regex: /\bAGE-SECRET-KEY-1[0-9A-Z]{58}\b/g },
  { id: 'generic-bearer', title: 'Bearer credential', severity: 'high', regex: /\bBearer\s+([A-Za-z0-9._~+/=-]{16,})\b/g, secretGroup: 1 },
];

const privateKey = /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g;
const secretVariable = /(?:^|[_.-])(?:api[_-]?key|access[_-]?key|auth[_-]?token|token|secret|password|passwd|credential|private[_-]?key)(?:$|[_.-])|(?:api|access|auth|private)(?:Key|Token|Secret|Credential)$|(?:Secret|Password|Passwd|Credential)$/i;
const assignment = /(?:^|[\s,{;])(["']?)([A-Za-z][A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?key|auth[_-]?token|token|secret|password|passwd|credential|private[_-]?key)[A-Za-z0-9_.-]*)\1\s*[:=]\s*(["'`])([^"'`\r\n]{8,})\3/gi;
const unquotedAssignment = /(?:^|[\s,{;])([A-Za-z][A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?key|auth[_-]?token|token|secret|password|passwd|credential|private[_-]?key)[A-Za-z0-9_.-]*)\s*[:=]\s*([^\s,;#&]{12,})/gi;
const placeholder = /^(?:\$\{.*\}|\{\{.*\}\}|<.*>|%.*%|x+|\*+|your[_ -].*|change[_ -]?me|replace[_ -]?me|example|sample|dummy|test(?:ing)?|redacted|none|null|undefined|true|false)$/i;
const inlineSuppression = /craftkit-ignore(?:-secret|-secrets)?(?::([^\s*]+))?|secret-guard-ignore(?::([^\s*]+))?|secret-guard:\s*disable-line(?::([^\s*]+))?/i;
const nextLineSuppression = /craftkit-ignore-next-line|secret-guard:\s*disable-next-line/i;

export interface TextScanOptions extends SecretScanOptions {
  /** Defaults to `<text>`. */
  file?: string;
}

interface DocumentOptions extends TextScanOptions {
  lineNumbers?: readonly number[];
}

interface InlineRule {
  line: number;
  value: string;
}

/** Scan one text document. Returned evidence and messages never contain full credentials. */
export function scanText(text: string, options: TextScanOptions = {}): SecretAnalysis {
  return scanDocument(text, options);
}

/** Scan a patch fragment whose lines have source line numbers. */
export function scanTextWithLineNumbers(text: string, lineNumbers: readonly number[], options: TextScanOptions = {}): SecretAnalysis {
  return scanDocument(text, { ...options, lineNumbers });
}

/** Alias for callers that want to emphasize document-oriented scanning. */
export const scanSecrets = scanText;

function scanDocument(text: string, options: DocumentOptions): SecretAnalysis {
  const file = options.file ?? '<text>';
  const lines = text.split(/\r?\n/);
  const lineNumbers = options.lineNumbers;
  if (lineNumbers && lineNumbers.length !== lines.length) throw new Error('lineNumbers must have one entry per text line.');
  if ((options.exclusions ?? []).some(pattern => globMatch(pattern, file))) {
    return emptyAnalysis('text', 0, 0, 0, 1);
  }
  const raw: SecretFinding[] = [];
  const inlineRules: InlineRule[] = [];
  const nextLines = new Set<number>();
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line === undefined) continue;
    const lineNumber = lineNumbers?.[index] ?? index + 1;
    const marker = inlineSuppression.exec(line);
    if (marker) inlineRules.push({ line: lineNumber, value: marker[1] ?? marker[2] ?? marker[3] ?? '' });
    if (nextLineSuppression.test(line)) {
      const next = lines[index + 1];
      if (next !== undefined) nextLines.add(lineNumbers?.[index + 1] ?? index + 2);
    }
    scanProviders(line, lineNumber, file, raw);
    scanAssignments(line, lineNumber, file, raw, options.entropyThreshold ?? 3.5);
  }
  scanPrivateKeys(text, lineNumbers, file, raw);
  let suppressed = 0;
  const filtered = raw.filter(item => {
    const inline = inlineRules.some(rule => rule.line === item.location.line && matchesSuppression(item, rule.value, file))
      || nextLines.has(item.location.line);
    if (inline || isSuppressed(item, options.suppressions ?? [])) { suppressed++; return false; }
    return true;
  });
  const deduped = deduplicate(filtered);
  return {
    version: '1.0', tool: 'secret-guard', status: deduped.length ? 'findings' : 'success', source: 'text',
    data: { filesScanned: 1, linesScanned: lines.length, suppressed, filesSkipped: 0, findings: deduped },
    findings: deduped,
    limitations: ['Pattern and entropy analysis is heuristic; absence of findings is not proof that no secrets are present.'],
  };
}

function scanPrivateKeys(text: string, lineNumbers: readonly number[] | undefined, file: string, output: SecretFinding[]): void {
  privateKey.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = privateKey.exec(text)) !== null) {
    const lineIndex = text.slice(0, match.index).split('\n').length - 1;
    const line = lineNumbers?.[lineIndex] ?? lineIndex + 1;
    const kind = match[1] ?? 'PRIVATE KEY';
    output.push(makeFinding('private-key', `${kind} material`, 'critical', file, line, match[0], `${kind} block`));
    if (match[0].length === 0) privateKey.lastIndex++;
  }
}

function scanProviders(line: string, lineNumber: number, file: string, output: SecretFinding[]): void {
  for (const rule of providers) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(line)) !== null) {
      const value = match[rule.secretGroup ?? 0];
      if (value && !placeholder.test(value)) output.push(makeFinding(rule.id, rule.title, rule.severity, file, lineNumber, value));
      if (match[0].length === 0) rule.regex.lastIndex++;
    }
  }
}

function scanAssignments(line: string, lineNumber: number, file: string, output: SecretFinding[], threshold: number): void {
  for (const regex of [assignment, unquotedAssignment]) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      const name = match[regex === assignment ? 2 : 1] ?? '';
      const value = match[regex === assignment ? 4 : 2]?.trim() ?? '';
      if (secretVariable.test(name) && isGenericCandidate(value, threshold) && !output.some(item => item.location.file === file && item.location.line === lineNumber)) {
        output.push(makeFinding('generic-entropy', 'High-entropy credential assignment', 'high', file, lineNumber, value, name));
      }
      if (match[0].length === 0) regex.lastIndex++;
    }
  }
}

function isGenericCandidate(value: string, threshold: number): boolean {
  if (placeholder.test(value) || /^(?:true|false|null|undefined|\d+)$/i.test(value)) return false;
  if (value.length < 12 || value.length > 4096 || value.startsWith('/') || /^\$\{/.test(value) || /^\{\{/.test(value) || /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\(\))?$/.test(value)) return false;
  if (!/[0-9]/.test(value) && !/[A-Z]/.test(value)) return false;
  if (/\s{2,}/.test(value) || /^[a-z]+(?:[-_][a-z]+)+$/.test(value)) return false;
  return shannonEntropy(value) >= threshold;
}

export function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) { const probability = count / value.length; entropy -= probability * Math.log2(probability); }
  return entropy;
}

function makeFinding(id: string, title: string, severity: Severity, file: string, line: number, secret: string, label = id): SecretFinding {
  const fingerprint = createHash('sha256').update(secret).digest('hex').slice(0, 16);
  const safeLabel = label.replace(/[\r\n]/g, ' ').slice(0, 100);
  return {
    id, title, severity,
    message: 'Potential credential detected; value withheld. Rotate it if it is real.',
    evidence: `${safeLabel}: [REDACTED]`,
    suggestion: 'Remove the credential from source, rotate it, and use a secret manager or environment variable.',
    confidence: 'confirmed', location: { file, line }, detector: id, fingerprint,
  };
}

function deduplicate(items: SecretFinding[]): SecretFinding[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = `${item.location.file}:${item.location.line}:${item.detector}:${item.fingerprint}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function isSuppressed(item: SecretFinding, rules: readonly (string | SecretSuppression)[]): boolean {
  return rules.some(rule => {
    if (typeof rule === 'string') return rule === item.id || rule === item.fingerprint || rule === `${item.detector}:${item.location.file}`;
    if (rule.id && rule.id !== item.id && rule.id !== item.fingerprint) return false;
    if (rule.detector && rule.detector !== item.detector) return false;
    if (rule.file && rule.file !== item.location.file) return false;
    return rule.line === undefined || rule.line === item.location.line;
  });
}

function matchesSuppression(item: SecretFinding, value: string, file: string): boolean {
  if (!value) return true;
  return value.split(',').some(part => {
    const trimmed = part.trim();
    return trimmed === item.id || trimmed === item.detector || trimmed === item.fingerprint || trimmed === file;
  });
}

export function globMatch(pattern: string, file: string): boolean {
  // Small, dependency-free glob matcher; ** spans directories and * does not.
  const source = pattern.replace(/\\/g, '/');
  let expression = '^';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '*') {
      if (source[i + 1] === '*') {
        if (source[i + 2] === '/') { expression += '(?:.*/)?'; i += 2; }
        else { expression += '.*'; i++; }
      } else expression += '[^/]*';
    } else if (char === '?') expression += '[^/]';
    else expression += /[\\^$+.()|[\]{}]/.test(char ?? '') ? `\\${char}` : char;
  }
  return new RegExp(`${expression}$`).test(file.replace(/\\/g, '/'));
}

function emptyAnalysis(source: SecretAnalysis['source'], filesScanned: number, linesScanned: number, suppressed: number, filesSkipped: number): SecretAnalysis {
  return { version: '1.0', tool: 'secret-guard', status: 'success', source, data: { filesScanned, linesScanned, suppressed, filesSkipped, findings: [] }, findings: [], limitations: ['Pattern and entropy analysis is heuristic; absence of findings is not proof that no secrets are present.'] };
}
