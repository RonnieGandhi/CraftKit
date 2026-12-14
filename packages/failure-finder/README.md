# @craftkit/failure-finder

Local, deterministic failure-handling analysis for TypeScript and JavaScript. It parses source with the TypeScript compiler AST; it does not execute application code or require a typechecked project.

## API

```ts
import { analyzeFailures } from '@craftkit/failure-finder';
import type { RiskReport } from '@craftkit/core';

const result: RiskReport = analyzeFailures(sourceText, 'src/service.ts');
```

The report follows CraftKit's shared `RiskReport` schema. Each finding has a stable `failure-finder.*` ID, severity, evidence, start/end lines, a targeted suggestion, and confidence:

- **confirmed** describes control flow visible in the source (for example, an empty catch).
- **potential** depends on runtime or library semantics (for example, whether an operation is idempotent or a client supplies a default timeout).

Unsupported extensions return an empty report with a limitation. TypeScript syntax errors are also limitations; findings from a malformed file may be incomplete.

## CLI

Registered by the CraftKit CLI:

```sh
craftkit failure                         # discover supported source below cwd
craftkit failure src/service.ts src/jobs/publish.ts
craftkit failure --json src/service.ts
craftkit failure --markdown src/service.ts
craftkit failure --fail-on-findings src/service.ts
```

`registerFailure(program)` registers the `failure [files...]` Commander command and returns that command. With no paths it uses core `listFiles` to find `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, and `.cjs` files. Common build, dependency, VCS, coverage, and `.craftkit` directories are ignored. Explicit files are read with core `readText`, including its path-containment, symlink, regular-file, and size checks.

File discovery, reading, and analysis failures are reported as limitations rather than aborting the remaining files. Output uses core `report` and `emit`, supporting the global JSON and Markdown formats.

## Checks

- Detached network, database, message/publish, and recognized SDK promises without a rejection path. Awaiting, returning, passing into an observed promise aggregation, or attaching rejection handling counts as propagation.
- Empty/comment-only catches and catch or `.catch()` handlers which only log. Rethrowing and explicit fallback returns are accepted.
- Unbounded or tight retry loops and retry wrappers around publish/payment/create operations. Retry advice is conditional and bounded for reads; non-idempotent operations get idempotency, deduplication, and reconciliation advice instead of blanket retry advice.
- Network calls without a visible timeout, abort signal, or chained timeout.
- `uncaughtException` and `unhandledRejection` handlers which only log/do nothing, or exit with status zero.
- Side-effecting `Promise.all` arrays and mapped batches where rejection can leave partial effects, and discarded `Promise.allSettled` outcomes.
- Detached `.then()` chains, and manually constructed promises whose executor has no reject parameter.

Findings are intentionally limited to recognizable failure boundaries; ordinary functions and synchronous arithmetic are not findings. There are no findings for standard transactions, fallback behavior, or explicit error propagation merely because they call an external service.

## Limitations

This is syntax- and naming-based static analysis, not a proof of runtime safety. It does not resolve user-defined wrappers, infer all SDK defaults, prove idempotency, or follow failures across files. Timeout findings may be false positives when a configured client wrapper supplies defaults. Promise handling in user-defined aggregators may be more complete than the analyzer can infer. Review potential findings in context and test recovery behavior under real failures.

## Development

From the workspace root:

```sh
vitest run packages/failure-finder/test
tsc -p packages/failure-finder/tsconfig.json --noEmit --composite false --incremental false
```

The package build script is `tsc -b`; emitted files are written to `dist` and excluded from default CLI discovery.
