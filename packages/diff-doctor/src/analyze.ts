import { parseUnifiedDiff, report, type DiffFile, type DiffLine, type Finding, type RiskReport } from '@craftkit/core';

/** Controls the size of the deterministic diff review. */
export interface DiffAnalysisOptions {
  /** Maximum number of findings. Remaining findings are disclosed as a limitation. */
  maxFindings?: number;
  /** Do not emit informational findings (for example, added TODO comments). */
  includeInfo?: boolean;
}

interface Candidate extends Finding {
  order: number;
}

const testFile = /(^|\/)(__tests__|test|tests|spec|specs)(\/|\.)|\.(test|spec)\.[^/]+$/i;
const sourceFile = /\.(?:[cm]?[jt]sx?|java|kt|kts|go|rs|py|rb|php|swift|cs|cpp|cc|cxx|c|h|hpp)$/i;
const lockFile = /(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock|uv\.lock)$/i;
const manifestFile = /(^|\/)(?:package\.json|composer\.json|Gemfile|Cargo\.toml|pyproject\.toml|go\.mod)$/i;

/** Return a stable identifier for a finding, including its file and source line. */
function id(rule: string, file: string, line: number | undefined): string {
  return `diff-doctor.${rule}:${file}:${line ?? 0}`;
}

function location(file: string, line?: number): NonNullable<Finding['location']> {
  return line === undefined ? { file } : { file, line };
}

function candidate(input: Omit<Candidate, 'confidence' | 'order'> & { order: number }): Candidate {
  return { confidence: 'heuristic', ...input };
}

/**
 * Analyze a unified diff with local, deterministic heuristics.
 *
 * This is deliberately not presented as a semantic code review: findings describe
 * observable changes and risks which still require human or compiler verification.
 */
export function analyzeDiff(text: string, options: DiffAnalysisOptions = {}): RiskReport {
  const maxFindings = options.maxFindings ?? 200;
  if (!Number.isInteger(maxFindings) || maxFindings < 0) {
    throw new RangeError('maxFindings must be a non-negative integer');
  }
  const includeInfo = options.includeInfo ?? true;
  const files = parseUnifiedDiff(text);
  normalizeAddedFileLines(text, files);
  const candidates: Candidate[] = [];
  const limitations: string[] = [
    'Static diff heuristics only; no semantic correctness, test coverage, security, or runtime safety is proven.',
  ];
  let order = 0;

  for (const file of files) {
    if (file.binary) {
      limitations.push(`${file.path}: binary content was not inspected.`);
      continue;
    }
    inspectAdditions(file, candidates, () => order++);
    inspectApiChanges(file, candidates, () => order++);
    if (file.kind === 'deleted' && testFile.test(file.path)) {
      candidates.push(candidate({
        id: id('test-deleted', file.path, undefined),
        title: 'Test file deleted',
        severity: 'medium',
        message: 'A test file was deleted. Confirm that equivalent coverage exists elsewhere.',
        location: location(file.path),
        suggestion: 'Retain or replace the deleted behavioral checks and run the relevant test suite.',
        order: order++,
      }));
    } else if (file.deletions.length > 0 && testFile.test(file.path) && file.additions.length === 0) {
      candidates.push(candidate({
        id: id('tests-removed', file.path, file.deletions[0]?.line),
        title: 'Only test deletions in this file',
        severity: 'medium',
        message: 'This diff removes test lines without adding any test lines.',
        evidence: `${file.deletions.length} deleted line${file.deletions.length === 1 ? '' : 's'}`,
        location: location(file.path, file.deletions[0]?.line),
        suggestion: 'Verify that the removed checks are obsolete rather than weakened coverage.',
        order: order++,
      }));
    }
  }

  inspectDependencyFiles(files, candidates, () => order++);
  if (files.some(file => sourceFile.test(file.path) && file.kind !== 'deleted') &&
      !files.some(file => testFile.test(file.path) && file.additions.length > 0)) {
    limitations.push('No added test lines were found in this diff; this does not establish that tests are missing or inadequate.');
  }
  if (files.length === 0) limitations.push('No parseable unified diff files were supplied.');

  const unique = new Map<string, Candidate>();
  for (const item of candidates) if (!unique.has(item.id)) unique.set(item.id, item);
  let selected = [...unique.values()].sort((a, b) => a.order - b.order);
  if (!includeInfo) selected = selected.filter(item => item.severity !== 'info');
  if (selected.length > maxFindings) {
    limitations.push(`${selected.length - maxFindings} additional finding${selected.length - maxFindings === 1 ? ' was' : 's were'} omitted by maxFindings.`);
    selected = selected.slice(0, maxFindings);
  }
  const findings: Finding[] = selected.map(item => ({
    id: item.id,
    title: item.title,
    severity: item.severity,
    message: item.message,
    confidence: item.confidence ?? 'heuristic',
    ...(item.evidence !== undefined ? { evidence: item.evidence } : {}),
    ...(item.suggestion !== undefined ? { suggestion: item.suggestion } : {}),
    ...(item.location !== undefined ? { location: item.location } : {}),
  }));
  return report('diff-doctor', findings, limitations,
    `${files.length} diff file${files.length === 1 ? '' : 's'} inspected; ${findings.length} heuristic finding${findings.length === 1 ? '' : 's'}. Absence of findings is not proof of safety.`);
}

/** Work around the shared parser's zero-start counters for newly added files. */
function normalizeAddedFileLines(text: string, files: DiffFile[]): void {
  const sections = text.split(/^diff --git /m).slice(1);
  for (let fileIndex = 0; fileIndex < Math.min(sections.length, files.length); fileIndex++) {
    const file = files[fileIndex];
    const section = sections[fileIndex];
    if (!file || !section || file.additions.length === 0) continue;
    let newLine = 0;
    let additionIndex = 0;
    let inHunk = false;
    for (const line of section.split('\n')) {
      if (line.startsWith('@@ ')) {
        const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (match) {
          newLine = Number(match[1]);
          inHunk = true;
        }
      } else if (inHunk && line.startsWith('+') && !line.startsWith('+++')) {
        const addition = file.additions[additionIndex++];
        if (addition) addition.line = newLine++;
      } else if (inHunk && (line.startsWith(' ') || line.startsWith('-'))) {
        if (line.startsWith(' ')) newLine++;
      }
    }
  }
}

function inspectAdditions(file: DiffFile, out: Candidate[], nextOrder: () => number): void {
  const additions = file.additions;
  for (let index = 0; index < additions.length; index++) {
    const line = additions[index];
    if (!line) continue;
    const code = line.content;
    const trimmed = code.trim();
    if (!trimmed) continue;
    const at = () => location(file.path, line.line);
    const add = (rule: string, title: string, severity: Finding['severity'], message: string, suggestion: string, evidence = trimmed): void => {
      out.push(candidate({ id: id(rule, file.path, line.line), title, severity, message, evidence, suggestion, location: at(), order: nextOrder() }));
    };

    if (/\bdebugger\s*;?/.test(stripStringsAndComments(code))) {
      add('debugger', 'Debugger statement added', 'medium', 'A debugger statement can interrupt execution in development or production.', 'Remove the debugger statement unless it is intentionally part of the change.');
    }
    if (/\bconsole\.(?:log|debug|dir|trace)\s*\(/.test(stripStringsAndComments(code))) {
      add('console', 'Debug console output added', 'low', 'New console output may be accidental and may expose data or create noisy logs.', 'Confirm this output is intentional; otherwise remove it or use the project logger.');
    }
    if (/(?:\/\/|\/\*|#)\s*(?:TODO|FIXME|HACK|XXX)\b/i.test(code)) {
      add('todo', 'Unresolved work marker added', 'info', 'An added work marker indicates explicitly unfinished or questionable code.', 'Resolve the marker or link it to a tracked follow-up with clear ownership.');
    }
    if (/@ts-(?:ignore|nocheck)\b/.test(code)) {
      add('typescript-suppression', 'TypeScript checking suppressed', 'medium', 'The added directive suppresses compiler diagnostics.', 'Narrow the suppression or address the underlying type error.');
    } else if (/@ts-expect-error\b/.test(code)) {
      add('typescript-expect-error', 'TypeScript error expected', 'low', 'The added directive intentionally accepts a type error; ensure it is a documented negative type test.', 'Use @ts-expect-error only for intentional type-level negative tests.');
    }
    if (/\beslint-disable(?:-next-line|-line)?\b/.test(code)) {
      add('lint-suppression', 'Lint checking suppressed', 'low', 'An added lint suppression can hide a relevant correctness or maintainability issue.', 'Keep the suppression narrowly scoped and document why it is necessary.');
    }
    const codeOnly = stripStringsAndComments(code);
    if (/\bas\s+any\b|:\s*any\b/.test(codeOnly)) {
      add('explicit-any', 'Explicit any added', 'low', 'An explicit any opts this value out of useful TypeScript checking.', 'Prefer a precise type, unknown with narrowing, or a well-defined generic.');
    }

    // Recognize common one-line empty catches, and a catch whose next added line closes it.
    const next = additions[index + 1];
    const emptyCatch = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(codeOnly) ||
      (/\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/.test(codeOnly) && next?.content.trim() === '}');
    if (emptyCatch) {
      add('empty-catch', 'Empty catch block added', 'high', 'An empty catch silently discards an error, which can hide failures and leave inconsistent state.', 'Handle the error, add appropriate context and rethrow, or document and log deliberate recovery.');
    }
    if (/\b(?:Promise\.resolve|return)\s*\(?\s*(?:null|undefined|false|0|\[\]|\{\})\s*\)?\s*;?\s*$/.test(codeOnly) && additions.slice(Math.max(0, index - 3), index).some(item => /\bcatch\b/.test(item.content))) {
      add('catch-fallback', 'Catch path returns a fallback', 'medium', 'A nearby catch path returns a fallback value; callers may be unable to distinguish failure from a valid result.', 'Verify that silently converting failure to this value matches the API contract.');
    }
    if (/\b(?:eval\s*\(|new\s+Function\s*\()/.test(codeOnly)) {
      add('dynamic-code', 'Dynamic code execution added', 'high', 'The addition evaluates strings as code, increasing injection and maintainability risk.', 'Avoid dynamic evaluation or strictly constrain and validate its input.');
    }
  }
}

interface ExportDeclaration {
  name: string;
  kind: string;
  signature: string;
  line: number;
}

function exportedDeclarations(lines: DiffLine[]): ExportDeclaration[] {
  const declarations: ExportDeclaration[] = [];
  for (const line of lines) {
    const text = stripStringsAndComments(line.content).trim();
    // Declarations only. `export { x }` is handled separately below.
    const match = /^export\s+(?:declare\s+)?(default\s+)?(?:async\s+)?(function|class|interface|type|const|let|var|enum)\s+([A-Za-z_$][\w$]*)(.*)$/.exec(text);
    if (match) {
      const kind = match[2] ?? 'declaration';
      const name = match[3] ?? 'unknown';
      const tail = match[4] ?? '';
      const signature = kind === 'function'
      ? normalize(functionParameters(tail))
      : normalize(tail.replace(/[={].*$/, ''));
      declarations.push({ name: match[1] ? 'default' : name, kind, signature, line: line.line });
    }
  }
  return declarations;
}

function exportedNames(lines: DiffLine[]): Map<string, number> {
  const names = new Map<string, number>();
  for (const declaration of exportedDeclarations(lines)) names.set(declaration.name, declaration.line);
  for (const line of lines) {
    const text = stripStringsAndComments(line.content).trim();
    const list = /^export\s*\{([^}]+)\}(?:\s*from\s*['"][^'"]+['"])?\s*;?$/.exec(text);
    if (list?.[1]) {
      for (const entry of list[1].split(',')) {
        const parts = entry.trim().split(/\s+as\s+/);
        const name = parts[1]?.trim() || parts[0]?.trim();
        if (name) names.set(name, line.line);
      }
    }
    if (/^export\s*\*\s*from\s+/.test(text)) names.set('*', line.line);
  }
  return names;
}

function inspectApiChanges(file: DiffFile, out: Candidate[], nextOrder: () => number): void {
  if (!/\.(?:d\.ts|[cm]?[jt]sx?)$/i.test(file.path)) return;
  const before = exportedDeclarations(file.deletions);
  const after = exportedDeclarations(file.additions);
  const afterByName = new Map(after.map(item => [item.name, item]));
  const oldNames = exportedNames(file.deletions);
  const newNames = exportedNames(file.additions);
  for (const [name, line] of oldNames) {
    if (!newNames.has(name)) {
      out.push(candidate({
        id: id('export-removed', file.path, line), title: 'Exported API removed or renamed', severity: 'high',
        message: `The diff deletes export \`${name}\` without a same-named replacement on an added line. Existing consumers may fail to compile or run.`,
        location: location(file.path, line), suggestion: 'Preserve a compatible export, provide a deprecation/migration path, or treat this as a breaking release.',
        order: nextOrder(),
      }));
    }
  }
  for (const oldDeclaration of before) {
    const replacement = afterByName.get(oldDeclaration.name);
    if (!replacement || oldDeclaration.kind !== replacement.kind) continue;
    if (oldDeclaration.kind === 'function' && oldDeclaration.signature !== replacement.signature) {
      out.push(candidate({
        id: id('function-signature', file.path, replacement.line), title: 'Exported function signature changed', severity: 'high',
        message: `The added declaration for \`${oldDeclaration.name}\` has different parameter text from the deleted declaration.`,
        evidence: `Before: ${oldDeclaration.signature || '(unspecified)'}\nAfter: ${replacement.signature || '(unspecified)'}`,
        location: location(file.path, replacement.line), suggestion: 'Check positional, optional, generic, and rest-parameter compatibility with every caller.',
        order: nextOrder(),
      }));
    }
  }
}

function inspectDependencyFiles(files: DiffFile[], out: Candidate[], nextOrder: () => number): void {
  const manifests = files.filter(file => manifestFile.test(file.path) && file.kind !== 'deleted' && dependencyChange(file));
  if (manifests.length === 0) return;
  const locks = new Set(files.filter(file => lockFile.test(file.path) && file.kind !== 'deleted').map(file => file.path));
  for (const file of manifests) {
    const directory = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/') + 1) : '';
    const relatedLock = [...locks].some(lock => lock.startsWith(directory));
    if (!relatedLock) {
      const first = file.additions.find(line => /["']?(?:dependencies|devDependencies|peerDependencies|optionalDependencies|require|dependencies)['"]?\s*[:=]/i.test(line.content)) ?? file.additions[0];
      out.push(candidate({
        id: id('lockfile', file.path, first?.line), title: 'Dependency changed without a lockfile update', severity: 'medium',
        message: 'A dependency manifest changes while no related lockfile addition or modification appears in this diff. Installs may not be reproducible.',
        location: location(file.path, first?.line), suggestion: 'Regenerate and review the appropriate lockfile with the package manager used by this project.',
        order: nextOrder(),
      }));
    }
  }
}

function dependencyChange(file: DiffFile): boolean {
  if (file.path.endsWith('package.json')) {
    return [...file.additions, ...file.deletions].some(line => /["'](?:dependencies|devDependencies|peerDependencies|optionalDependencies)["']\s*:/.test(line.content));
  }
  return true;
}

/** Remove literal/comment contents for simple lexical checks without claiming to parse source. */
function stripStringsAndComments(line: string): string {
  let result = '';
  let quote = '';
  for (let index = 0; index < line.length; index++) {
    const char = line[index] ?? '';
    const next = line[index + 1] ?? '';
    if (quote) {
      if (char === '\\') { index++; result += '  '; continue; }
      if (char === quote) quote = '';
      result += ' ';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; result += ' '; continue; }
    if (char === '/' && next === '/') break;
    result += char;
  }
  return result;
}

function functionParameters(declarationTail: string): string {
  const open = declarationTail.indexOf('(');
  if (open < 0) return declarationTail;
  let depth = 0;
  for (let index = open; index < declarationTail.length; index++) {
    const char = declarationTail[index];
    if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return declarationTail.slice(open, index + 1);
  }
  return declarationTail.slice(open);
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export type { RiskReport };
