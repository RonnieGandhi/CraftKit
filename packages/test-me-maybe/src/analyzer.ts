import path from 'node:path';
import ts from 'typescript';
import {
  listFiles,
  overallRisk,
  parseUnifiedDiff,
  readText,
  type DiffFile,
  type Finding,
  type RiskReport,
} from '@craftkit/core';

export const testCategories = [
  'boundary', 'null', 'failure', 'retry', 'idempotency',
  'concurrency', 'auth', 'partial', 'state',
] as const;
export type TestCategory = (typeof testCategories)[number];

export interface TestSuggestion {
  id: string;
  file: string;
  line: number;
  endLine: number;
  symbol: string;
  category: TestCategory;
  title: string;
  rationale: string;
  evidence: string;
  skeleton: string;
}

export interface ExistingCoverage {
  file: string;
  symbol: string;
  category: TestCategory;
  testFiles: string[];
}

export interface SkippedFile { file: string; reason: string }
export interface AnalyzeTestsOptions {
  root?: string;
  /** Include test skeletons in human-readable finding suggestions. */
  skeleton?: boolean;
  /** Maximum number of suggested cases, to keep large diffs reviewable. */
  limit?: number;
}
export interface TestAnalysis extends RiskReport {
  analyzedFiles: string[];
  suggestions: TestSuggestion[];
  existingCoverage: ExistingCoverage[];
  skippedFiles: SkippedFile[];
}
export interface TestFinding extends Finding {
  category: TestCategory;
  symbol: string;
  testFiles?: string[];
}

interface Candidate {
  node: ts.Node;
  name: string;
  line: number;
  endLine: number;
  categories: Map<TestCategory, string>;
}
interface TestIndex {
  source: string;
  file: string;
  tests: { name: string; body: string }[];
}
interface Context {
  root: string;
  tests: TestIndex[];
  testFilesRead: number;
  testFilesTruncated: boolean;
}

const SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)|(?:\.|_)(?:test|spec)\.[^.]+$/i;
const MAX_SKELETON_LINE = 180;

/** Analyze a unified diff, or changed paths relative to a repository root. */
export async function analyzeTests(diff: string, options?: AnalyzeTestsOptions): Promise<TestAnalysis>;
export async function analyzeTests(changedFiles: readonly string[], root?: string, options?: AnalyzeTestsOptions): Promise<TestAnalysis>;
export async function analyzeTests(changedFiles: readonly string[], options?: AnalyzeTestsOptions): Promise<TestAnalysis>;
export async function analyzeTests(changes: readonly DiffFile[], options?: AnalyzeTestsOptions): Promise<TestAnalysis>;
export async function analyzeTests(
  input: string | readonly string[] | readonly DiffFile[],
  rootOrOptions: string | AnalyzeTestsOptions = {},
  extraOptions: AnalyzeTestsOptions = {},
): Promise<TestAnalysis> {
  const options: AnalyzeTestsOptions = typeof rootOrOptions === 'string'
    ? { ...extraOptions, root: rootOrOptions }
    : rootOrOptions;
  const root = path.resolve(options.root ?? process.cwd());
  const diffFiles = normalizeInput(input);
  const limitations = [
    'Suggestions are static heuristics; review business invariants and integration behavior manually.',
    'Existing tests are matched by file imports, symbol names, and test text; skipped suggestions may still lack meaningful assertions, and absence of findings is not proof of adequate coverage.',
  ];
  const analyzedFiles: string[] = [], skippedFiles: SkippedFile[] = [];
  const suggestions: TestSuggestion[] = [], coverage: ExistingCoverage[] = [];
  const context: Context = { root, tests: [], testFilesRead: 0, testFilesTruncated: false };
  let testsLoaded = false;

  for (const changed of diffFiles) {
    const file = normalizeFile(changed.path);
    if (!file || file === '/dev/null') continue;
    if (changed.kind === 'deleted') {
      skippedFiles.push({ file, reason: 'Deleted files have no current source to analyze.' });
      continue;
    }
    if (changed.binary) {
      skippedFiles.push({ file, reason: 'Binary diff; source-level test analysis is unavailable.' });
      continue;
    }
    if (TEST_FILE.test(file)) {
      skippedFiles.push({ file, reason: 'Existing test file; not a production-code test target.' });
      continue;
    }
    if (!SOURCE.test(file)) {
      skippedFiles.push({ file, reason: 'Unsupported language; test-gap AST analysis supports TypeScript and JavaScript only.' });
      continue;
    }
    let source: string;
    try { source = await readText(root, file); }
    catch (error) {
      skippedFiles.push({ file, reason: `Could not read current source: ${errorMessage(error)}` });
      continue;
    }
    analyzedFiles.push(file);
    const scriptKind = scriptKindFor(file);
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind);
    for (const diagnostic of (tree as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? []) {
      limitations.push(`${file}:${positionLine(tree, diagnostic.start ?? 0)}: JavaScript/TypeScript parse diagnostic: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    }
    if (!testsLoaded) {
      await loadTests(context, skippedFiles);
      testsLoaded = true;
      if (context.testFilesTruncated) limitations.push('Test discovery reached its file limit; existing coverage may be underreported.');
    }
    const candidates = collectCandidates(tree);
    const changedLines = new Set(changed.additions.map(addition => addition.line));
    const hasHunks = changed.additions.length > 0 || changed.deletions.length > 0 || !/^(?:added|modified)$/.test(changed.kind);
    if (hasHunks && changed.kind !== 'added' && !changed.additions.length) {
      limitations.push(`${file}: deletion-only diff cannot be associated with current functions; no suggestions were generated for this file.`);
      continue;
    }
    if (hasHunks && changed.kind !== 'added' && !candidates.some(candidate => intersects(candidate, changedLines))) {
      limitations.push(`${file}: no changed hunk intersected a current function; the diff may be stale or changes may be outside function bodies.`);
    }
    for (const candidate of candidates) {
      if (hasHunks && changed.kind !== 'added' && !intersects(candidate, changedLines)) continue;
      for (const [category, evidence] of candidate.categories) {
        const coveredBy = findExistingTests(context.tests, file, candidate.name, category);
        if (coveredBy.length) {
          coverage.push({ file, symbol: candidate.name, category, testFiles: coveredBy });
          continue;
        }
        suggestions.push(makeSuggestion(file, candidate, category, evidence));
      }
    }
  }

  const unique = deduplicate(suggestions);
  const limit = Math.max(1, options.limit ?? 100);
  const limited = unique.slice(0, limit);
  if (unique.length > limit) limitations.push(`Only the first ${limit} of ${unique.length} suggestions are shown; use the limit option to adjust this.`);
  const findings: TestFinding[] = limited.map(suggestion => ({
    id: suggestion.id,
    title: `${capitalize(suggestion.category)} tests: ${suggestion.title}`,
    severity: severityFor(suggestion.category),
    confidence: 'heuristic',
    message: suggestion.rationale,
    evidence: suggestion.evidence,
    suggestion: options.skeleton ? `${adviceFor(suggestion.category)}\n\n${suggestion.skeleton}` : adviceFor(suggestion.category),
    location: { file: suggestion.file, line: suggestion.line, endLine: suggestion.endLine },
    category: suggestion.category,
    symbol: suggestion.symbol,
  }));
  return {
    version: '1.0',
    tool: 'test-me-maybe',
    summary: `${limited.length} test suggestion${limited.length === 1 ? '' : 's'} across ${analyzedFiles.length} changed source file${analyzedFiles.length === 1 ? '' : 's'}; ${coverage.length} potential case${coverage.length === 1 ? '' : 's'} skipped because matching tests were found.`,
    overallRisk: overallRisk(findings),
    findings,
    limitations: [...new Set(limitations)],
    analyzedFiles: [...new Set(analyzedFiles)],
    suggestions: limited,
    existingCoverage: deduplicateCoverage(coverage),
    skippedFiles,
  };
}

function normalizeInput(input: string | readonly string[] | readonly DiffFile[]): DiffFile[] {
  if (typeof input === 'string') return parseUnifiedDiff(input);
  return input.map(item => typeof item === 'string'
    ? { path: item, kind: 'modified', binary: false, additions: [], deletions: [] }
    : item);
}
function normalizeFile(file: string): string { return file.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, ''); }
function scriptKindFor(file: string): ts.ScriptKind {
  if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(file)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}
function positionLine(tree: ts.SourceFile, position: number): number {
  return tree.getLineAndCharacterOfPosition(Math.min(position, tree.getFullText().length)).line + 1;
}
function intersects(candidate: Candidate, lines: Set<number>): boolean {
  for (let line = candidate.line; line <= candidate.endLine; line++) if (lines.has(line)) return true;
  return false;
}

function collectCandidates(tree: ts.SourceFile): Candidate[] {
  const result: Candidate[] = [];
  function visit(node: ts.Node): void {
    if (isFunction(node) && node.body) {
      const name = functionName(node, tree);
      const categories = categorizeFunction(node);
      if (name && categories.size) {
        result.push({
          node, name, categories,
          line: positionLine(tree, node.getStart(tree)),
          endLine: positionLine(tree, node.end),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return result;
}
function isFunction(node: ts.Node): node is ts.FunctionDeclaration | ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction {
  return ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);
}
function functionName(node: ts.Node, tree: ts.SourceFile): string | undefined {
  const named = node as ts.FunctionDeclaration;
  if (named.name && ts.isIdentifier(named.name)) return named.name.text;
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isPropertyDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  if (ts.isBinaryExpression(parent) && ts.isIdentifier(parent.left)) return parent.left.text;
  // Anonymous callbacks usually belong to their enclosing named operation; avoid
  // producing a suggestion for every map/filter callback.
  if (ts.isMethodDeclaration(node)) return '<method>';
  const start = node.getStart(tree);
  const line = tree.getFullText().slice(start, Math.min(node.end, start + 60)).split('\n')[0]?.trim();
  return line?.startsWith('export default') ? path.basename(tree.fileName).replace(SOURCE, '') : undefined;
}

function categorizeFunction(fn: ts.Node): Map<TestCategory, string> {
  const found = new Map<TestCategory, string>();
  let awaitCount = 0;
  const stateMutations: ts.Node[] = [];
  const add = (category: TestCategory, node: ts.Node, evidence: string): void => {
    if (!found.has(category)) found.set(category, `${brief(node)} — ${evidence}`);
  };
  function visit(node: ts.Node): void {
    if (node !== fn && isFunction(node)) return;
    if (ts.isAwaitExpression(node)) awaitCount++;
    if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind) && isSharedState(node.left)) stateMutations.push(node.left);
    if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && isSharedState(node.operand)) stateMutations.push(node.operand);
    if (ts.isPostfixUnaryExpression(node) && isSharedState(node.operand)) stateMutations.push(node.operand);
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isSwitchStatement(node)) {
      const expression = ts.isConditionalExpression(node) ? node.condition : node.expression;
      const text = brief(expression);
      if (/[=!<>]=?|\b(?:length|size|count|index)\b/.test(text)) add('boundary', expression, `branch depends on a boundary in \`${text}\``);
    }
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node)) {
      add('boundary', node, 'iteration needs empty, single-item, and termination cases');
    }
    if (ts.isBinaryExpression(node) && ([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken] as ts.SyntaxKind[]).includes(node.operatorToken.kind)) {
      add('null', node, 'fallback or short-circuit behavior may hide missing values');
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      if (/null|undefined/.test(node.getText())) add('null', node, 'explicit missing-value branch');
    }
    if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword || ts.isNonNullExpression(node) || ts.isOptionalChain(node)) {
      add('null', node, 'nullable or optional value affects the result');
    }
    if (ts.isParameter(node) && (node.questionToken || node.initializer || hasNullableType(node.type))) {
      add('null', node, 'parameter is optional, defaulted, or nullable');
    }
    if (ts.isThrowStatement(node) || ts.isTryStatement(node) || ts.isCatchClause(node)) {
      add('failure', node, 'exception or rejection path needs assertions on observable behavior');
    }
    if (ts.isCallExpression(node)) {
      const call = brief(node.expression);
      if (/\b(?:fetch|request|axios|got|send|publish|emit|enqueue|query|execute|write|save|update|delete|remove|create|insert|commit|rollback)\b/i.test(call) || /\.(?:then|catch|json|text)$/i.test(call)) {
        add('failure', node, `external or asynchronous operation \`${call}\` can reject or fail`);
      }
      if (/\b(?:retry|backoff|attempt)\b/i.test(call)) add('retry', node, `retry policy \`${call}\` needs bounded-attempt and backoff tests`);
      if (/\b(?:publish|emit|enqueue|submit|checkout|charge|payment|purchase|order|create|insert|delete|webhook)\b/i.test(call)) {
        add('idempotency', node, `side-effecting operation \`${call}\` may be repeated by callers or delivery systems`);
      }
      if (/\b(?:Promise\.all|Promise\.allSettled|Promise\.race|Promise\.any|setTimeout|setInterval|lock|mutex|transaction)\b/i.test(node.getText())) {
        add('concurrency', node, `scheduling primitive \`${call}\` makes ordering observable`);
      }
      if (/\b(?:Promise\.all|Promise\.allSettled|batch|bulk|mapAsync|transaction|commit|publish)\b/i.test(node.getText())) {
        add('partial', node, 'multi-step or batch operation can partially succeed');
      }
      if (/\b(?:auth|authenticate|authorize|permission|role|session|token|jwt|login|acl|owner)\b/i.test(call)) {
        add('auth', node, `identity or authorization operation \`${call}\` needs positive and negative cases`);
      }
      if (/\.(?:set|push|pop|splice|delete|clear|add|update|save|write|increment|append)\b/i.test(call) || /\b(?:cache|store|state|status|counter|registry|session)\b/i.test(call)) {
        add('state', callNode(node), `mutable state operation \`${call}\` should be tested across sequential calls`);
      }
    }
    if (ts.isIdentifier(node) && /\b(?:auth|authenticate|authorize|permission|role|session|token|jwt|login|acl|owner|currentUser)\b/i.test(node.text)) {
      add('auth', node, `identity-sensitive value \`${node.text}\` is used`);
    }
    if (awaitCount > 0 && stateMutations.length) add('concurrency', stateMutations[0] ?? fn, 'await and shared mutation coexist; overlapping calls may interleave');
    if (awaitCount > 1) add('partial', fn, 'multiple awaited operations can stop after earlier side effects');
    if (stateMutations.length) add('state', stateMutations[0] ?? fn, 'shared assignment creates state-transition behavior worth checking across calls');
    ts.forEachChild(node, visit);
  }
  visit(fn);
  return found;
}
function isSharedState(node: ts.Expression): boolean {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return true;
  if (!ts.isIdentifier(node)) return false;
  return /\b(?:cache|store|state|status|counter|registry|session|balance|total|count|pending|current)\b/i.test(node.text);
}
function callNode(node: ts.CallExpression): ts.Node { return node.expression; }
function hasNullableType(type: ts.TypeNode | undefined): boolean {
  return !!type && (type.kind === ts.SyntaxKind.NullKeyword || type.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isUnionTypeNode(type) && type.types.some(hasNullableType)));
}
function isAssignment(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}
function brief(node: ts.Node): string {
  return node.getText().replace(/\s+/g, ' ').slice(0, MAX_SKELETON_LINE);
}

async function loadTests(context: Context, skipped: SkippedFile[]): Promise<void> {
  let files: string[];
  try { files = await listFiles(context.root, { extensions: ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'], limit: 10_000 }); }
  catch (error) {
    skipped.push({ file: '.', reason: `Could not discover existing tests: ${errorMessage(error)}` });
    return;
  }
  const tests = files.filter(file => TEST_FILE.test(file));
  context.testFilesTruncated = tests.length > 500;
  for (const file of tests.slice(0, 500)) {
    try {
      const source = await readText(context.root, file);
      context.tests.push({ file, source, tests: extractTests(file, source) });
      context.testFilesRead++;
    } catch { /* Unreadable unrelated test files must not hide new suggestions. */ }
  }
}
function extractTests(file: string, source: string): { name: string; body: string }[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKindFor(file));
  const tests: { name: string; body: string }[] = [];
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isExpression(node.expression)) {
      const call = node.expression.getText();
      if (/^(?:it|test|it\.each|test\.each|it\.skip|test\.skip|it\.only|test\.only)$/.test(call)) {
        const first = node.arguments[0];
        const name = first && (ts.isStringLiteralLike(first) || ts.isNoSubstitutionTemplateLiteral(first)) ? first.text : '';
        tests.push({ name, body: node.getText() });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return tests;
}
function findExistingTests(tests: TestIndex[], file: string, symbol: string, category: TestCategory): string[] {
  const extensionless = file.replace(SOURCE, '');
  const base = extensionless.replace(/[-_.]/g, '').toLowerCase();
  return tests.filter(test => {
    const testBase = test.file.replace(SOURCE, '').replace(/(?:\.|_)(?:test|spec)$/i, '').replace(/(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)/g, '').replace(/[-_.]/g, '').toLowerCase();
    const linked = testBase === base || sourceImportMatches(test.source, file) || (base.length >= 4 && testBase.includes(base));
    if (!linked) return false;
    const escaped = escapeRegExp(symbol);
    const relevant = test.tests.filter(item => new RegExp(`\\b${escaped}\\b`).test(item.body) || item.name.toLowerCase().includes(base));
    return relevant.some(item => categoryPattern(category).test(`${item.name}\n${item.body}`));
  }).map(test => test.file);
}
function sourceImportMatches(source: string, file: string): boolean {
  const stem = file.replace(SOURCE, '').replace(/^\.\//, '');
  const base = path.basename(stem);
  return source.includes(stem) || new RegExp(`['"\`][^'"\`]*/?${escapeRegExp(base)}(?:['"\`]|\\.[cm]?[jt]sx?['"\`])`).test(source);
}
function categoryPattern(category: TestCategory): RegExp {
  const patterns: Record<TestCategory, RegExp> = {
    boundary: /boundar|empty|zero|negative|maximum|minimum|max\b|min\b|overflow|underflow|single|first|last|invalid|out.of.range|length/i,
    null: /\bnull\b|undefined|missing|absent|optional|no (?:user|value|input|data)|not found/i,
    failure: /reject|throw|fail|error|exception|unavailable|timeout|denied/i,
    retry: /retry|retries|attempt|backoff|transient/i,
    idempotency: /idempoten|duplicate|twice|repeat|same key|replayed|exactly.once/i,
    concurrency: /concurren|race|parallel|simultaneous|overlap|interleav|lock|ordering/i,
    auth: /auth|permission|forbidden|unauthori|role|token|session|owner|access/i,
    partial: /partial|some (?:fail|succeed)|batch|rollback|compensat|allsettled|remaining/i,
    state: /state|transition|sequential|persist|cache|previous|subsequent|second call|status/i,
  };
  return patterns[category];
}
function makeSuggestion(file: string, candidate: Candidate, category: TestCategory, evidence: string): TestSuggestion {
  const id = `test-${category}-${stableId(`${file}:${candidate.line}:${candidate.name}`)}`;
  return {
    id, file, line: candidate.line, endLine: candidate.endLine, symbol: candidate.name,
    category, title: titleFor(candidate.name, category), rationale: rationaleFor(candidate.name, category),
    evidence, skeleton: skeletonFor(candidate.name, category, file),
  };
}
function titleFor(symbol: string, category: TestCategory): string {
  const titles: Record<TestCategory, string> = {
    boundary: `Exercise ${symbol} at input and iteration limits`,
    null: `Exercise ${symbol} with absent and nullable values`,
    failure: `Verify ${symbol} when its operations fail`,
    retry: `Verify ${symbol} retry bounds and terminal failures`,
    idempotency: `Check repeated invocation of ${symbol}`,
    concurrency: `Exercise overlapping calls to ${symbol}`,
    auth: `Verify authorization decisions in ${symbol}`,
    partial: `Verify partial success and cleanup in ${symbol}`,
    state: `Verify ${symbol} across state transitions`,
  };
  return titles[category];
}
function rationaleFor(symbol: string, category: TestCategory): string {
  return `Changed operation \`${symbol}\` contains ${category} behavior. Add a focused regression case with explicit assertions on outputs and side effects.`;
}
function adviceFor(category: TestCategory): string {
  const advice: Record<TestCategory, string> = {
    boundary: 'Test empty/minimal, exact-limit, just-over-limit, and invalid values as applicable.',
    null: 'Test null, undefined, and missing properties separately; assert the intended fallback or error.',
    failure: 'Inject a rejection/throw and assert error propagation, cleanup, and absence of unintended side effects.',
    retry: 'Test success after a transient failure and a permanent failure; assert finite attempts and backoff policy. Do not add a blanket retry.',
    idempotency: 'Invoke the operation twice with the same key/input and assert that external side effects are not duplicated.',
    concurrency: 'Control promise resolution order for two overlapping calls and assert invariants after both settle.',
    auth: 'Test allowed, unauthenticated, and authenticated-but-unauthorized principals, including resource ownership.',
    partial: 'Make one step fail after another succeeds; assert rollback/compensation and which results are reported.',
    state: 'Exercise sequential transitions and reset/cleanup behavior; assert observable state after each call.',
  };
  return advice[category];
}
function skeletonFor(symbol: string, category: TestCategory, file: string): string {
  const identifier = /^[A-Za-z_$][\w$]*$/.test(symbol) ? symbol : 'operation';
  const importPath = `./${path.basename(file).replace(SOURCE, '')}`;
  const setups: Record<TestCategory, string> = {
    boundary: '// Arrange empty/minimal and exact-boundary inputs for this operation.',
    null: '// Pass null/undefined or omit the relevant optional value.',
    failure: '// Mock the dependency to reject; assert cleanup and error propagation.',
    retry: '// Mock transient then permanent failures; assert attempts and delays.',
    idempotency: '// Invoke twice with the same idempotency key; assert one side effect.',
    concurrency: '// Use deferred promises to control two overlapping invocations.',
    auth: '// Use allowed and unauthorized principals; assert both decisions.',
    partial: '// Fail a later step; assert compensation and reported partial results.',
    state: '// Call sequentially and assert state/output after each transition.',
  };
  return `import { describe, expect, it, vi } from 'vitest';\nimport { ${identifier} } from '${importPath}';\n\ndescribe('${identifier}', () => {\n  it('${titleFor(identifier, category).replace(`Exercise ${identifier} `, '').replace(`Verify ${identifier} `, '').replaceAll("'", "\\'")}', async () => {\n    ${setups[category]}\n    // TODO: replace with the real inputs and explicit assertions.\n    await expect(Promise.resolve(${identifier}())).resolves.toBeDefined();\n    expect(vi).toBeDefined(); // Remove when adding dependency spies.\n  });\n});`;
}
function severityFor(category: TestCategory): Finding['severity'] {
  if (category === 'auth' || category === 'idempotency') return 'high';
  if (['failure', 'concurrency', 'partial', 'state'].includes(category)) return 'medium';
  return 'low';
}
function stableId(value: string): string {
  let hash = 2166136261;
  for (const char of value) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}
function deduplicate(items: TestSuggestion[]): TestSuggestion[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = `${item.file}:${item.line}:${item.symbol}:${item.category}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function deduplicateCoverage(items: ExistingCoverage[]): ExistingCoverage[] {
  const map = new Map<string, ExistingCoverage>();
  for (const item of items) {
    const key = `${item.file}:${item.symbol}:${item.category}`;
    const old = map.get(key);
    map.set(key, old ? { ...old, testFiles: [...new Set([...old.testFiles, ...item.testFiles])] } : item);
  }
  return [...map.values()];
}
function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function capitalize(value: string): string { return value[0]?.toUpperCase() + value.slice(1); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
