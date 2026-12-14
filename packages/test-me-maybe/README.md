# @craftkit/test-me-maybe

Suggests focused regression tests for changed TypeScript and JavaScript using the
TypeScript compiler AST. It is deliberately static: findings are prompts for review,
not claims that code is broken.

## API

```ts
import { analyzeTests } from '@craftkit/test-me-maybe';

// From a unified Git diff. Paths are resolved below root.
const fromDiff = await analyzeTests(diffText, { root, skeleton: true });

// From changed paths; every function in these files is considered.
const fromFiles = await analyzeTests(['src/orders.ts'], root);

// Parsed DiffFile objects are also accepted.
const fromParsedDiff = await analyzeTests(diffFiles, { root });
```

The result extends CraftKit's `RiskReport` with `suggestions`, `existingCoverage`,
`analyzedFiles`, and `skippedFiles`. Suggestions cover `boundary`, `null`,
`failure`, `retry`, `idempotency`, `concurrency`, `auth`, `partial`, and `state`.
Each includes source lines, evidence, rationale, and an editable Vitest skeleton.
When a matching test file/test text is found, that case is recorded in
`existingCoverage` instead of suggested again. Matching is intentionally
conservative and cannot determine assertion quality, mocks, runtime coverage,
parameterized cases, or tests outside the repository. Retry advice emphasizes
bounded attempts and permanent failures rather than adding blanket retries.

Only `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs`, and `.cjs` are analyzed.
Deleted, test, unreadable, and unsupported-language files are listed in
`skippedFiles`. A diff is matched against current source, so an outdated diff can
produce imprecise line associations. Syntax diagnostics are reported as
limitations; no type checker, module resolution, or code execution is performed.

## CLI

```sh
craftkit test suggest --base main
craftkit test suggest --diff changes.patch --skeleton
craftkit test suggest --diff - < changes.patch
# Working tree/index diff when --diff is present without a file:
craftkit test suggest --diff
```

`--base <ref>` uses `git diff <ref>...HEAD`. With no `--diff`, the working tree and
index are analyzed. JSON and Markdown rendering use the root CLI's global output
options. A missing or outdated Git base is surfaced by the CLI.

## Build and test

```sh
pnpm --filter @craftkit/test-me-maybe build
pnpm vitest run packages/test-me-maybe/test
```
