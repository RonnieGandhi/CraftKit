# @craftkit/context-pruner

Deterministic, local, **read-only** analysis of files selected for context. It reports:

- byte-identical duplicate groups using SHA-256 of the original bytes;
- logs at or above a configurable byte threshold;
- repeated normalized lines as heuristic redundancy suggestions;
- per-file sizes, read errors, and byte-budget limits.

It never deletes, truncates, renames, or modifies files. It writes no report files and performs no network requests. Recommendations are review aids, not permission to delete anything. All sizes and duplicate estimates are byte counts.

## API

```ts
import { analyzeContext } from '@craftkit/context-pruner';

const report = await analyzeContext({
  root: process.cwd(),
  manifest: '.craftkit/context-files.json',
  files: ['extra.log'],
});
console.log(report.data.duplicates);
console.log(report.data.largeLogs);
console.log(report.data.recommendations);
```

`pruneContext` is an alias of `analyzeContext`; despite its name, it performs the same read-only analysis. `registerContextPrune` registers the Commander command.

A manifest is either a JSON array of paths or an object with a `files` array. Entries can be path strings or objects with a `path` string:

```json
{
  "files": [
    "docs/guide.md",
    { "path": "logs/session.log" }
  ]
}
```

Paths are resolved from `root`, not from the process working directory or the manifest's directory. Absolute paths inside `root` are accepted; paths outside it are rejected. Symbolic links must also resolve inside `root`.

## CLI

The unified CraftKit CLI exposes `context-prune`:

```sh
craftkit context-prune --root . --manifest context-files.json
craftkit context-prune --root . docs/guide.md logs/session.log
craftkit --json context-prune --root . --manifest context-files.json
```

Useful bounds and thresholds:

```text
--large-log-bytes <number>             default 65536
--max-file-bytes <number>              default 2097152
--max-total-bytes <number>             default 33554432
--max-files <number>                   default 1000
--max-manifest-bytes <number>          default 1048576
--repeated-line-min-bytes <number>     default 32
--repeated-line-min-occurrences <n>    default 3
```

Files over a byte budget are not read into memory. They appear in `data.errors`; a large log can still be identified from its metadata, but no hash is claimed when its bytes were not read. The manifest has its own independent byte limit. Binary files are hashed but skipped for repeated-line analysis.

## Output and limitations

The result follows CraftKit's `ToolResult` envelope. `data.duplicates` contains full 64-character SHA-256 hashes and sorted paths. `duplicateBytes` is the size of additional identical copies, not a promise of reclaimable storage. Repeated-line `duplicateBytes` uses normalized line lengths and is only a heuristic estimate. Errors are reported deterministically alongside results for readable files; unsafe paths and symlink escapes abort analysis instead.
