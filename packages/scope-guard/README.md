# @craftkit/scope-guard

Read-only scope checking against a content-hash baseline. Scope Guard answers three questions:

- Which files appeared after capture and are not allowed?
- Which captured files changed?
- Which captured files were deleted?

It **never reverts, restores, deletes, or rewrites workspace source files**. The only file written by the package is the baseline, and only when `capture` is explicitly requested.

## Commander commands

```sh
craftkit scope capture [--cwd DIR] [--baseline PATH] [--exclude GLOB ...]
craftkit scope status  [--cwd DIR] [--baseline PATH]
craftkit scope check   [--cwd DIR] [--baseline PATH] [--allow GLOB ...] [--exclude GLOB ...]
```

`capture` intentionally replaces an existing baseline after hashing the current workspace. Its default destination is `.craftkit/scope-baseline.json`. `status` validates the stored JSON without scanning the workspace. `check` performs the comparison and adds tracked-file Git diff context where available.

`status` exits nonzero for a missing or invalid baseline. `check` exits nonzero for **any unexpected, modified, or deleted file**; allow rules apply only to new files and do not excuse modifications or deletions. Command errors also propagate to the CraftKit CLI's nonzero error handling. The root `--json` and `--markdown` flags are supported.

## Programmatic API

```ts
import {
  analyzeScope,
  captureBaseline,
  getBaselineStatus,
  readBaseline,
  registerScope
} from '@craftkit/scope-guard';

await captureBaseline({ cwd: repository, exclusions: ['fixtures/tmp/**'] });
const status = await getBaselineStatus({ cwd: repository });
const report = await analyzeScope({ cwd: repository, allow: ['scratch/**'] });

if (!report.ok) {
  console.error(report.unexpectedFiles, report.modifiedFiles, report.deletedFiles);
  process.exitCode = 1;
}
```

- `captureBaseline(options?)` writes and returns a versioned `ScopeBaseline`. Each entry contains a root-relative path, byte size, and SHA-256 content hash.
- `getBaselineStatus(options?)` returns presence, schema validity, capture time, and file count; malformed JSON is reported as an invalid status rather than thrown.
- `readBaseline(options?)` reads and validates a baseline, throwing a descriptive error for missing or invalid data.
- `analyzeScope(options?)` returns a `ScopeReport` with `ok`, `status`, sorted `unexpectedFiles`, `allowedFiles`, `modifiedFiles`, `deletedFiles`, supplemental `diff`, and explicit `limitations`.
- `registerScope(program)` registers the three Commander subcommands and returns the `scope` command.

All options are optional. Common options are `cwd` (defaults to `process.cwd()`) and `baselinePath`. Capture/check also accept `exclusions`; check accepts `allow`. Paths must remain under `cwd`.

## Configuration and globs

Scope Guard uses `@craftkit/core` to load `.craftkitrc.json` and interpret globs. `scopeGuard.enabled: false` causes capture/check to fail explicitly; status remains read-only. Baseline writes reject symlinked parents/targets:

- New-file allow rules are the union of `scopeGuard.allow`, per-call `allow`, and CLI `--allow` values.
- Exclusions are the union of root `exclusions` (core defaults include `node_modules/**` and `dist/**`), per-call `exclusions`, and CLI `--exclude` values.
- `*` and `?` match within one path segment; `**` crosses segments. Both `generated/**` and `**/*.generated.js` are useful patterns; `**/` also matches zero leading directories. Patterns match slash-separated, root-relative paths. Brace expansion and negated patterns are not supported.

Use the same exclusion options for capture and check. Excluded paths do not enter a new baseline; during a check, matching baseline deletions are suppressed so newly excluded files do not create stale findings.

## How analysis works

1. Hash all eligible regular files at capture time and atomically save the manifest.
2. On check, scan and hash eligible current files. The baseline file itself is excluded.
3. Classify unknown paths as allowed or unexpected, changed hashes as modified, and missing baseline paths as deleted.
4. Parse CraftKit core's Git diff and attach path/kind/addition/deletion/binary details for relevant violations. Staged and unstaged tracked changes are considered. Filesystem comparison remains authoritative; an absent or unusable Git repository does not prevent scope analysis.

## Limitations

This is a local workspace snapshot, not a sandbox or a complete provenance system.

- `.git`, `node_modules`, `dist`, `coverage`, and `build` directories are always skipped, as are symbolic links. File modes, ownership, and empty directories are not compared.
- At most 10,000 candidate files are considered before configured exclusions. Larger scans fail instead of risking a partial baseline; scanning a smaller workspace is the workaround. Baseline JSON is capped at 20 MB.
- Git diff details cover tracked paths only; untracked files are still detected by scanning but have no diff entry. Diff parsing is informational and cannot describe arbitrary working-tree metadata or changes made outside the scanned root.
- A moved file is a deletion plus an unexpected file unless its new path is allowed; Scope Guard does not silently authorize renames.
- SHA-256 detects content differences, not who made them or whether a change is safe. A captured or allowed file is not thereby reviewed or trusted. If the baseline itself is replaced, history depends on however that baseline is stored or audited.
