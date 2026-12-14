# Configuration

CraftKit works without configuration. `craftkit init --config` creates `.craftkitrc.json` with `version: 1`; an existing file is preserved. Invalid or unknown top-level settings are rejected with field-level messages. Configuration must never contain credentials.

## Complete v1 shape

```json
{
  "version": 1,
  "general": { "output": "human", "failOnHighRisk": false },
  "diffDoctor": { "baseBranch": "main", "severityThreshold": "medium" },
  "yagni": { "enabled": true },
  "seatbelt": { "enabled": true, "mode": "audit" },
  "secretGuard": { "enabled": true, "exclusions": [], "suppressions": [] },
  "scopeGuard": { "enabled": true, "allow": [] },
  "complexity": { "maxComplexity": 10, "maxNesting": 4, "maxLines": 80, "maxParameters": 5 },
  "onboarding": {
    "version": 1,
    "utilities": ["diff-doctor", "handoff", "yagni-police", "test-me-maybe", "breadcrumbs"]
  },
  "exclusions": ["node_modules/**", "dist/**"]
}
```

Every section is optional; values shown are defaults. The top-level object is strict. `onboarding.utilities` records setup choices only; it does not disable commands or run tools automatically.

## Field behavior and precedence

| Field | Actual behavior |
| --- | --- |
| `general.output` | `human`, `json`, or `markdown` default output. Explicit `--json`/`--markdown` controls the other format. |
| `general.failOnHighRisk` | Enables high/critical overall-risk exit behavior for reports emitted through the shared core reporter. |
| `diffDoctor.baseBranch` | Default Git base for `craftkit diff`. Explicit `--base` wins; `--diff FILE` analyzes a patch instead. Without a config, omission means tracked working-tree/index changes. |
| `diffDoctor.severityThreshold` | Omit findings below `low`, `medium`, `high`, or `critical`. `--severity-threshold` wins. The full-analysis summary remains distinct from the filtered finding list. |
| `yagni.enabled` | When false, YAGNI check fails explicitly before reading the diff. |
| `seatbelt.enabled` | When false, check prints a skip message and does not execute input; this is not enforcement. |
| `seatbelt.mode` | `audit` by default. `enforce` exits 2 on denial in the calling CLI adapter. It does not intercept other processes. |
| `secretGuard.enabled` | When false, scanning returns operational exit 2 before repository files are read. |
| `secretGuard.exclusions` | Additional repository-relative globs. Combined with root `exclusions` and CLI `--exclude`. |
| `secretGuard.suppressions` | Finding IDs, fingerprints, `detector:path`, or JSON structured rules. Narrow and review each suppression; it can hide real credentials. |
| `scopeGuard.enabled` | When false, baseline capture/check fails explicitly. Status remains a read-only inspection operation. |
| `scopeGuard.allow` | Globs allowed only for new files; modifications/deletions still fail. Combined with CLI `--allow`. |
| `complexity.*` | Positive integer thresholds for complexity, nesting, lines, and parameters. CLI options win. |
| `exclusions` | Shared exclusion globs used by Secret Guard and Scope Guard; each utility also has standard VCS/build ignores. |

## Globs and examples

Paths are slash-separated repository-relative strings. `*`/`?` match within a path segment, `**` crosses segments, and `**/` can match zero leading directories. Brace expansion and negated patterns are unsupported.

Secret-scan commands support repeat `--exclude`/`--suppress`. Scope capture/check support repeat `--exclude`, and check supports repeat `--allow`. Use the same exclusions at capture and check to avoid stale baseline differences.

For complete command syntax see the [CLI reference](cli.md), integration setup in [agent integrations](integrations.md), and security implications in the [security model](security.md).
