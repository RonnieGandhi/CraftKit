import ts from 'typescript';
import { finding, report } from '@craftkit/core';
import type { Finding, RiskReport, Severity } from '@craftkit/core';

/** File types which the TypeScript parser can analyze without transpiling them. */
export const supportedSourceExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'] as const;

type ExternalKind = 'network' | 'database' | 'message' | 'external';
type Effect = 'read' | 'write' | 'unknown';

interface CallSite {
  node: ts.CallExpression;
  name: string;
  property: string;
  kind: ExternalKind;
  effect: Effect;
  promiseLike: boolean;
}

const networkNames = /(?:^|\.)(?:fetch|axios|got|ky|superagent|undici|request)(?:\.|$)/i;
const networkClient = /(?:^|\.)(?:https?|httpClient|apiClient|api|client)(?:\.|$)/i;
const databaseClient = /(?:^|\.)(?:db|database|pool|connection|prisma|knex|mongoose|supabase|collection|redis|cache|repository|repo|model)(?:\.|$)/i;
const messageClient = /(?:^|\.)(?:queue|publisher|producer|kafka|rabbit|channel|topic|sns|sqs|pubsub|bus|broker|mailer|email|notifications?|stripe|payments?|billing)(?:\.|$)/i;
const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'request']);
const databaseMethods = new Set(['query', 'execute', 'insert', 'update', 'upsert', 'delete', 'deleteMany', 'updateMany', 'create', 'createMany', 'save', 'find', 'findOne', 'findMany', 'findUnique', 'connect', 'disconnect', 'commit', 'rollback']);
const writeMethods = new Set(['post', 'put', 'patch', 'delete', 'send', 'publish', 'emit', 'enqueue', 'push', 'produce', 'dispatch', 'create', 'insert', 'update', 'upsert', 'save', 'charge', 'capture', 'pay', 'refund', 'purchase', 'transfer', 'write', 'set', 'remove']);
const nonIdempotentMethods = new Set(['post', 'send', 'publish', 'emit', 'enqueue', 'push', 'produce', 'dispatch', 'create', 'insert', 'charge', 'capture', 'pay', 'refund', 'purchase', 'transfer']);
const knownExternalModules = /^(?:node:)?(?:https?|fetch|undici|axios|node-fetch|got|ky|superagent|pg|mysql2?|mongodb|mongoose|redis|ioredis|knex|kafkajs|amqplib|nodemailer|stripe|firebase)(?:\/|$)|^@(?:aws-sdk|prisma|google-cloud|supabase|sendgrid|azure)\//i;

function scriptKind(filename: string): ts.ScriptKind {
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  switch (extension) {
    case '.tsx': return ts.ScriptKind.TSX;
    case '.jsx': return ts.ScriptKind.JSX;
    case '.js':
    case '.mjs':
    case '.cjs': return ts.ScriptKind.JS;
    default: return ts.ScriptKind.TS;
  }
}

function propertyName(expression: ts.Expression): string {
  if (ts.isIdentifier(expression) || ts.isPrivateIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression)) return expression.argumentExpression.text;
  return '';
}

function fullCallName(call: ts.CallExpression): string {
  const name = call.expression.getText(call.getSourceFile());
  return name.length <= 160 ? name : propertyName(call.expression);
}

function importedExternalAliases(source: ts.SourceFile): Set<string> {
  const aliases = new Set<string>();
  const addModule = (module: ts.Expression | undefined, names: Iterable<string>): void => {
    if (!module || !ts.isStringLiteralLike(module) || !knownExternalModules.test(module.text)) return;
    for (const name of names) aliases.add(name);
  };
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const names: string[] = [];
      const clause = statement.importClause;
      if (clause?.name) names.push(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) names.push(clause.namedBindings.name.text);
        else for (const element of clause.namedBindings.elements) names.push(element.name.text);
      }
      addModule(statement.moduleSpecifier, names);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer || !ts.isCallExpression(declaration.initializer)) continue;
        const call = declaration.initializer;
        if (ts.isIdentifier(call.expression) && call.expression.text === 'require') addModule(call.arguments[0], [declaration.name.text]);
      }
    }
  }
  return aliases;
}

function rootName(expression: ts.Expression): string {
  let current = expression;
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isNonNullExpression(current) || ts.isParenthesizedExpression(current)) {
    if (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) current = current.expression;
    else current = current.expression;
  }
  if (current.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (ts.isIdentifier(current)) return current.text;
  return '';
}

function classifyCall(call: ts.CallExpression, aliases: Set<string>): CallSite | undefined {
  const name = fullCallName(call);
  const property = propertyName(call.expression);
  // Promise-chain methods are analyzed separately; their receiver call is visited independently.
  if (property === 'then' || property === 'catch' || property === 'finally') return undefined;
  const root = ts.isPropertyAccessExpression(call.expression) || ts.isElementAccessExpression(call.expression)
    ? rootName(call.expression.expression)
    : ts.isIdentifier(call.expression) ? call.expression.text : '';
  const alias = aliases.has(root) || aliases.has(property);
  const network = networkNames.test(name) || alias && /fetch|axios|http|request|got|ky/i.test(`${root}.${property}`)
    || networkClient.test(name) && httpMethods.has(property)
    || /(?:^|\.)(?:https?)\.(?:get|request)$/.test(name);
  const database = databaseClient.test(name) && databaseMethods.has(property)
    || alias && databaseMethods.has(property);
  const message = messageClient.test(name) && (writeMethods.has(property) || databaseMethods.has(property))
    || alias && /stripe|mailer|queue|publish|kafka|sns|sqs|sendgrid/i.test(`${root}.${property}`);
  // Local names are considered only for side-effect retry analysis, not as generic external calls.
  if (!network && !database && !message) return undefined;
  const kind: ExternalKind = network ? 'network' : database ? 'database' : message ? 'message' : 'external';
  const effect: Effect = writeMethods.has(property) ? 'write' : httpMethods.has(property) || /^(?:find|read|list|query|get)/.test(property) ? 'read' : 'unknown';
  return { node: call, name, property, kind, effect, promiseLike: kind !== 'external' };
}

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current)) current = current.expression;
  return current;
}

function rejectionHandler(call: ts.CallExpression): { handled: boolean; handler?: ts.Node; loggingOnly: boolean } {
  const property = propertyName(call.expression);
  if (property !== 'catch') return { handled: false, loggingOnly: false };
  const handler = call.arguments[0];
  if (!handler) return { handled: false, loggingOnly: false };
  if (ts.isIdentifier(handler) || ts.isPropertyAccessExpression(handler)) {
    return { handled: true, handler, loggingOnly: /(?:^|\.)(?:console|logger|log)\./.test(handler.getText()) };
  }
  if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return { handled: true, handler, loggingOnly: false };
  const body = handler.body;
  if (ts.isBlock(body)) return { handled: true, handler, loggingOnly: body.statements.length > 0 && body.statements.every(isLoggingOrReturnStatement) };
  return { handled: true, handler, loggingOnly: isLoggingCall(body) };
}

function propagatedOrObserved(call: ts.CallExpression): { observed: boolean; ignored: boolean; rejection?: ts.CallExpression } {
  let current: ts.Node = call;
  let parent = current.parent;
  let ignored = false;
  while (parent) {
    if (ts.isVoidExpression(parent)) ignored = true;
    if (ts.isAwaitExpression(parent) || ts.isReturnStatement(parent)) return { observed: true, ignored };
    if (ts.isArrowFunction(parent) && !ts.isBlock(parent.body)) return { observed: true, ignored };
    if (ts.isCallExpression(parent)) {
      const parentProperty = propertyName(parent.expression);
      if (parentProperty === 'then') {
        const success = parent.arguments[0];
        const failure = parent.arguments[1];
        if (success === current || ts.isPropertyAccessExpression(current) && current.parent === success) {
          // A fulfillment callback returns normally on success but creates a new rejected promise on failure.
          if (success && ts.isFunctionLike(success)) return { observed: false, ignored };
        }
        if (failure === current) return { observed: true, ignored };
      }
      const rejection = rejectionHandler(parent);
      if (rejection.handled) return { observed: true, ignored, rejection: parent };
      // Only chain/aggregation methods which receive the current promise carry its rejection downstream.
      if (parentProperty !== 'then' && parentProperty !== 'catch' && parentProperty !== 'finally'
        && !/^(?:all|allSettled|race|any)$/.test(parentProperty)) return { observed: true, ignored };
    }
    if (ts.isExpressionStatement(parent) || ts.isSourceFile(parent)) return { observed: false, ignored };
    if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isBinaryExpression(parent)) return { observed: true, ignored };
    if (ts.isConditionalExpression(parent)) {
      // A condition only observes settlement, not rejection; values returned by branches may propagate it.
      if (parent.condition === current) return { observed: false, ignored };
    }
    if (ts.isFunctionLike(parent)) return { observed: false, ignored };
    current = parent;
    parent = current.parent;
  }
  return { observed: false, ignored };
}

function isLoggingCall(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const text = node.expression.getText();
  return /(?:^|\.)(?:console|logger|log)\.|^(?:log|debug|info|warn|error)$/.test(text);
}

function isLoggingOrReturnStatement(statement: ts.Statement): boolean {
  if (ts.isEmptyStatement(statement)) return true;
  if (ts.isExpressionStatement(statement)) return isLoggingCall(statement.expression);
  return false;
}

function meaningfulCatchStatements(clause: ts.CatchClause): ts.Statement[] {
  return clause.block.statements.filter(statement => !ts.isEmptyStatement(statement));
}

function hasExplicitFallback(clause: ts.CatchClause): boolean {
  let fallback = false;
  const visit = (node: ts.Node | undefined): void => {
    if (!node) return;
    if (ts.isReturnStatement(node) && node.expression) fallback = true;
    if (ts.isThrowStatement(node)) fallback = true;
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(clause.block, visit);
  return fallback;
}

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function endLineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
}

function evidenceOf(sourceText: string, source: ts.SourceFile, node: ts.Node): string {
  const line = lineOf(source, node);
  return (sourceText.split(/\r?\n/)[line - 1] ?? node.getText(source)).trim().slice(0, 240);
}

function optionsObject(call: ts.CallExpression): ts.ObjectLiteralExpression | undefined {
  const property = propertyName(call.expression);
  const candidates = /^(?:post|put|patch)$/i.test(property) ? call.arguments.slice(2) : call.arguments.slice(1);
  for (const argument of candidates) {
    const value = unwrap(argument);
    if (ts.isObjectLiteralExpression(value)) return value;
  }
  const first = call.arguments[0] ? unwrap(call.arguments[0]) : undefined;
  return first && ts.isObjectLiteralExpression(first) ? first : undefined;
}

function hasTimeoutOption(call: ts.CallExpression): boolean {
  const options = optionsObject(call);
  if (options) {
    for (const property of options.properties) {
      const name = ts.isPropertyAssignment(property) || ts.isMethodDeclaration(property) || ts.isShorthandPropertyAssignment(property)
        ? property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? property.name.text : ''
        : ts.isSpreadAssignment(property) ? property.expression.getText() : '';
      if (/^(?:timeout|signal|abortSignal)$/.test(name) || /timeout|signal|abort/i.test(name)) return true;
    }
  }
  let parent: ts.Node = call.parent;
  while (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || ts.isCallExpression(parent)) {
    if (ts.isCallExpression(parent) && /^(?:setTimeout|timeout)$/.test(propertyName(parent.expression))) return true;
    if (!parent.parent) break;
    parent = parent.parent;
  }
  return false;
}

function containsNode(root: ts.Node, predicate: (node: ts.Node) => boolean, enterFunctions = true): boolean {
  let found = false;
  const visit = (node: ts.Node | undefined): void => {
    if (!node) return;
    if (found) return;
    if (predicate(node)) { found = true; return; }
    if (!enterFunctions && node !== root && ts.isFunctionLike(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function functionIsLoggingOnly(handler: ts.Node): boolean {
  if ((ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) && !ts.isBlock(handler.body)) {
    return isLoggingCall(handler.body);
  }
  if (!(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) || !ts.isBlock(handler.body)) return false;
  return handler.body.statements.length === 0 || handler.body.statements.every(isLoggingOrReturnStatement);
}

function crashExitStatus(handler: ts.Node): number | undefined {
  if (!(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) return undefined;
  let status: number | undefined;
  const visit = (node: ts.Node | undefined): void => {
    if (!node) return;
    if (node !== handler.body && ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === 'process' && node.expression.name.text === 'exit') {
      const argument = node.arguments[0];
      status = argument && ts.isNumericLiteral(argument) ? Number(argument.text) : 0;
    }
    ts.forEachChild(node, visit);
  };
  visit(handler.body);
  return status;
}

function isNonIdempotentName(name: string): boolean {
  return nonIdempotentMethods.has(name) || /^(?:publish|send|emit|enqueue|push|produce|dispatch|create|insert|charge|capture|pay|refund|purchase|transfer)[A-Z_]/.test(name);
}

function nonIdempotentOperation(site: CallSite | undefined, name: string): boolean {
  if (!site) {
    const property = name.split('.').at(-1) ?? name;
    return isNonIdempotentName(property) && /publish|queue|payment|charge|stripe|create|order|mail|send|billing|enqueue|dispatch|transfer|refund/i.test(name);
  }
  return isNonIdempotentName(site.property) || site.effect === 'write' && /payment|charge|stripe|publish|queue|billing/i.test(site.name);
}

function loopBound(loop: ts.ForStatement | ts.WhileStatement | ts.DoStatement | ts.ForOfStatement | ts.ForInStatement): { bounded: boolean; maximum?: number } {
  if (ts.isForStatement(loop)) {
    const condition = loop.condition?.getText() ?? '';
    const match = /(?:<|<=)\s*(\d+)/.exec(condition);
    if (match) return { bounded: true, maximum: Number(match[1]) + (condition.includes('<=') ? 1 : 0) };
    return { bounded: Boolean(loop.condition) };
  }
  if (ts.isForOfStatement(loop) || ts.isForInStatement(loop)) return { bounded: true };
  const condition = loop.expression;
  if (condition.kind === ts.SyntaxKind.TrueKeyword) return { bounded: false };
  const match = /(?:<|<=)\s*(\d+)/.exec(condition.getText());
  if (match) return { bounded: true, maximum: Number(match[1]) + (condition.getText().includes('<=') ? 1 : 0) };
  return { bounded: false };
}

function operationSites(root: ts.Node, aliases: Set<string>): Array<{ call: ts.CallExpression; site: CallSite | undefined }> {
  const calls: Array<{ call: ts.CallExpression; site: CallSite | undefined }> = [];
  const visit = (node: ts.Node | undefined): void => {
    if (!node) return;
    if (ts.isCallExpression(node)) calls.push({ call: node, site: classifyCall(node, aliases) });
    ts.forEachChild(node, visit);
  };
  visit(root);
  return calls;
}

function retryCatch(loop: ts.IterationStatement): ts.CatchClause | undefined {
  let result: ts.CatchClause | undefined;
  const visit = (node: ts.Node | undefined): void => {
    if (!node || result || node !== loop && ts.isFunctionLike(node)) return;
    if (ts.isCatchClause(node)) { result = node; return; }
    ts.forEachChild(node, visit);
  };
  visit(loop.statement);
  return result;
}

function hasConditionalRetry(clause: ts.CatchClause | undefined): boolean {
  return Boolean(clause && containsNode(clause, node => ts.isIfStatement(node) && /status|response|429|5\d\d|timeout|ECONN|ETIMEDOUT|rate.?limit|transient|retryable/i.test(node.expression.getText())));
}

function retryDelay(loop: ts.ForStatement | ts.WhileStatement | ts.DoStatement | ts.ForOfStatement | ts.ForInStatement): boolean {
  return containsNode(loop.statement, node => ts.isCallExpression(node) && /(?:^|\.)(?:sleep|delay|backoff|setTimeout)$/i.test(fullCallName(node)));
}

/** Analyze one TypeScript or JavaScript source file without executing it or resolving its dependencies. */
export function analyzeFailures(source: string, filename: string): RiskReport {
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  if (!(supportedSourceExtensions as readonly string[]).includes(extension)) {
    return report('failure-finder', [], [`Unsupported source file: ${filename}. Supported extensions: ${supportedSourceExtensions.join(', ')}.`], 'No supported source was analyzed.');
  }

  const parseErrors: ts.Diagnostic[] = [];
  const sourceFile = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind(filename));
  // TypeScript's public SourceFile type omits parseDiagnostics; the internal shape is stable across supported releases.
  const parsed = sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] };
  parseErrors.push(...(parsed.parseDiagnostics ?? []));
  const limitations = parseErrors.map(diagnostic => {
    const position = diagnostic.start === undefined ? '' : `:${sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line + 1}`;
    return `${filename}${position}: TypeScript parse error: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')} Analysis may be incomplete.`;
  });
  const findings: Finding[] = [];
  const aliases = importedExternalAliases(sourceFile);
  const findingKeys = new Set<string>();
  const add = (id: string, title: string, severity: Severity, confidence: NonNullable<Finding['confidence']>, node: ts.Node, message: string, suggestion: string): void => {
    const key = `${id}:${node.getStart(sourceFile)}:${node.getEnd()}`;
    if (findingKeys.has(key)) return;
    findingKeys.add(key);
    findings.push(finding({
      id, title, severity, confidence, message, suggestion,
      evidence: evidenceOf(source, sourceFile, node),
      location: { file: filename, line: lineOf(sourceFile, node), endLine: endLineOf(sourceFile, node) },
    }));
  };

  const inspectCatch = (clause: ts.CatchClause): void => {
    const statements = meaningfulCatchStatements(clause);
    if (statements.length === 0) {
      add('failure-finder.catch-swallowed', 'Catch block silently discards failure', 'high', 'confirmed', clause,
        'This catch suppresses the error without returning an explicit fallback or propagating it.',
        'Rethrow the error (preserving it as the cause), or return a documented fallback appropriate to this operation.');
    } else if (statements.every(isLoggingOrReturnStatement) && !hasExplicitFallback(clause)) {
      add('failure-finder.catch-log-only', 'Catch block logs but does not handle failure', 'high', 'confirmed', clause,
        'Logging resolves the exceptional path without a fallback and prevents callers from observing the failure.',
        'Log with useful context and rethrow, or return an explicit, type-safe fallback if degraded behavior is intended.');
    }
  };

  const inspectCatchCallback = (call: ts.CallExpression): void => {
    const result = rejectionHandler(call);
    if (!result.handler || !result.loggingOnly) return;
    add('failure-finder.catch-log-only', 'Promise rejection handler only logs failure', 'high', 'confirmed', call,
      'This rejection handler consumes the rejection and converts the promise to a fulfilled undefined result.',
      'Return a deliberate fallback from the handler, or rethrow the error so downstream callers can handle it.');
  };

  const visit = (node: ts.Node | undefined): void => {
    if (!node) return;
    if (ts.isCatchClause(node)) inspectCatch(node);
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Promise' && node.arguments?.[0]) {
      const executor = node.arguments[0];
      if ((ts.isArrowFunction(executor) || ts.isFunctionExpression(executor)) && executor.parameters.length < 2) {
        add('failure-finder.promise-no-reject', 'Promise executor cannot reject', 'medium', 'confirmed', node,
          'The executor omits its reject parameter, so failures inside asynchronous callbacks may never settle this promise.',
          'Accept and call reject for failures, or replace the manual wrapper with an async function or promisified API.');
      }
    }

    if (ts.isCallExpression(node)) {
      inspectCatchCallback(node);
      const site = classifyCall(node, aliases);
      const property = propertyName(node.expression);
      if ((property === 'on' || property === 'once' || property === 'addListener') && /^process\./.test(fullCallName(node))) {
        const event = node.arguments[0];
        const handler = node.arguments[1];
        if (event && ts.isStringLiteralLike(event) && (event.text === 'uncaughtException' || event.text === 'unhandledRejection') && handler) {
          const exit = crashExitStatus(handler);
          if (exit === 0) {
            add('failure-finder.crash-handler-success-exit', 'Crash handler reports a successful exit', 'high', 'confirmed', node,
              `The ${event.text} handler exits with status zero, making a fatal failure look successful.`,
              'Exit nonzero after bounded cleanup, or propagate the failure to the application lifecycle supervisor.');
          } else if (exit === undefined && functionIsLoggingOnly(handler)) {
            add('failure-finder.crash-handler-swallows', 'Process crash handler leaves failures unhandled', 'high', 'confirmed', node,
              `The ${event.text} handler only logs or does nothing; the process may continue in an unsafe state.`,
              event.text === 'uncaughtException'
                ? 'Perform only bounded cleanup and exit nonzero; do not resume normal work after an uncaught exception.'
                : 'Route rejection failures into application error handling and a deliberate shutdown policy rather than only logging them.');
          }
        }
      }

      if (site) {
        const observed = propagatedOrObserved(node);
        if (!observed.observed && site.promiseLike) {
          add('failure-finder.unhandled-promise', 'External promise has no rejection path', 'high', site.kind === 'external' ? 'potential' : 'confirmed', node,
            `${site.name} is neither awaited/returned nor given a rejection handler; a failure can become an unhandled rejection.`,
            'Await or return the promise and handle it at an appropriate boundary; add a rejection handler only if it provides real recovery.');
        }
        if (site.kind === 'network' && !hasTimeoutOption(node)) {
          add('failure-finder.network-timeout', 'Network call has no visible timeout or abort signal', 'medium', 'potential', node,
            `${site.name} has no timeout, AbortSignal, or chained timeout configured at this call site. Client defaults cannot be verified statically.`,
            'Use an explicit bounded timeout or AbortController/AbortSignal, and propagate cancellation to the caller.');
        }
      }

      if (/^Promise\.all$/.test(fullCallName(node))) {
        const argument = node.arguments[0] ? unwrap(node.arguments[0]) : undefined;
        if (argument && ts.isArrayLiteralExpression(argument)) {
          const calls = argument.elements.flatMap(element => operationSites(element, aliases));
          const writes = calls.filter(({ call, site: nested }) => nonIdempotentOperation(nested, fullCallName(call)));
          if (writes.length > 0 && calls.length > 1) {
            add('failure-finder.promise-all-partial', 'Promise.all can leave partial side effects', 'high', 'potential', node,
              'Promise.all rejects on the first failure while other writes continue, and earlier writes are not rolled back.',
              'Use a transaction where possible; otherwise model each outcome, add idempotency/compensation, and use allSettled when cleanup must observe every attempt.');
          }
        } else if (argument && ts.isCallExpression(argument) && propertyName(argument.expression) === 'map') {
          const mapper = argument.arguments[0];
          if (mapper && operationSites(mapper, aliases).some(({ call, site: nested }) => nonIdempotentOperation(nested, fullCallName(call)))) {
            add('failure-finder.promise-all-partial', 'Mapped Promise.all can leave partial side effects', 'high', 'potential', node,
              'A rejected item does not stop or roll back side effects already started for other items.',
              'Bound concurrency, make each operation idempotent, and collect per-item outcomes for compensation or reconciliation.');
          }
        }
      }

      if (/^Promise\.allSettled$/.test(fullCallName(node))) {
        const observed = propagatedOrObserved(node);
        if (!observed.observed) {
          add('failure-finder.settled-results-discarded', 'Promise.allSettled results are discarded', 'medium', 'confirmed', node,
            'allSettled deliberately converts rejections into result objects; ignoring those objects hides individual failures.',
            'Inspect every settled result, propagate or remediate rejected outcomes, and report partial success explicitly.');
        }
      }

      if (property === 'then') {
        const observed = propagatedOrObserved(node);
        if (!observed.observed) {
          const failure = node.arguments[1];
          add('failure-finder.then-no-rejection', failure ? 'Detached then failure handler consumes rejection' : 'Detached promise chain has no rejection handler', 'high', 'confirmed', node,
            failure
              ? 'The fulfillment callback can reject, and a second-argument failure handler does not catch that new rejection.'
              : 'This then chain handles fulfillment but its rejection is not observed.',
            'Await/return the chain or attach a terminal rejection handler that recovers or propagates the failure.');
        }
      }

      if (/^(?:retry|pRetry|backoff)$/.test(property) || /(?:^|\.)retry$/.test(fullCallName(node))) {
        const operations = operationSites(node, aliases).filter(item => item.call !== node);
        if (operations.some(({ call, site: nested }) => nonIdempotentOperation(nested, fullCallName(call)))) {
          add('failure-finder.retry-non-idempotent', 'Retry wrapper repeats a non-idempotent operation', 'high', 'potential', node,
            'Retrying publish, payment, or create work can duplicate externally visible effects even when attempts are bounded.',
            'Require an idempotency/deduplication key and reconcile ambiguous outcomes before retrying; do not add blanket retries.');
        }
      }
    }

    if (ts.isForStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const clause = retryCatch(node);
      if (clause) {
        const operations = operationSites(node.statement, aliases);
        const dangerous = operations.some(({ call, site }) => nonIdempotentOperation(site, fullCallName(call)));
        const bound = loopBound(node);
        if (dangerous) {
          add('failure-finder.retry-non-idempotent', 'Retry loop repeats a non-idempotent operation', 'high', 'potential', node,
            `The loop can repeat publish/payment/create work ${bound.bounded ? 'across attempts' : 'without a bounded attempt count'}, risking duplicate effects.`,
            'Use idempotency keys and durable deduplication, inspect ambiguous outcomes, and reconcile instead of blindly repeating the operation.');
        } else if (!bound.bounded || (bound.maximum ?? 0) > 10) {
          add('failure-finder.retry-unbounded', 'Retry loop is not safely bounded', 'high', 'confirmed', node,
            'The failure path can continue without a small, explicit maximum attempt count.',
            'Set a small attempt budget, retry only transient failures, stop on cancellation, and preserve the final error.');
        } else if (!retryDelay(node)) {
          add('failure-finder.retry-tight-loop', 'Retry loop has no visible backoff', 'medium', 'potential', node,
            'Failures are retried immediately, which can amplify load during an outage.',
            hasConditionalRetry(clause)
              ? 'Add bounded exponential backoff with jitter for the transient cases already selected; keep the existing attempt limit.'
              : 'Retry only classified transient failures and add bounded exponential backoff with jitter; do not retry permanent errors.');
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  findings.sort((left, right) => (left.location?.line ?? 0) - (right.location?.line ?? 0) || left.id.localeCompare(right.id));
  const summary = `${findings.length} failure-handling finding${findings.length === 1 ? '' : 's'} in ${filename}. Static analysis; absence of findings is not proof of safety.`;
  return report('failure-finder', findings, limitations, summary);
}
