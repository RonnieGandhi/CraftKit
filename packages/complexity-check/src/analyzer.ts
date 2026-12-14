import ts from 'typescript';
import { report, type Finding, type RiskReport, type SourceLocation } from '@craftkit/core';

/** Per-callable limits. A value equal to a limit is accepted. */
export interface ComplexityOptions {
  /** Maximum McCabe cyclomatic complexity. Defaults to 10. */
  maxComplexity?: number;
  /** Maximum nested branch/loop depth. Defaults to 4. */
  maxNesting?: number;
  /** Maximum physical source lines, including the declaration. Defaults to 80. */
  maxLines?: number;
  /** Maximum declared parameters. Defaults to 5. */
  maxParameters?: number;
}

export const defaultComplexityOptions = Object.freeze({
  maxComplexity: 10,
  maxNesting: 4,
  maxLines: 80,
  maxParameters: 5,
}) satisfies Required<ComplexityOptions>;

type ResolvedOptions = Required<ComplexityOptions>;
type Metric = 'complexity' | 'nesting' | 'lines' | 'parameters';
type FunctionLike = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction |
  ts.MethodDeclaration | ts.ConstructorDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration;

interface FunctionMetrics {
  name: string;
  complexity: number;
  nesting: number;
  lines: number;
  parameters: number;
  location: SourceLocation;
}

const scriptKinds: Readonly<Record<string, ts.ScriptKind>> = {
  '.cjs': ts.ScriptKind.JS,
  '.cts': ts.ScriptKind.TS,
  '.js': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
  '.mjs': ts.ScriptKind.JS,
  '.mts': ts.ScriptKind.TS,
  '.ts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
};

/**
 * Analyze TypeScript/JavaScript source without reading files or executing code.
 *
 * Every function, method, constructor, accessor, and arrow/function expression is
 * measured independently: nested functions do not inflate their parent's metrics.
 * TypeScript parses even malformed input, so parse diagnostics are returned in
 * `limitations` rather than thrown. Invalid options are programmer errors and throw.
 */
export function analyzeComplexity(
  source: string,
  filename: string,
  options: ComplexityOptions = {},
): RiskReport {
  const limits = resolveOptions(options);
  const scriptKind = scriptKindFor(filename);
  const sourceFile = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind);
  const metrics: FunctionMetrics[] = [];
  const collect = (node: ts.Node): void => {
    if (isCallable(node)) metrics.push(measureFunction(node, sourceFile));
    // Still visit bodies so nested callables are measured in their own right.
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  const findings = metrics.flatMap((item, index) => findingsFor(item, index, limits));
  const diagnostics = parseDiagnostics(sourceFile).map(diagnostic =>
    formatDiagnostic(sourceFile, diagnostic),
  );
  const limitations = [
    'Static heuristics only: scores approximate maintainability and do not prove correctness or safety.',
    ...(diagnostics.length
      ? [`TypeScript reported ${diagnostics.length} parse diagnostic${diagnostics.length === 1 ? '' : 's'}; metrics may be incomplete: ${diagnostics.join(' ')}`]
      : []),
  ];
  const summary = `Analyzed ${metrics.length} callable${metrics.length === 1 ? '' : 's'}; ${findings.length} heuristic finding${findings.length === 1 ? '' : 's'}.`;
  return report('complexity-check', findings, limitations, summary);
}

function resolveOptions(options: ComplexityOptions): ResolvedOptions {
  const resolved: ResolvedOptions = { ...defaultComplexityOptions, ...options };
  for (const key of Object.keys(defaultComplexityOptions) as (keyof ResolvedOptions)[]) {
    const value = resolved[key];
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`${key} must be a positive safe integer; received ${String(value)}.`);
    }
  }
  return resolved;
}

function scriptKindFor(filename: string): ts.ScriptKind {
  const lower = filename.toLowerCase();
  const extension = lower.endsWith('.d.ts') ? '.ts' : Object.keys(scriptKinds).find(ext => lower.endsWith(ext));
  if (extension === undefined) {
    throw new Error(`Unsupported source extension for "${filename}"; expected .ts, .tsx, .mts, .cts, .js, .jsx, .mjs, or .cjs.`);
  }
  // The lookup is total for extensions returned by Object.keys above.
  return scriptKinds[extension] ?? ts.ScriptKind.Unknown;
}

function isCallable(node: ts.Node): node is FunctionLike {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node);
}

function measureFunction(node: FunctionLike, sourceFile: ts.SourceFile): FunctionMetrics {
  const start = node.getStart(sourceFile);
  const end = Math.max(start, node.end - 1);
  const startLine = lineOf(sourceFile, start);
  const endLine = lineOf(sourceFile, end);
  let complexity = 1;
  let nesting = 0;

  const visitNested = (current: ts.Node, depth: number): void => {
    nesting = Math.max(nesting, depth);
    visitAtDepth(current, depth);
  };
  const visitAtDepth = (current: ts.Node, depth: number): void => {
    if (ts.isFunctionLike(current)) return;
    if (ts.isIfStatement(current)) {
      complexity += 1;
      visitAtDepth(current.expression, depth);
      visitNested(current.thenStatement, depth + 1);
      // `else if` is a new decision at the same nesting level, not a deeper block.
      if (current.elseStatement !== undefined) {
        if (ts.isIfStatement(current.elseStatement)) visitAtDepth(current.elseStatement, depth);
        else visitNested(current.elseStatement, depth + 1);
      }
      return;
    }
    if (
      ts.isForStatement(current) || ts.isForInStatement(current) || ts.isForOfStatement(current) ||
      ts.isWhileStatement(current) || ts.isDoStatement(current)
    ) {
      complexity += 1;
      ts.forEachChild(current, child => child === current.statement ? visitNested(child, depth + 1) : visitAtDepth(child, depth));
      return;
    }
    if (ts.isSwitchStatement(current)) {
      for (const clause of current.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) complexity += 1;
        // A default clause introduces control-flow nesting but no extra decision.
        visitNested(clause, depth + (ts.isCaseClause(clause) ? 1 : 0));
      }
      visitAtDepth(current.expression, depth);
      return;
    }
    if (ts.isTryStatement(current)) {
      visitAtDepth(current.tryBlock, depth);
      if (current.catchClause !== undefined) {
        complexity += 1;
        if (current.catchClause.variableDeclaration !== undefined) visitAtDepth(current.catchClause.variableDeclaration, depth);
        visitNested(current.catchClause.block, depth + 1);
      }
      if (current.finallyBlock !== undefined) visitAtDepth(current.finallyBlock, depth);
      return;
    }
    if (ts.isConditionalExpression(current)) {
      complexity += 1;
      visitAtDepth(current.condition, depth);
      visitNested(current.whenTrue, depth + 1);
      visitNested(current.whenFalse, depth + 1);
      return;
    }
    if (ts.isBinaryExpression(current) && isDecisionOperator(current.operatorToken.kind)) complexity += 1;
    ts.forEachChild(current, child => visitAtDepth(child, depth));
  };

  if (node.body !== undefined) visitAtDepth(node.body, 0);
  return {
    name: functionName(node, sourceFile, startLine),
    complexity,
    nesting,
    lines: endLine - startLine + 1,
    parameters: node.parameters.length,
    location: { file: sourceFile.fileName, line: startLine, endLine },
  };
}

function isDecisionOperator(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.AmpersandAmpersandToken ||
    kind === ts.SyntaxKind.BarBarToken ||
    kind === ts.SyntaxKind.QuestionQuestionToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken;
}

function functionName(node: FunctionLike, sourceFile: ts.SourceFile, line: number): string {
  const fallback = `${callableKind(node)} at line ${line}`;
  if (node.name !== undefined) {
    const owner = ownerName(node);
    const name = propertyName(node.name, sourceFile);
    return name === undefined ? fallback : `${owner}${name}`;
  }
  if (ts.isConstructorDeclaration(node)) {
    const owner = ts.isClassDeclaration(node.parent) ? node.parent.name?.text : undefined;
    return owner === undefined ? fallback : `${owner}.constructor`;
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const inferred = inferredExpressionName(node);
    if (inferred !== undefined) return inferred;
  }
  return fallback;
}

function inferredExpressionName(node: ts.ArrowFunction | ts.FunctionExpression): string | undefined {
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name.text;
  if (ts.isPropertyAssignment(node.parent)) {
    const name = propertyName(node.parent.name, node.getSourceFile());
    return name === undefined ? undefined : `object.${name}`;
  }
  if (ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.parent.left)) return node.parent.left.text;
  return undefined;
}

function callableKind(node: FunctionLike): string {
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (ts.isMethodDeclaration(node)) return 'method';
  if (ts.isGetAccessorDeclaration(node)) return 'getter';
  if (ts.isSetAccessorDeclaration(node)) return 'setter';
  if (ts.isArrowFunction(node)) return 'arrow function';
  if (ts.isFunctionExpression(node)) return 'function expression';
  return 'function';
}

function ownerName(node: FunctionLike): string {
  const parent = node.parent;
  if (ts.isClassDeclaration(parent) && parent.name !== undefined) return `${parent.name.text}.`;
  if (ts.isClassExpression(parent)) {
    const ownName = parent.name?.text;
    if (ownName !== undefined) return `${ownName}.`;
    if (ts.isVariableDeclaration(parent.parent) && ts.isIdentifier(parent.parent.name)) return `${parent.parent.name.text}.`;
  }
  if (ts.isObjectLiteralExpression(parent)) return 'object.';
  return '';
}

function propertyName(name: ts.PropertyName | ts.BindingName, sourceFile: ts.SourceFile): string | undefined {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) ||
      ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const text = name.expression.getText(sourceFile).replace(/\s+/g, ' ');
    return `[${text.length > 60 ? `${text.slice(0, 57)}...` : text}]`;
  }
  return undefined;
}

function findingsFor(item: FunctionMetrics, index: number, limits: ResolvedOptions): Finding[] {
  const checks: readonly { metric: Metric; value: number; limit: number; label: string; title: string; suggestion: string }[] = [
    { metric: 'complexity', value: item.complexity, limit: limits.maxComplexity, label: 'Cyclomatic complexity', title: 'complexity', suggestion: 'Split independent decisions into smaller, well-named functions or use a lookup where appropriate.' },
    { metric: 'nesting', value: item.nesting, limit: limits.maxNesting, label: 'Maximum nesting', title: 'nesting', suggestion: 'Use guard clauses or extract nested branches to reduce control-flow depth.' },
    { metric: 'lines', value: item.lines, limit: limits.maxLines, label: 'Physical line count', title: 'length', suggestion: 'Extract cohesive steps into smaller functions while preserving behavior.' },
    { metric: 'parameters', value: item.parameters, limit: limits.maxParameters, label: 'Parameter count', title: 'parameter count', suggestion: 'Group related arguments into a named options object or split the responsibility.' },
  ];
  const result: Finding[] = [];
  for (const check of checks) {
    if (check.value <= check.limit) continue;
    result.push({
      id: `complexity:${check.metric}:${item.location.line ?? 0}:${index}`,
      title: `${item.name} exceeds ${check.title} threshold`,
      severity: 'medium',
      message: `${item.name} has ${check.label.toLowerCase()} ${check.value}, exceeding the configured maximum of ${check.limit}.`,
      evidence: `${check.label}: ${check.value}; threshold: ${check.limit}.`,
      suggestion: check.suggestion,
      location: item.location,
      confidence: 'heuristic',
    });
  }
  return result;
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(Math.max(0, Math.min(position, sourceFile.text.length))).line + 1;
}

function parseDiagnostics(sourceFile: ts.SourceFile): readonly ts.Diagnostic[] {
  // `parseDiagnostics` is a public compiler API on SourceFile but is not yet in
  // TypeScript's bundled declaration file. The returned compiler diagnostic
  // objects conform to ts.Diagnostic.
  const compilerSource = sourceFile as ts.SourceFile & {
    parseDiagnostics?: readonly ts.Diagnostic[];
  };
  return compilerSource.parseDiagnostics ?? [];
}

function formatDiagnostic(sourceFile: ts.SourceFile, diagnostic: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  if (diagnostic.start === undefined) return message;
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
  return `${sourceFile.fileName}:${line + 1}:${character + 1}: ${message}`;
}
