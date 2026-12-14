# @craftkit/diff-doctor

Deterministic, local heuristics for reviewing unified diffs. It reports observable risks such as removed exports, changed exported function parameters, empty catches, debug statements, suppressions, deleted tests, and dependency changes without lockfile updates.

**This is not a semantic code review.** A clean report does not prove correctness, security, compatibility, or test coverage. Every finding is heuristic and should be checked against the surrounding source and project contract.

## API

```ts
import { analyzeDiff } from '@craftkit/diff-doctor';

const riskReport = analyzeDiff(unifiedDiff, {
  maxFindings: 100, // optional, non-negative integer; default 200
  includeInfo: false, // optional; default true
});
```

The result is a CraftKit `RiskReport` (`version`, `tool`, `summary`, `overallRisk`, `findings`, and `limitations`). The parser understands normal `git diff` headers, additions/deletions, renames, added/deleted files, and binary-file markers. Source line numbers refer to new-file lines for additions and old-file lines for deletions.

## CLI

The exported `registerDiffDoctor(program)` accepts a Commander `Command` and registers:

```sh
craftkit diff
craftkit diff --base main
```

With no `.craftkitrc.json`, omitting `--base` uses working-tree and staged changes. With `--base`, it uses `git diff <base>...HEAD`. In the unified CLI, `diffDoctor.baseBranch` supplies the default base when configured; pass `--diff <file>` to analyze a patch instead. `diffDoctor.severityThreshold` filters findings below `low`, `medium`, `high`, or `critical`, and `--severity-threshold` overrides it. The summary describes the full analysis while the filtered finding list drives finding-based exit behavior. Output uses the core reporter and respects global `--json` and `--markdown` options.

## Development

```sh
pnpm --filter @craftkit/diff-doctor build
pnpm --filter @craftkit/diff-doctor test
```

## Standalone installation (after authorized publication)

```sh
npm install @craftkit/diff-doctor
npx craftkit-diff --base main
```

The standalone tarball bundles runtime dependencies and includes TypeScript declarations. It does not install the unified `craftkit` CLI. This package is not currently published.
