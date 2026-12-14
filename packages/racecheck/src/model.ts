import ts from 'typescript';

/** A module variable or class property whose storage outlives one invocation. */
export type StateKind = 'module' | 'instance' | 'static';
export type ReferenceKind = 'read' | 'write' | 'update' | 'call' | 'other';

export interface State {
  id: string;
  name: string;
  kind: StateKind;
  declaration: ts.Node;
  owner: ts.Node;
  initializer?: ts.Expression;
}

export interface Reference {
  state: State;
  node: ts.Node;
  kind: ReferenceKind;
}

export interface Boundary {
  node: ts.AwaitExpression | ts.ForOfStatement;
  text: string;
}

export interface StatementEntry {
  node: ts.Statement;
  children: ts.Statement[];
  references: Reference[];
  awaitNodes: ts.AwaitExpression[];
  hasYield: boolean;
  complete: boolean;
  branch: boolean;
}

export interface Segment {
  statements: ts.Statement[];
  references: Reference[];
  boundary?: Boundary;
  terminal: boolean;
  before: Set<string>;
  after: Set<string>;
}

export interface FunctionFlow {
  node: ts.FunctionLikeDeclaration;
  label: string;
  entries: Map<ts.Statement, StatementEntry>;
  segments: Segment[];
  complete: boolean;
  hasAwait: boolean;
}

export interface Model {
  source: ts.SourceFile;
  states: Map<ts.Symbol, State>;
  flows: FunctionFlow[];
  references: Reference[];
}

export const supportedExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const;

export function scriptKind(filename: string): ts.ScriptKind | undefined {
  if (/\.tsx$/i.test(filename)) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/i.test(filename)) return ts.ScriptKind.TS;
  if (/\.jsx$/i.test(filename)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(filename)) return ts.ScriptKind.JS;
  return undefined;
}

export function isFunctionBoundary(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)
    || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessorDeclaration(node)
    || ts.isSetAccessorDeclaration(node);
}

export function nearestFunction(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (isFunctionBoundary(current)) return current;
    current = current.parent;
  }
  return undefined;
}

export function nearestStatement(node: ts.Node): ts.Statement | undefined {
  let current: ts.Node | undefined = node;
  while (current && !ts.isStatement(current)) current = current.parent;
  return current;
}

export function nodeText(source: ts.SourceFile, node: ts.Node): string {
  const text = node.getText(source).replace(/\s+/g, ' ').trim();
  return text.length > 150 ? `${text.slice(0, 147)}...` : text;
}

export function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

export function symbolName(symbol: ts.Symbol): string {
  return symbol.getName();
}

function classForMember(node: ts.Node): ts.ClassLikeDeclaration | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isClassDeclaration(current) || ts.isClassExpression(current)) return current;
    current = current.parent;
  }
  return undefined;
}

function isStaticMember(node: ts.ClassElement): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword) ?? false);
}

function addState(
  states: Map<ts.Symbol, State>,
  checker: ts.TypeChecker,
  name: ts.PropertyName | ts.BindingName,
  declaration: ts.Node,
  owner: ts.Node,
  kind: StateKind,
  initializer?: ts.Expression,
): void {
  if (!ts.isIdentifier(name) && !ts.isPrivateIdentifier(name)) return;
  const symbol = checker.getSymbolAtLocation(name);
  if (!symbol) return;
  const state: State = {
    id: `${declaration.pos}:${name.getText()}`,
    name: name.getText(),
    kind,
    declaration,
    owner,
    ...(initializer ? { initializer } : {}),
  };
  states.set(symbol, state);
}

function isThisAccess(node: ts.Node): boolean {
  return node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword;
}

function propertyOwner(node: ts.PropertyAccessExpression | ts.ElementAccessExpression, source: ts.SourceFile): string | undefined {
  const expression = node.expression;
  if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
    const owner = propertyOwner(expression, source);
    if (owner) return owner;
  }
  if (isThisAccess(expression)) return classForMember(node) ? `this@${classForMember(node)?.pos ?? node.pos}` : undefined;
  if (ts.isIdentifier(expression)) return expression.text;
  return undefined;
}

function referenceKind(name: ts.Expression): ReferenceKind {
  const parent = name.parent;
  if (ts.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    if (parent.left === name && operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment) {
      return operator === ts.SyntaxKind.EqualsToken ? 'write' : 'update';
    }
    if (parent.left === name && operator === ts.SyntaxKind.QuestionQuestionToken) return 'read';
  }
  if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent))
    && (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)
    && parent.operand === name) return 'update';
  if (ts.isDeleteExpression(parent) && parent.expression === name) return 'update';
  if (ts.isForOfStatement(parent) && parent.initializer === name) return 'write';
  return 'read';
}

function collectReferences(
  node: ts.Node,
  checker: ts.TypeChecker,
  states: Map<ts.Symbol, State>,
  source: ts.SourceFile,
): Reference[] {
  const result: Reference[] = [];
  const seen = new Set<ts.Node>();
  const visit = (current: ts.Node): void => {
    // A nested function executes later and must not contribute events to its caller.
    if (current !== node && isFunctionBoundary(current)) return;
    if (ts.isIdentifier(current) && !(ts.isPropertyAccessExpression(current.parent) && current.parent.name === current)
      && !(ts.isPropertyAccessExpression(current.parent) || ts.isElementAccessExpression(current.parent))) {
      // Identifiers used as property names, declarations, or type references are not reads.
      if (ts.isPropertyAssignment(current.parent) && current.parent.name === current && !ts.isShorthandPropertyAssignment(current.parent)) return;
      if (ts.isBindingElement(current.parent) && current.parent.propertyName === current) return;
      if ((ts.isVariableDeclaration(current.parent) || ts.isParameter(current.parent)) && current.parent.name === current) return;
      const symbol = checker.getSymbolAtLocation(current);
      const state = symbol
        ? states.get(symbol)
        : [...states.values()].find(candidate => candidate.kind === 'module' && candidate.name === current.text);
      if (state && !seen.has(current)) {
        seen.add(current);
        result.push({ state, node: current, kind: referenceKind(current) });
      }
    } else if ((ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current))
      && !ts.isPropertyAccessExpression(current.parent) && !ts.isElementAccessExpression(current.parent)) {
      // Analyze the outermost property chain: `cache.users` and `cache.users.x`
      // describe the same state, rather than manufacture nested states.
      const owner = propertyOwner(current, source);
      if (owner) {
        let symbol: ts.Symbol | undefined;
        if (ts.isPropertyAccessExpression(current)) symbol = checker.getSymbolAtLocation(current.name);
        const direct = symbol ? states.get(symbol) : undefined;
        if (direct && !seen.has(current)) {
          seen.add(current);
          result.push({ state: direct, node: current, kind: referenceKind(current) });
        } else if (!direct) {
          const root = rootExpression(current);
          if (ts.isIdentifier(root)) {
            const rootSymbol = checker.getSymbolAtLocation(root);
            const rootState = rootSymbol ? states.get(rootSymbol) : undefined;
            if (rootState && !seen.has(current)) {
              seen.add(current);
              result.push({ state: rootState, node: current, kind: referenceKind(current) });
            }
          } else if (isThisAccess(root)) {
            const ownerClass = classForMember(current);
            if (ownerClass && ts.isPropertyAccessExpression(current)) {
              const memberSymbol = checker.getSymbolAtLocation(current.name);
              const receiver = ts.isPropertyAccessExpression(current.expression) || ts.isElementAccessExpression(current.expression)
                ? current.expression : undefined;
              const receiverName = receiver && ts.isPropertyAccessExpression(receiver) ? receiver.name.text : undefined;
              const state = (receiverName ? [...states.values()].find(candidate => candidate.owner === ownerClass && candidate.name === receiverName) : undefined)
                ?? (memberSymbol ? states.get(memberSymbol) : undefined)
                ?? [...states.values()].find(candidate => candidate.owner === ownerClass && candidate.name === current.name.text);
              if (state) {
                result.push({ state, node: current, kind: referenceKind(current) });
                seen.add(current);
              }
            }
          }
        }
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return result;
}

function rootExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)
    || ts.isNonNullExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function functionName(node: ts.FunctionLikeDeclaration, index: number): string {
  if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)
    || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) && node.name) return node.name.getText();
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name.text;
  if (ts.isPropertyAssignment(node.parent)) return node.parent.name.getText();
  return `anonymous function ${index + 1}`;
}

function addReferences(
  references: Reference[],
  node: ts.Node,
  checker: ts.TypeChecker,
  states: Map<ts.Symbol, State>,
  source: ts.SourceFile,
): void {
  references.push(...collectReferences(node, checker, states, source));
}

function childStatements(node: ts.Statement): ts.Statement[] {
  const children: ts.Statement[] = [];
  const add = (child: ts.Node | undefined): void => {
    if (!child) return;
    if (ts.isBlock(child)) children.push(...child.statements);
    else if (ts.isStatement(child)) children.push(child);
  };
  if (ts.isBlock(node)) children.push(...node.statements);
  else if (ts.isIfStatement(node)) { add(node.thenStatement); add(node.elseStatement); }
  else if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)
    || ts.isWhileStatement(node) || ts.isDoStatement(node)) add(node.statement);
  else if (ts.isTryStatement(node)) {
    children.push(...node.tryBlock.statements);
    if (node.catchClause) children.push(...node.catchClause.block.statements);
    if (node.finallyBlock) children.push(...node.finallyBlock.statements);
  } else if (ts.isSwitchStatement(node)) {
    for (const clause of node.caseBlock.clauses) children.push(...clause.statements);
  } else if (ts.isLabeledStatement(node) || ts.isWithStatement(node)) add(node.statement);
  return children;
}

function directAwaits(node: ts.Statement): ts.AwaitExpression[] {
  const awaits: ts.AwaitExpression[] = [];
  const visit = (current: ts.Node): void => {
    if (current !== node && isFunctionBoundary(current)) return;
    if (ts.isAwaitExpression(current) && nearestStatement(current) === node) awaits.push(current);
    ts.forEachChild(current, visit);
  };
  visit(node);
  return awaits;
}

function directYield(node: ts.Statement): boolean {
  let found = false;
  const visit = (current: ts.Node): void => {
    if (current !== node && isFunctionBoundary(current)) return;
    if (ts.isYieldExpression(current)) found = true;
    ts.forEachChild(current, visit);
  };
  visit(node);
  return found;
}

function isBranch(node: ts.Statement): boolean {
  return ts.isIfStatement(node) || ts.isSwitchStatement(node) || ts.isConditionalExpression(node)
    || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)
    || ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isTryStatement(node);
}

/** Build conservative source-order segments. Nested functions have their own flows. */
function buildFlow(
  node: ts.FunctionLikeDeclaration,
  index: number,
  checker: ts.TypeChecker,
  states: Map<ts.Symbol, State>,
  source: ts.SourceFile,
  allReferences: Reference[],
): FunctionFlow {
  const flow: FunctionFlow = {
    node,
    label: functionName(node, index),
    entries: new Map(),
    segments: [],
    complete: true,
    hasAwait: false,
  };
  if (!node.body) return flow;

  const processStatement = (statement: ts.Statement): StatementEntry => {
    const entry: StatementEntry = {
      node: statement,
      children: childStatements(statement),
      references: [],
      awaitNodes: directAwaits(statement),
      hasYield: directYield(statement),
      complete: true,
      branch: isBranch(statement),
    };
    if (ts.isBlock(statement)) {
      // Block children are processed independently below.
    } else if (ts.isIfStatement(statement)) addReferences(entry.references, statement.expression, checker, states, source);
    else if (ts.isForStatement(statement)) {
      if (statement.initializer) addReferences(entry.references, statement.initializer, checker, states, source);
      if (statement.condition) addReferences(entry.references, statement.condition, checker, states, source);
      if (statement.incrementor) addReferences(entry.references, statement.incrementor, checker, states, source);
    } else if (ts.isForInStatement(statement) || ts.isForOfStatement(statement)) {
      addReferences(entry.references, statement.initializer, checker, states, source);
      addReferences(entry.references, statement.expression, checker, states, source);
    } else if (ts.isWhileStatement(statement) || ts.isDoStatement(statement)) addReferences(entry.references, statement.expression, checker, states, source);
    else if (ts.isSwitchStatement(statement)) addReferences(entry.references, statement.expression, checker, states, source);
    else if (ts.isTryStatement(statement)) {
      // Try/catch/finally children are independent statements.
    } else addReferences(entry.references, statement, checker, states, source);
    allReferences.push(...entry.references);
    entry.children = entry.children.map(child => {
      const childEntry = processStatement(child);
      entry.complete &&= childEntry.complete;
      return childEntry.node;
    });
    flow.entries.set(statement, entry);
    if (entry.awaitNodes.length) flow.hasAwait = true;
    return entry;
  };

  const roots = ts.isBlock(node.body) ? [...node.body.statements] : [];
  if (!ts.isBlock(node.body)) {
    // Concise arrows are represented by their body expression directly; no
    // synthetic node is needed for locations or source text.
    const references = collectReferences(node.body, checker, states, source);
    allReferences.push(...references);
    const awaits: ts.AwaitExpression[] = [];
    const visit = (current: ts.Node): void => {
      if (ts.isAwaitExpression(current)) awaits.push(current);
      ts.forEachChild(current, visit);
    };
    visit(node.body);
    flow.hasAwait = awaits.length > 0;
    if (awaits.length) {
      const before = references.filter(reference => awaits.some(awaitNode => awaitNode.pos > reference.node.pos));
      const after = references.filter(reference => awaits.some(awaitNode => awaitNode.end < reference.node.pos));
      const boundary: Boundary = { node: awaits[0]!, text: nodeText(source, awaits[0]!) };
      flow.segments.push({ statements: [], references: before, boundary, terminal: false, before: new Set(), after: new Set() });
      flow.segments.push({ statements: [], references: after, terminal: true, before: new Set(), after: new Set() });
    }
    return flow;
  }
  roots.forEach(processStatement);

  // Unknown statements are retained as one atomic segment. This is deliberately
  // conservative: it avoids claiming a proven interleaving when the CFG is unclear.
  const append = (statements: ts.Statement[], terminal = false): void => {
    if (!statements.length && !terminal) return;
    const references = statements.flatMap(statement => flow.entries.get(statement)?.references ?? []);
    flow.segments.push({ statements, references, terminal, before: new Set(), after: new Set() });
  };
  const walk = (statements: ts.Statement[]): void => {
    let pending: ts.Statement[] = [];
    for (const statement of statements) {
      const entry = flow.entries.get(statement);
      if (!entry) { flow.complete = false; continue; }
      if (entry.branch) {
        // A statement containing an await may also contain child statements. Keep
        // its direct references and split at its direct await before descending.
        if (entry.awaitNodes.length) {
          append([...pending, statement]);
          pending = [];
          const awaitNode = entry.awaitNodes[0]!;
          flow.segments.at(-1)!.boundary = { node: awaitNode, text: nodeText(source, awaitNode) };
      flow.segments.at(-1)!.references = flow.segments.at(-1)!.references.filter(reference => reference.node.pos < awaitNode.pos);
        }
        for (const child of entry.children) walk([child]);
        if (entry.awaitNodes.length) pending = [];
        continue;
      }
      if (entry.awaitNodes.length) {
        // Split references inside the statement at the first await. This catches
        // `if (!cache.has(k)) { await ...; cache.set(...) }` and one-line updates.
        const awaitNode = entry.awaitNodes[0]!;
        const before = entry.references.filter(reference => reference.node.pos < awaitNode.pos);
        const after = entry.references.filter(reference => reference.node.pos >= awaitNode.end);
        if (pending.length || before.length) {
          const segment: Segment = { statements: [...pending, statement], references: [...pending.flatMap(item => flow.entries.get(item)?.references ?? []), ...before], boundary: { node: awaitNode, text: nodeText(source, awaitNode) }, terminal: false, before: new Set(), after: new Set() };
          flow.segments.push(segment);
        } else {
          append([statement]);
          flow.segments.at(-1)!.boundary = { node: awaitNode, text: nodeText(source, awaitNode) };
      flow.segments.at(-1)!.references = flow.segments.at(-1)!.references.filter(reference => reference.node.pos < awaitNode.pos);
        }
        pending = [];
        if (after.length) flow.segments.push({ statements: [statement], references: after, terminal: false, before: new Set(), after: new Set() });
        for (const child of entry.children) walk([child]);
      } else {
        pending.push(statement);
        if (entry.children.length) {
          append(pending);
          pending = [];
          walk(entry.children);
        }
        if (entry.hasYield) {
          append(pending);
          pending = [];
          flow.complete = false;
        }
      }
    }
    append(pending, true);
  };
  walk(roots);
  flow.segments = flow.segments.filter((segment, index) => segment.references.length > 0 || segment.boundary || segment.statements.length > 0 || index === flow.segments.length - 1);
  return flow;
}

export function buildModel(source: ts.SourceFile): Model {
  const host: ts.CompilerHost = {
    ...ts.createCompilerHost({ allowJs: true, checkJs: false, noEmit: true }),
    getSourceFile: fileName => fileName === source.fileName ? source : undefined,
    fileExists: fileName => fileName === source.fileName,
    readFile: fileName => fileName === source.fileName ? source.text : undefined,
  };
  const program = ts.createProgram([source.fileName], { allowJs: true, checkJs: false, noEmit: true, noResolve: true }, host);
  const checker = program.getTypeChecker();
  const states = new Map<ts.Symbol, State>();
  const allReferences: Reference[] = [];

  const declare = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const statement = node.parent.parent;
      const isModule = ts.isVariableStatement(statement) && ts.isSourceFile(statement.parent);
      if (isModule) addState(states, checker, node.name, node, source, 'module', node.initializer);
    }
    if (ts.isPropertyDeclaration(node)) {
      const owner = node.parent;
      if (ts.isClassDeclaration(owner) || ts.isClassExpression(owner)) {
        addState(states, checker, node.name, node, owner, isStaticMember(node) ? 'static' : 'instance', node.initializer);
      }
    }
    ts.forEachChild(node, declare);
  };
  declare(source);

  // Resolve `this.member` by symbol and also handle declaration-only/incomplete JS
  // where the checker has no symbol by using the class/member name as a fallback.
  const flows: FunctionFlow[] = [];
  let index = 0;
  const visitFunctions = (node: ts.Node): void => {
    if (isFunctionBoundary(node)) {
      flows.push(buildFlow(node, index++, checker, states, source, allReferences));
    }
    ts.forEachChild(node, visitFunctions);
  };
  visitFunctions(source);

  return { source, states, flows, references: allReferences };
}

export function stateDescription(state: State): string {
  return state.kind === 'module' ? `module state ${state.name}` : `${state.kind} class state ${state.name}`;
}
