# @craftkit/secret-guard

Local, deterministic secret detection for text and Git repositories. It uses known-provider patterns, private-key block detection, and entropy-aware credential assignments. **It never executes providers, validates credentials over a network, or prints full matched values.**

Requires Node.js 20.19 or newer.

## API

```ts
import {
  analyzeSecrets,
  analyzeSecretText,
  scanText,
  scanTextWithLineNumbers,
  registerSecrets,
} from '@craftkit/secret-guard';

const document = scanText(sourceText, {
  file: 'src/config.ts',
  exclusions: ['fixtures/**'],
  suppressions: [{ detector: 'github-token', file: 'src/config.ts', line: 12 }],
});

const repository = await analyzeSecrets({
  cwd: process.cwd(),
  source: 'working-tree', // 'diff' (default), 'tracked', or 'working-tree'
});

const documents = analyzeSecretText([
  { file: 'one.ts', text: firstText },
  { file: 'two.ts', text: secondText },
]);
```

- `scanText(text, options)` / `scanSecrets`: scan one document.
- `scanTextWithLineNumbers(text, lineNumbers, options)`: scan text with one source line number per line.
- `analyzeSecretText(inputs, options)`: scan a batch of in-memory documents.
- `analyzeSecrets(options)`: scan a repository. `base` selects a `base...HEAD` diff; `diffText` scans an already-computed patch. `tracked` reads only Git-tracked files. `working-tree` also includes non-ignored untracked files.
- `registerSecrets(program)`: register the Commander command.
- `shannonEntropy(value)` and `globMatch(pattern, path)` are exported utility functions.

Findings contain a detector ID, severity, location, a short SHA-256 fingerprint, and redacted evidence. No full credential or source line is returned. A fingerprint is intended for deduplication and suppression, not recovery of the value.

## Exclusions and suppressions

`exclusions` accepts repository-relative globs (`*` does not cross `/`; `**` does). `suppressions` accepts finding IDs, fingerprints, `detector:path`, or objects with `id`, `detector`, `file`, and optional `line` fields.

Inline comments suppress findings on that line:

```text
// craftkit-ignore
// craftkit-ignore:github-token
// craftkit-ignore-next-line
```

`secret-guard-ignore` and `secret-guard: disable-line` are also accepted. Suppression should be narrowly scoped and reviewed like any other security exception.

## Commander and CI

```sh
craftkit secrets scan
craftkit secrets scan --base origin/main
craftkit secrets scan --source tracked
craftkit secrets scan --source working-tree --exclude 'fixtures/**'
craftkit --json secrets scan
# Audit without failing CI:
craftkit secrets scan --no-fail-on-findings
```

`--tracked` and `--working-tree` are aliases for the corresponding source. Repeat `--exclude` and `--suppress` as needed. Global CraftKit `--json` and `--markdown` output modes are supported through core rendering. The command loads `.craftkitrc.json`, including its global and `secretGuard` exclusions/suppressions. `secretGuard.enabled: false` returns operational exit 2 before scanning. Global output flags precede the command, for example `craftkit --json secrets scan`.

Unsuppressed findings set exit code **1** by default, making the command safe for CI. Use `--no-fail-on-findings` for an audit-only run. Clean results leave exit code **0**, and operational failures use exit code **2** with sanitized error output. No provider process is spawned. Diff mode invokes local Git only; tracked/working-tree modes use Git file listings and bounded local file reads.

Detection is heuristic. A clean result is not proof that a repository contains no secrets. Rotate any real credential that has been committed, even after deleting it from the latest revision.
