import ts from 'typescript';
import { report, type Finding, type RiskReport, type Severity } from '@craftkit/core';
import { buildModel, isFunctionBoundary, lineOf, nearestFunction, nodeText, scriptKind, stateDescription, type FunctionFlow, type Reference, type Segment, type State, type Model } from './model.js';

export interface RacecheckFinding extends Finding {
  /** Stable, deduplicated category for this source-level pattern. */
  kind: 'check-then-act' | 'read-await-write' | 'cache-await-act';
  /** Lines for the operations on either side of the suspension point. */
  relatedLines?: number[];
}

export interface RacecheckReport extends RiskReport {
  findings: RacecheckFinding[];
  metadata: {
    filename: string;
    language: 'TypeScript' | 'JavaScript';
    functionsScanned: number;
    sharedStates: number;
    parseDiagnostics: number;
  };
}

const baseLimitations = [
  'Static, single-file syntax analysis: aliasing, closure capture, imported state, dynamic property keys, and runtime scheduling are not modeled.',
  'Confirmed findings describe a syntactic read/check–await–write path, not an observed runtime race; execution may be serialized by a mutex or single-threaded caller.',
  'Only TypeScript and JavaScript source are supported. No interprocedural or cross-file happens-before proof is attempted.',
];

function isMutableMethod(name: string): boolean {
  return /^(set|add|delete|clear|push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|remove|replace|update|increment|decrement)$/i.test(name);
}

function methodName(reference: Reference): string | undefined {
  const node = reference.node;
  if (ts.isPropertyAccessExpression(node) && ts.isCallExpression(node.parent) && node.parent.expression === node) return node.name.text;
  return undefined;
}

function isRead(reference: Reference): boolean {
  return reference.kind === 'read' || reference.kind === 'update' || methodName(reference) === 'has' || methodName(reference) === 'get';
}

function isWrite(reference: Reference): boolean {
  return reference.kind === 'write' || reference.kind === 'update';
}

function isMutation(reference: Reference): boolean {
  if (isWrite(reference)) return true;
  const name = methodName(reference);
  return name !== undefined && isMutableMethod(name);
}

function checkReference(reference: Reference): { kind: 'has' | 'get' | 'existence' | 'comparison'; text: string } | undefined {
  const node = reference.node;
  const name = methodName(reference);
  if (name === 'has' || name === 'get') return { kind: name, text: nodeText(reference.node.getSourceFile(), node) };
  if (ts.isPrefixUnaryExpression(node.parent) && node.parent.operator === ts.SyntaxKind.ExclamationToken) return { kind: 'existence', text: nodeText(node.getSourceFile(), node.parent) };
  if (ts.isBinaryExpression(node.parent)) {
    const operator = node.parent.operatorToken.kind;
    if ([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken].includes(operator)) {
      return { kind: 'comparison', text: nodeText(node.getSourceFile(), node.parent) };
    }
  }
  if (ts.isIfStatement(node.parent) || ts.isConditionalExpression(node.parent) || ts.isWhileStatement(node.parent)) return { kind: 'existence', text: nodeText(node.getSourceFile(), node) };
  // The condition may be a variable/property nested in a larger expression.
  let current: ts.Node = node;
  while (current.parent && !ts.isStatement(current.parent)) {
    if (ts.isIfStatement(current.parent) || ts.isConditionalExpression(current.parent) || ts.isWhileStatement(current.parent)) return { kind: 'existence', text: nodeText(node.getSourceFile(), node) };
    current = current.parent;
  }
  return undefined;
}

function boundaryLine(segment: Segment, model: Model): number | undefined {
  return segment.boundary ? lineOf(model.source, segment.boundary.node) : undefined;
}

function makeFinding(
  model: Model,
  flow: FunctionFlow,
  id: string,
  kind: NonNullable<RacecheckFinding['kind']>,
  title: string,
  severity: Severity,
  confidence: NonNullable<Finding['confidence']>,
  state: State,
  before: Reference,
  after: Reference,
  boundary: Segment,
  suggestion: string,
  message?: string,
): RacecheckFinding {
  const beforeLine = lineOf(model.source, before.node);
  const awaitLine = boundaryLine(boundary, model) ?? beforeLine;
  const afterLine = lineOf(model.source, after.node);
  const evidence = `${stateDescription(state)}: ${nodeText(model.source, before.node)} (line ${beforeLine}) → await ${nodeText(model.source, boundary.boundary!.node)} (line ${awaitLine}) → ${nodeText(model.source, after.node)} (line ${afterLine}), in ${flow.label}().`;
  return {
    id,
    kind,
    title,
    severity,
    confidence,
    message: message ?? `${flow.label}() can observe ${stateDescription(state)} before an await and mutate it after the await, allowing another task to change the same state in between.`,
    evidence,
    suggestion,
    relatedLines: [...new Set([beforeLine, awaitLine, afterLine])].sort((a, b) => a - b),
    location: { file: model.source.fileName, line: beforeLine, endLine: Math.max(afterLine, awaitLine) },
  };
}

function analyzeFlow(model: Model, flow: FunctionFlow, findings: RacecheckFinding[]): void {
  if (!flow.hasAwait) return;
  const seen = new Set<string>();
  type Event = { pos: number; reference?: Reference; await?: ts.AwaitExpression };
  const events: Event[] = [];
  const visit = (node: ts.Node): void => {
    if (node !== flow.node && isFunctionBoundary(node)) return;
    if (ts.isAwaitExpression(node)) events.push({ pos: node.pos, await: node });
    ts.forEachChild(node, visit);
  };
  if (flow.node.body) visit(flow.node.body);
  const references = [...flow.entries.values()].flatMap(entry => entry.references)
    .filter(reference => nearestFunction(reference.node) === flow.node)
    .sort((a, b) => a.node.pos - b.node.pos);
  events.push(...references.map(reference => ({ pos: reference.node.pos, reference })));
  events.sort((a, b) => a.pos - b.pos);
  for (let index = 0; index < events.length; index += 1) {
    const read = events[index]?.reference;
    if (!read || !isRead(read)) continue;
    const boundaryIndex = events.findIndex((event, candidate) => candidate > index && event.await !== undefined);
    if (boundaryIndex < 0) continue;
    const awaitNode = events[boundaryIndex]!.await!;
    const later = events.slice(boundaryIndex + 1).filter(event => event.reference?.state.id === read.state.id);
    const write = later.find(event => event.reference && isMutation(event.reference))?.reference;
    if (!write) continue;
    const interveningRead = later.some(event => event.reference && event.reference.node.pos < write.node.pos && isRead(event.reference));
    if (interveningRead) continue;
    const before: Segment = { statements: [], references: [read], boundary: { node: awaitNode, text: nodeText(model.source, awaitNode) }, terminal: false, before: new Set(), after: new Set() };
    {
      const check = checkReference(read);
      const isCache = check?.kind === 'has' || check?.kind === 'get' || /^(cache|map|store|memo|registry|index)/i.test(read.state.name);
      const kind: RacecheckFinding['kind'] = check && isCache ? 'cache-await-act' : check ? 'check-then-act' : 'read-await-write';
      const id = `racecheck.${kind}.${read.state.id}.${flow.node.pos}`;
      if (seen.has(id)) continue;
      const duplicate = findings.some(finding => finding.id.startsWith(`racecheck.`) && finding.id.endsWith(`.${read.state.id}.${flow.node.pos}`) && finding.location?.line === lineOf(model.source, read.node));
      if (duplicate) continue;
      const branchStatement = (node: ts.Node): ts.IfStatement | undefined => {
        let current: ts.Node | undefined = node;
        while (current && current !== flow.node) {
          if (ts.isIfStatement(current)) return current;
          current = current.parent;
        }
        return undefined;
      };
      const readBranch = branchStatement(read.node);
      const writeBranch = branchStatement(write.node);
      const inside = (ancestor: ts.Node, node: ts.Node): boolean => {
        let current: ts.Node | undefined = node;
        while (current) { if (current === ancestor) return true; current = current.parent; }
        return false;
      };
      const disjointBranches = !!(readBranch && readBranch === writeBranch
        && ((inside(readBranch.thenStatement, read.node) && !!readBranch.elseStatement && inside(readBranch.elseStatement, write.node))
          || (!!readBranch.elseStatement && inside(readBranch.elseStatement, read.node) && inside(readBranch.thenStatement, write.node))));
      const confirmed = flow.complete && !before.terminal && !disjointBranches;
      const title = kind === 'check-then-act' ? 'Check-then-act spans an await' : kind === 'cache-await-act' ? 'Cache check and update span an await' : 'Shared state is read and written across an await';
      const severity: Severity = confirmed ? 'high' : 'medium';
      const confidence: Finding['confidence'] = confirmed ? 'confirmed' : 'potential';
      const suggestion = kind === 'cache-await-act'
        ? 'Use a per-key in-flight Promise (single-flight), or hold an async lock from the cache check through the update; recheck after acquiring it.'
        : 'Keep the check and mutation in one synchronous critical section, or use an async mutex/CAS protocol and revalidate the state after the await.';
      findings.push(makeFinding(model, flow, id, kind, title, severity, confidence, read.state, read, write, before, suggestion,
        check ? `${flow.label}() checks ${stateDescription(read.state)} before awaiting, then acts on the stale decision after the await.` : undefined));
      seen.add(id);
    }
  }
}

/** Analyze one TS/JS source file without executing it or resolving imports. */
export function analyzeRacecheck(source: string, filename: string): RacecheckReport {
  const kind = scriptKind(filename);
  if (!kind) {
    const unsupported = report('racecheck', [], [`Unsupported language for ${filename}; racecheck supports TypeScript and JavaScript only.`, ...baseLimitations], `No analysis performed for unsupported ${filename}.`);
    return { ...unsupported, findings: [], metadata: { filename, language: /\.[cm]?tsx?$/i.test(filename) ? 'TypeScript' : 'JavaScript', functionsScanned: 0, sharedStates: 0, parseDiagnostics: 0 } };
  }
  const sourceFile = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, kind);
  const model = buildModel(sourceFile);
  const findings: RacecheckFinding[] = [];
  for (const flow of model.flows) analyzeFlow(model, flow, findings);
  // A parse diagnostic is a limitation, not a reason to hide useful syntax findings.
  const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  const limitations = [...baseLimitations];
  if (parseDiagnostics.length) limitations.push(`${parseDiagnostics.length} TypeScript parse diagnostic(s); findings from malformed or incomplete source are heuristic.`);
  if (model.flows.some(flow => !flow.complete)) limitations.push('Some control-flow shapes were analyzed conservatively; potential findings may omit paths and should be reviewed manually.');
  const unique = [...new Map(findings.map(finding => [finding.id, finding])).values()].sort((a, b) => (a.location?.line ?? 0) - (b.location?.line ?? 0) || a.id.localeCompare(b.id));
  const summary = `${unique.length} race pattern${unique.length === 1 ? '' : 's'} in ${filename}; ${unique.filter(finding => finding.confidence === 'confirmed').length} confirmed syntactic interleaving${unique.filter(finding => finding.confidence === 'confirmed').length === 1 ? '' : 's'}.`;
  const result = report('racecheck', unique, limitations, summary) as RacecheckReport;
  result.metadata = { filename, language: /\.[cm]?tsx?$/i.test(filename) ? 'TypeScript' : 'JavaScript', functionsScanned: model.flows.length, sharedStates: model.states.size, parseDiagnostics: parseDiagnostics.length };
  return result;
}
