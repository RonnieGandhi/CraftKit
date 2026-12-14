# @craftkit/yagni-police

Local, deterministic YAGNI heuristics for unified diffs. Only added lines in text source files are inspected. The output is a `@craftkit/core` `RiskReport`; every finding is marked `heuristic`.

This is **not semantic design review**. It cannot establish repository-wide reachability, runtime behavior, caller contracts, or whether a requirement justifies an abstraction. Exported declarations are not reported merely because no caller appears in a diff.

## API

```ts
import { analyzeYagni } from '@craftkit/yagni-police';

const report = analyzeYagni(unifiedDiff);
```

Rules cover explicitly future-facing comments, commented-out implementations, explicit not-implemented placeholders, empty added function bodies, parameters and locals unused inside a fully added JavaScript/TypeScript function body, and generic type parameters unused within an added declaration segment. Findings have stable rule IDs, source locations, evidence, and remediation prompts. Results are sorted deterministically.

## CLI

When registered by CraftKit:

```sh
craftkit yagni check                 # unstaged and staged changes
craftkit yagni check --base main     # merge-base(main, HEAD)..HEAD
craftkit yagni check --diff change.patch
craftkit yagni check --diff - < change.patch
```

`--base` and `--diff` are mutually exclusive. Global `--json`, `--markdown`, and `--fail-on-findings` options are supported through the CraftKit CLI. Git and file errors are reported rather than converted into clean reports.

## Standalone installation (after authorized publication)

```sh
npm install @craftkit/yagni-police
npx craftkit-yagni check --base main
```

The standalone tarball bundles runtime dependencies and includes TypeScript declarations. It does not install the unified `craftkit` CLI. This package is not currently published.
