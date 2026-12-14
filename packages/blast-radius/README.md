# @craftkit/blast-radius

Deterministic, local TypeScript AST analysis of module dependencies and reverse dependencies (the “blast radius” of a file). Supports TypeScript, TSX, JavaScript, JSX, and the `.mts`/`.cts`/`.mjs`/`.cjs` variants.

## API

```ts
import { analyzeBlastRadius } from '@craftkit/blast-radius';

const graph = analyzeBlastRadius(process.cwd(), 'src/service.ts');
console.log(graph.affected);
```

`analyzeBlastRadius(root, target, options?)` is synchronous and returns a `BlastRadiusGraph`:

- `target`: the resolved root-relative target path, or `null` if it does not exist.
- `affected`: the target plus all transitive dependents. Dependencies shared with the target are **not** included merely because they are shared.
- `directDependents` and `dependencies`: immediate reverse and forward edges of the target.
- `nodes`: every analyzed file plus a missing-target placeholder, with `affected`, `exists`, and `target` flags.
- `edges`: resolved `{ from, to }` dependencies (`from` imports/re-exports `to`), with sorted specifiers and syntax kinds and a `typeOnly` flag.
- `unresolved`: unresolved and external literal module specifiers. An unresolved import does not create a graph edge. Computed/dynamic non-literal module names are not reported.

Paths use `/` separators. Nodes, edges, specifiers, and affected files are sorted, making repeated analysis suitable for snapshots and automation. Import/export declarations, `export *`, dynamic `import()` with literal specifiers, `require()` with literal specifiers, and TypeScript import-equals declarations are recognized. Resolution uses TypeScript itself and honors a root `tsconfig.json`, including `paths` aliases. Files and directory symlinks outside the root are not traversed. Declaration files and conventional build/dependency directories are excluded by default; `includeDeclarations: true` includes declarations.

A missing target is represented in the graph rather than throwing. Invalid roots and excessive file counts throw descriptive errors. This is static module-level analysis: it does not infer runtime side effects, computed module names, package exports not resolvable from the local root, or changes to non-module contracts.

## CLI

The package exports `registerBlastRadius(program)` and registers:

```sh
craftkit blast-radius <file> --graph
```

Without `--graph`, the command emits target summaries and unresolved specifiers (a missing target retains its normalized requested path in this summary). With `--graph`, it includes the full graph under `data.graph`. The command uses CraftKit's standard `ToolResult` envelope and honors global output formatting options.

## Development

```sh
pnpm --filter @craftkit/blast-radius build
pnpm --filter @craftkit/blast-radius test
```
