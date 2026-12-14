import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** A file in the dependency graph. All paths are relative to the analysis root. */
export interface BlastRadiusNode {
  /** Normalized, root-relative path using `/` separators. */
  id: string;
  /** Whether this file is directly or indirectly affected by the target. */
  affected: boolean;
  /** Whether the target was found (only meaningful for the target node). */
  exists: boolean;
  /** Whether this node is the requested target. */
  target: boolean;
}

/** A resolved import or re-export. `from` depends on `to`. */
export interface BlastRadiusEdge {
  from: string;
  to: string;
  /** All module specifiers which produced this edge. */
  specifiers: string[];
  /** Syntax used by the dependency. */
  kinds: Array<'import' | 'export' | 'require' | 'import-type' | 'export-type' | 'require-type'>;
  /** True when every specifier on this edge is type-only. */
  typeOnly: boolean;
}

export interface BlastRadiusGraph {
  version: '1.0';
  /** The requested target, or null when no file matched it. */
  target: string | null;
  /** Sorted graph nodes. Includes the target even when it does not exist. */
  nodes: BlastRadiusNode[];
  /** Sorted, resolved edges. Unresolved/external specifiers are in `unresolved`. */
  edges: BlastRadiusEdge[];
  /** Target plus all transitive dependents, sorted by normalized path. */
  affected: string[];
  /** Direct dependents of the target, sorted by normalized path. */
  directDependents: string[];
  /** Direct dependencies of the target, sorted by normalized path. */
  dependencies: string[];
  /** Unresolved or external literal module specifiers, sorted for reproducibility. */
  unresolved: Array<{ file: string; specifier: string; kinds: BlastRadiusEdge['kinds'] }>;
}

/** Options are intentionally small; normal analysis needs only a root and target. */
export interface AnalyzeBlastRadiusOptions {
  /** Include declaration files when resolving explicit declaration-file imports. */
  includeDeclarations?: boolean;
  /** Maximum number of source files to read. Defaults to 10,000. */
  maxFiles?: number;
}

interface SourceFileEntry {
  path: string;
  source: ts.SourceFile;
}

interface MutableEdge {
  from: string;
  to: string;
  specifiers: Set<string>;
  kinds: Set<BlastRadiusEdge['kinds'][number]>;
}

const SCRIPT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.d.ts', '.d.mts', '.d.cts'] as const;
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'] as const;
const IGNORED_DIRECTORIES = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.nuxt', '.turbo']);

function normalizePath(file: string): string {
  return file.split(path.sep).join('/').replace(/^\.\//, '');
}

function relativeFile(root: string, file: string): string {
  return normalizePath(path.relative(root, file));
}

function isScriptFile(file: string): boolean {
  return SCRIPT_EXTENSIONS.some(extension => file.endsWith(extension));
}

function isDeclarationFile(file: string): boolean {
  return file.endsWith('.d.ts') || file.endsWith('.d.mts') || file.endsWith('.d.cts');
}

/** Walk the filesystem without following directory symlinks or depending on readdir order. */
function discoverFiles(root: string, maxFiles: number): string[] {
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (!directory) break;
    const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (!entry) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) pending.push(absolute);
      } else if (entry.isFile() && isScriptFile(absolute)) {
        files.push(absolute);
        if (files.length > maxFiles) throw new Error(`Source file limit exceeded (${maxFiles}).`);
      }
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

function compilerOptions(root: string): ts.CompilerOptions {
  let options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    baseUrl: root,
    skipLibCheck: true,
  };
  const configPath = ts.findConfigFile(root, file => ts.sys.fileExists(file), 'tsconfig.json');
  if (configPath) {
    const read = ts.readConfigFile(configPath, file => ts.sys.readFile(file));
    if (!read.error) {
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath), undefined, configPath);
      // Analysis must not write build artifacts and must include JavaScript even if the project does not typecheck it.
      options = { ...parsed.options, allowJs: true, noEmit: true, composite: false, incremental: false, declaration: false, declarationMap: false, sourceMap: false };
    }
  }
  return options;
}


function addDependency(
  dependencies: Map<string, Map<string, MutableEdge>>,
  unresolved: Map<string, Map<string, Set<BlastRadiusEdge['kinds'][number]>>>,
  from: string,
  specifier: string,
  kind: BlastRadiusEdge['kinds'][number],
  resolved: string | undefined,
): void {
  if (resolved) {
    let byTarget = dependencies.get(from);
    if (!byTarget) { byTarget = new Map(); dependencies.set(from, byTarget); }
    let edge = byTarget.get(resolved);
    if (!edge) { edge = { from, to: resolved, specifiers: new Set(), kinds: new Set() }; byTarget.set(resolved, edge); }
    edge.specifiers.add(specifier);
    edge.kinds.add(kind);
  } else {
    let bySpecifier = unresolved.get(from);
    if (!bySpecifier) { bySpecifier = new Map(); unresolved.set(from, bySpecifier); }
    let kinds = bySpecifier.get(specifier);
    if (!kinds) { kinds = new Set(); bySpecifier.set(specifier, kinds); }
    kinds.add(kind);
  }
}

function extractDependencies(
  entry: SourceFileEntry,
  root: string,
  options: ts.CompilerOptions,
  knownFiles: Set<string>,
  dependencies: Map<string, Map<string, MutableEdge>>,
  unresolved: Map<string, Map<string, Set<BlastRadiusEdge['kinds'][number]>>>,
): void {
  const visit = (node: ts.Node): void => {
    let specifier: string | undefined;
    let kind: BlastRadiusEdge['kinds'][number] | undefined;
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      specifier = node.moduleSpecifier.text;
      kind = node.importClause?.isTypeOnly ? 'import-type' : 'import';
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      specifier = node.moduleSpecifier.text;
      // A per-specifier `type` modifier does not make the entire export declaration type-only.
      // For example, `export { type T, value }` also has a runtime dependency.
      kind = node.isTypeOnly ? 'export-type' : 'export';
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && node.moduleReference.expression && ts.isStringLiteralLike(node.moduleReference.expression)) {
      specifier = node.moduleReference.expression.text;
      kind = node.isTypeOnly ? 'require-type' : 'require';
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
      const [argument] = node.arguments;
      if (argument && ts.isStringLiteralLike(argument)) { specifier = argument.text; kind = 'import'; }
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require' && node.arguments.length > 0) {
      const [argument] = node.arguments;
      if (argument && ts.isStringLiteralLike(argument)) { specifier = argument.text; kind = 'require'; }
    }
    if (specifier !== undefined && kind !== undefined) {
      const result = ts.resolveModuleName(specifier, entry.path, options, ts.sys).resolvedModule;
      let resolved = result?.resolvedFileName;
      if (resolved) {
        resolved = path.resolve(resolved);
        const relative = relativeFile(root, resolved);
        if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) || !knownFiles.has(relative)) resolved = undefined;
        else resolved = relative;
      }
      addDependency(dependencies, unresolved, relativeFile(root, entry.path), specifier, kind, resolved);
    }
    ts.forEachChild(node, visit);
  };
  visit(entry.source);
}

function targetCandidates(root: string, target: string): string[] {
  const absolute = path.resolve(root, target);
  const relative = relativeFile(root, absolute);
  if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) return [];
  const candidates = new Set<string>();
  if (isScriptFile(absolute)) candidates.add(absolute);
  else {
    for (const extension of SOURCE_EXTENSIONS) candidates.add(`${absolute}${extension}`);
    for (const extension of SOURCE_EXTENSIONS) candidates.add(path.join(absolute, `index${extension}`));
  }
  return [...candidates].map(file => relativeFile(root, file)).sort();
}

function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/**
 * Build a deterministic dependency graph and return the target's transitive dependents.
 *
 * The target and every affected dependent are included in `affected`; dependencies of
 * dependents are not affected merely because they share a dependency with the target.
 * Only files below `root` are analyzed. Directory symlinks are not followed.
 */
export function analyzeBlastRadius(root: string, target: string, options: AnalyzeBlastRadiusOptions = {}): BlastRadiusGraph {
  const absoluteRoot = path.resolve(root);
  const rootStat = fs.statSync(absoluteRoot, { throwIfNoEntry: false });
  if (!rootStat?.isDirectory()) throw new Error(`Analysis root is not a directory: ${root}`);
  const maxFiles = options.maxFiles ?? 10_000;
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new Error('maxFiles must be a positive safe integer.');
  const discovered = discoverFiles(absoluteRoot, maxFiles).filter(file => options.includeDeclarations || !isDeclarationFile(file));
  const files = discovered.map(file => relativeFile(absoluteRoot, file)).filter(file => file !== '..' && !file.startsWith('../') && !path.isAbsolute(file));
  const knownFiles = new Set(files);
  const candidates = targetCandidates(absoluteRoot, target).filter(file => knownFiles.has(file));
  const resolvedTarget = candidates[0] ?? null;
  const requestedTarget = path.resolve(absoluteRoot, target);
  const requestedRelative = relativeFile(absoluteRoot, requestedTarget);
  const targetId = resolvedTarget ?? (requestedRelative === '..' || requestedRelative.startsWith('../') || path.isAbsolute(requestedRelative) ? normalizePath(target) : requestedRelative);
  const compiler = compilerOptions(absoluteRoot);
  const dependencies = new Map<string, Map<string, MutableEdge>>();
  const unresolved = new Map<string, Map<string, Set<BlastRadiusEdge['kinds'][number]>>>();
  for (const file of files) {
    const absolute = path.resolve(absoluteRoot, file);
    const source = ts.createSourceFile(absolute, fs.readFileSync(absolute, 'utf8'), ts.ScriptTarget.Latest, true);
    extractDependencies({ path: absolute, source }, absoluteRoot, compiler, knownFiles, dependencies, unresolved);
  }

  const reverse = new Map<string, Set<string>>();
  for (const [from, byTarget] of dependencies) {
    for (const to of byTarget.keys()) {
      let dependents = reverse.get(to);
      if (!dependents) { dependents = new Set(); reverse.set(to, dependents); }
      dependents.add(from);
    }
  }
  const affected = new Set<string>(resolvedTarget ? [resolvedTarget] : []);
  if (resolvedTarget) {
    const pending = [resolvedTarget];
    while (pending.length > 0) {
      const current = pending.pop();
      if (!current) continue;
      for (const dependent of reverse.get(current) ?? []) {
        if (!affected.has(dependent)) { affected.add(dependent); pending.push(dependent); }
      }
    }
  }
  const allPaths = new Set<string>(files);
  allPaths.add(targetId);
  const nodes = [...allPaths].sort(compare).map(file => ({ id: file, affected: affected.has(file), exists: knownFiles.has(file), target: file === targetId }));
  const edges = [...dependencies.values()].flatMap(byTarget => [...byTarget.values()]).map(edge => ({
    from: edge.from,
    to: edge.to,
    specifiers: [...edge.specifiers].sort(compare),
    kinds: [...edge.kinds].sort(compare),
    typeOnly: [...edge.kinds].every(kind => kind.endsWith('-type')),
  })).sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
  const unresolvedEdges = [...unresolved.entries()].flatMap(([file, bySpecifier]) => [...bySpecifier.entries()].map(([specifier, kinds]) => ({ file, specifier, kinds: [...kinds].sort(compare) })))
    .sort((a, b) => compare(a.file, b.file) || compare(a.specifier, b.specifier));
  return {
    version: '1.0',
    target: resolvedTarget,
    nodes,
    edges,
    affected: [...affected].sort(compare),
    directDependents: resolvedTarget ? [...(reverse.get(resolvedTarget) ?? [])].sort(compare) : [],
    dependencies: resolvedTarget ? [...(dependencies.get(resolvedTarget)?.keys() ?? [])].sort(compare) : [],
    unresolved: unresolvedEdges,
  };
}
