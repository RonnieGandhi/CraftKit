# @craftkit/racecheck

Local, deterministic TypeScript-compiler-AST checks for asynchronous race patterns in TypeScript and JavaScript. It never executes the analyzed program.

## API

```ts
import { analyzeRacecheck } from '@craftkit/racecheck';

const report = analyzeRacecheck(source, 'src/cache.ts');
// report.findings: check-then-act, read-await-write, cache-await-act
```

The second argument is used for the script kind and source locations. Supported extensions are `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, and `.cjs`. Other extensions produce an empty report with an unsupported-language limitation.

The report extends CraftKit's `RiskReport` with `metadata` (language, number of functions and shared states, parse diagnostics). Findings include `kind` and `relatedLines`; normal `severity`, `confidence`, `evidence`, `suggestion`, and `location` fields remain available.

## CLI

Registered by the main CraftKit CLI as:

```sh
craftkit racecheck [files...]
craftkit --json racecheck src/cache.ts src/service.js
```

With no file arguments, supported source files below the current working directory are discovered using CraftKit's normal exclusions (`node_modules`, `.git`, `dist`, `coverage`, and `build`). Explicit paths must remain below cwd; file read failures and unsupported files become report limitations so one bad file does not hide findings from the others. Global `--json`, `--markdown`, and `--fail-on-findings` behavior is supported.

## What it reports

- **Check-then-act:** a module variable or class property is checked, an `await` follows, and the same state is changed afterward. This includes `if (!ready) { await ...; ready = true; }`.
- **Read–await–write:** shared module or class state is read before an await and written or mutated afterward, including `++` and compound assignment.
- **Cache/map races:** a `has`/`get` or cache-state check precedes an await and a subsequent `set`, assignment, or other recognized mutation. A per-key in-flight Promise (single-flight) or lock is suggested.

A **confirmed** finding means the source contains a syntactic suspension boundary and operations on either side. It does **not** prove that a runtime race occurred. **Potential** findings involve conservative control-flow handling and require review. Findings are deduplicated per state and function to avoid repeating the same warning for every syntactic variation.

## Limitations

This is intentionally a single-file, syntactic heuristic, not a model checker. It does not resolve imports, infer all aliases or closure captures, model dynamic keys, or establish cross-file happens-before relationships. External locks, actor isolation, and callers that serialize execution can make a reported pattern safe. Unrecognized control flow and parse errors are called out in `limitations`; an empty report is not proof of race freedom. Only TypeScript and JavaScript syntax is supported—other languages need a different analyzer.
