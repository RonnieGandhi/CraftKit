# CraftKit CLI reference

This is the canonical agent-facing command reference for the unified `craftkit` executable. It describes the `0.1.0` pre-release. No package is currently published. For source-checkout invocation, replace `craftkit` with `node packages/cli/dist/index.js` after `pnpm install --frozen-lockfile && pnpm build`.

- Start here: [getting started](getting-started.md), [local and future-registry installation](installation.md).
- Machine contracts: [JSON Schemas and compatibility rules](protocols.md).
- Safety model: [filesystem, command, secret, and network boundaries](security.md).
- Per-utility programmatic APIs: [utility documentation index](tools/README.md).
- Setup and integrations: [configuration](configuration.md), [agent integrations](integrations.md).
- Independent release evidence: [audit report](../AUDIT_REPORT.md), [release checklist](../RELEASE_CHECKLIST.md).

## 1. Invocation and global behavior

Requires Node.js **20.19 or newer**. Global options belong **before** the command path unless Commander explicitly accepts them elsewhere.

```sh
craftkit [--json | --markdown] [--fail-on-findings] [--fail-on-high-risk] <command> [options]
craftkit --help
craftkit <command> --help
craftkit --version
```

`--json` emits structured JSON; `--markdown` emits Markdown where implemented; human output is the default. `.craftkitrc.json` can set `general.output`. Supplying both output flags is invalid. Unknown commands/options, invalid input, unavailable repositories, and operational errors are nonzero. Do not treat report findings as proof of a vulnerability, or an empty report as proof of safety.

Common exit behavior:

| Exit | Meaning |
| ---: | --- |
| `0` | Command completed, including an audit report with findings unless a failure option applies. |
| `1` | Argument/operational failure, explicit finding/risk gate, scope violation, or Secret Guard finding with its default CI behavior. |
| `2` | Secret Guard operational error, or Seatbelt denial with `--mode enforce` (not `--dry-run`). |

`--fail-on-findings` applies to supported analysis reports. `--fail-on-high-risk` applies when core `emit` handles a `RiskReport` with overall risk `high`/`critical`; utilities with custom output may have different finding gates. Read each command's help and [security model](security.md) before using it in enforcement automation.

## 2. Recommended agent workflows

### Review a change

```sh
craftkit diff --base main
craftkit test suggest --base main
craftkit secrets scan --base main
craftkit racecheck src/
craftkit failure src/
```

For a patch instead of Git, use `craftkit diff --diff change.patch`, `craftkit yagni check --diff change.patch`, or `craftkit test suggest --diff change.patch`. `--diff -` reads standard input where documented below. Git paths use argument arrays without a shell. Default diffs cover tracked working-tree/index changes and, in a repository without `HEAD`, staged initial content. Unstaged untracked files are not included in Git diff analysis; use `secrets scan --working-tree` for those files.

### Transfer work truthfully

```sh
craftkit handoff save \
  --task "Implement bounded retries" \
  --objective "Recover transient failures without duplicate effects" \
  --completed "Added policy model" \
  --remaining "Add idempotency regression tests" \
  --next-step "Run the targeted suite"
craftkit handoff inspect
```

`--executed` is an **agent-reported claim**, not captured execution evidence. To convert JSON to Markdown, use a new output file: `craftkit handoff save --input .craftkit/HANDOFF.json --output .craftkit/HANDOFF.md`. Saves never overwrite existing files. See [Handoff details](../packages/handoff/README.md) and [protocols](protocols.md).

### Prepare project context

```sh
craftkit context "fix token verification" --path src --path docs
craftkit context-prune docs/guide.md logs/session.log
craftkit loop-detect agent-log.jsonl
craftkit tokens analyze agent-log.jsonl --adapter claude
```

Context Pack writes `.craftkit/packs/latest/{manifest.json,context.md}` by default. Context Pruner only recommends; it never deletes or prunes files. Token Diet reports actual telemetry, never invented token counts. See [context management](../packages/context-pack/README.md), [pruning](../packages/context-pruner/README.md), [loop detection](../packages/loop-detector/README.md), and [token analysis](../packages/token-diet/README.md).

## 3. Setup, health, and integrations

| Command | Contract |
| --- | --- |
| `craftkit init [--yes] [--config] [--agents <agents...>] [--utilities <utilities...>] [--force]` | Detect project, optionally create `.craftkitrc.json`, create `.craftkit/decisions`, install selected integrations, and run health checks. Interactive in a TTY; non-TTY defaults select detected agents, all selectable utilities, and config creation. Agent values: `claude-code`, `codex`, `cursor`, `opencode`, `none`. Utility values: `diff-doctor`, `handoff`, `yagni-police`, `test-me-maybe`, `breadcrumbs`. Root config is never overwritten. Conflicts return nonzero. |
| `craftkit doctor [--cwd DIR] [--fix]` | Check Node 20.19+, bundled assets, config, Git/repository, integration manifests, and writable `.craftkit` directories. `--fix` only creates missing `.craftkit` and `.craftkit/decisions`; it never edits config/integrations. Warnings do not fail; failed checks return 1. |
| `craftkit install <provider> [--cwd DIR] [--force]` | Install one provider from bundled assets. Every target is preflighted before the first write. Existing unowned conflicting content blocks without partial installation. `--force` replaces conflicting integration files after explicit request. |
| `craftkit install status [--cwd DIR]` | Show managed files, missing files, and locally modified files for all providers. This is filesystem simulation/status, not proof that an agent loaded the assets. |
| `craftkit install uninstall <provider> [--cwd DIR]` / `craftkit uninstall <provider> [--cwd DIR]` | Delete only unchanged, manifest-owned regular files. Modified files and symlinks are retained. Valid ownership manifests remain for retained files. |
| `craftkit install codex --force` | Appends a marked CraftKit reference to existing `AGENTS.md`; does not replace existing instructions. Without `--force`, an existing unmarked `AGENTS.md` is a conflict. Uninstall removes only the exact marked reference block. |

Current provider path conventions are documented in [agent integrations](integrations.md). Live Claude Code, Codex, Cursor, and OpenCode loading/invocation behavior is **not verified**. Only filesystem lifecycle tests and available-provider checks can be claimed from the local audit.

## 4. Code quality and reliability utilities

| Utility and exact command | Input and output | Important limits and failure behavior |
| --- | --- | --- |
| **Diff Doctor** — `craftkit diff [--base REF] [--diff FILE] [--severity-threshold LEVEL]` | Analyze a Git three-dot diff with `--base`, or a unified patch file; `--diff -` reads stdin. Emits `RiskReport`. `--fail-on-findings` returns 1 for retained findings. | Default base comes from `diffDoctor.baseBranch` when configured; otherwise tracked working-tree/index changes. `diffDoctor.severityThreshold` and the flag accept `low`, `medium`, `high`, `critical`; lower findings are omitted. Lexical/AST-adjacent heuristics, not semantic review. `--base` and `--diff` conflict. [Details](../packages/diff-doctor/README.md). |
| **YAGNI Police** — `craftkit yagni check [--base REF] [--diff FILE]` | Inspect added source lines in a unified diff. Emits `RiskReport`; global finding gate supported. | Textual heuristics for commented-out code, speculative markers/placeholders, empty implementations, and limited unused JS/TS declarations. Cannot infer reachability or requirements. Disabled by `yagni.enabled: false`. [Details](../packages/yagni-police/README.md). |
| **Complexity Check** — `craftkit complexity [FILES...] [--max-complexity N] [--max-nesting N] [--max-lines N] [--max-parameters N]` | Recursively analyze supported TS/JS files; default `.`. Emits one aggregate `RiskReport`. Flags return 1 when combined with global `--fail-on-findings`. | Positive integer thresholds; config defaults under `complexity`. Skips symlinks, dependencies, VCS/build output. Per-file reads cap at 2 MB. Measures maintainability, not runtime safety. [Details](../packages/complexity-check/README.md). |
| **Blast Radius** — `craftkit blast-radius FILE [--graph]` | Resolve TS/JS imports/re-exports and return target plus direct/transitive dependents in a `ToolResult`; `--graph` includes full graph. | Static literal module resolution only. Computed imports, runtime plugins, and non-TS/JS dependencies are not modeled. Missing targets are reported, not fabricated as existing. [Details](../packages/blast-radius/README.md). |
| **Test Me Maybe** — `craftkit test suggest [--base REF] [--diff [FILE]] [--skeleton]` | Requires a Git repository. Analyze changed TS/JS functions and existing tests; return suggestions, potential coverage, and skipped files. `--diff -` reads stdin; `--skeleton` includes editable Vitest templates. | Static category heuristics; does not prove coverage or run tests. Skeletons require real inputs/assertions. An outdated diff can misalign current functions. [Details](../packages/test-me-maybe/README.md). |
| **Racecheck** — `craftkit racecheck [FILES...]` | Scan supported TS/JS below cwd or explicit files for read/check–await–write patterns. Emits `RiskReport`. | Single-file syntactic analysis, not a runtime race proof. Aliasing, locks, dynamic keys, cross-file state, and actual scheduling are not modeled. Read errors become limitations. [Details](../packages/racecheck/README.md). |
| **Failure Finder** — `craftkit failure [FILES...]` | Analyze TS/JS external calls, promise rejection paths, timeouts, retry loops, and partial side effects. Emits `RiskReport`; global finding gate supported. | Name/AST heuristics; client defaults and business invariants cannot be established. Unsupported/unreadable files are disclosed, not silently analyzed as clean. [Details](../packages/failure-finder/README.md). |

## 5. Memory, collaboration, and context utilities

| Command | Contract and files | Important limits |
| --- | --- | --- |
| `craftkit handoff create --task TEXT --objective TEXT [fields] [-o FILE]` | Create a v1.0 handoff, default `.craftkit/HANDOFF.json`. Supports `--status`, `--completed`, `--remaining`, `--file`, `--decision`, `--rejected-alternative`, `--constraint`, `--discovery`, `--risk`, `--next-step`, `--executed`. | Existing destinations/symlinks are rejected. CLI test claims are not recorded evidence. [Details](../packages/handoff/README.md). |
| `craftkit handoff save [--input FILE] [-o FILE] [--format json|markdown]` | Create ergonomic handoff or validate/convert JSON. `--input -` reads stdin. | Cannot convert into an existing output; move/review old files deliberately. Markdown uses canonical embedded JSON, not inferred prose. |
| `craftkit handoff load [FILE]` / `craftkit handoff inspect [FILE]` | Validate/print full handoff or counts. `.md`/`.markdown` selects Markdown; `--format` can override for load. | Corrupt/missing required provenance is an error. Inspection counts do not imply test success. |
| `craftkit decision add --title TEXT [--decision TEXT] [--reason TEXT] [--id ID] [--context TEXT] [--author NAME] [--tag ...] [--alternative ...] [--consequence ...] [--tradeoff ...]` | Create proposed decision `<id>.json` and `<id>.md` under `.craftkit/decisions`; default id is title slug. | Duplicate/invalid ids rejected. Writes are root-confined and atomic. No approval inferred. |
| `craftkit decision list [--status proposed|approved]`, `show ID`, `search QUERY [--status ...]` | List/show/search explicitly recorded fields. Alias `decisions` supported. | Malformed journal entries fail instead of being ignored. |
| `craftkit decision approve ID --approved-by NAME` | Require explicit human identity and set approved timestamp in both formats. | Approval twice is rejected; identity is supplied, not verified against an external account. [Details](../packages/breadcrumbs/README.md). |
| `craftkit context [TASK] [--task TEXT] [--path PATH ...] [--root DIR] [--out DIR] [--max-bytes N] [--max-files N] [--max-file-bytes N] [--max-candidates N]` | Rank local files and write manifest plus Markdown context pack. Alias `context-pack`. Explicit files rank first. Sensitive filenames/private keys are excluded. | Whole files only; relevance is heuristic. Reads/writes are root-confined; output parent symlinks rejected. [Details](../packages/context-pack/README.md). |
| `craftkit tokens analyze FILE [--adapter claude|codex|generic] [--format auto|json|jsonl] [--large-output-bytes N] [--duplicate-min-bytes N] [--context-limit-tokens N] [--context-threshold F] [--allow-invalid] [--max-records N] [--max-bytes N]` | Analyze telemetry and exact output duplication/byte size. `token-diet` alias; file `-` reads bounded stdin. | Missing metrics are `null`, never zero/estimates. Context pressure requires an explicit limit. Invalid JSONL requires `--allow-invalid` to skip with diagnostics. [Details](../packages/token-diet/README.md). |
| `craftkit loop-detect [FILE] [--threshold N] [--command-threshold N] [--error-threshold N] [--read-threshold N] [--tool-threshold N] [--max-entries N] [--max-bytes N]` | Detect repeated command/error/read/tool action+outcome events without recorded progress. Omit file or use `-` for stdin. | Consecutive recognized log events only. Evidence contains hashes, not original payload. Threshold means total occurrences, at least 2. [Details](../packages/loop-detector/README.md). |
| `craftkit context-prune [FILES...] [--manifest FILE] [--root DIR] [--large-log-bytes N] [--max-file-bytes N] [--max-total-bytes N] [--max-files N] [--max-manifest-bytes N] [--repeated-line-min-bytes N] [--repeated-line-min-occurrences N]` | Report duplicate hashes, large logs, and repeated normalized lines in a `ToolResult`. | Read-only advisory; no deletion or modification. Manifest accepts an array or `{files:[...]}` of strings/objects with `path`. [Details](../packages/context-pruner/README.md). |

## 6. Safety, secret, and scope utilities

| Command | Contract | Security boundaries and exit behavior |
| --- | --- | --- |
| `craftkit seatbelt check COMMAND... [--cwd DIR] [--mode audit|enforce] [--dry-run] [--explain] [--allow LIST] [--deny LIST] [--policy JSON] [--no-log]` | Lexically analyze a shell command, chains, pipelines, substitutions, and paths. Quote as one CLI argument to preserve syntax. Default audit log `.craftkit/audit.log`, mode 0600. | **Never executes the supplied command; not a sandbox or universal interceptor.** Audit does not block. Enforced denial exits 2. Dry-run does not enforce. Human/JSON reports redact command/evidence/explanations. `seatbelt.enabled: false` prints a skip message and exits 0. [Details](../packages/seatbelt/README.md). |
| `craftkit secrets scan [--source diff|tracked|working-tree] [--tracked] [--working-tree] [--base REF] [--exclude GLOB ...] [--suppress RULE ...] [--entropy-threshold N] [--max-file-bytes N] [--no-fail-on-findings]` | Offline provider/entropy/private-key scan with redacted findings. `craftkit secrets` is a shorthand. Default `diff`; working-tree includes untracked files. | Default findings exit 1; operational error exits 2; `--no-fail-on-findings` is audit-only. Suppressions can hide real credentials and need narrow review. `secretGuard.enabled: false` returns operational error 2 before scanning. [Details](../packages/secret-guard/README.md). |
| `craftkit scope capture [--cwd DIR] [--baseline PATH] [--exclude GLOB ...]` | Hash eligible files into `.craftkit/scope-baseline.json` (alias `baseline`). Explicitly replaces baseline. | Up to 10,000 candidate files and 20 MB baseline. Root-confined no-symlink writes. `scopeGuard.enabled: false` is an operational error. |
| `craftkit scope status` / `craftkit scope check [--allow GLOB ...] [--exclude GLOB ...]` | Validate baseline or report unexpected/modified/deleted files. | `status` returns 1 if absent/invalid; `check` returns 1 for violations. Allow rules apply to new files only. Not a sandbox or provenance system. [Details](../packages/scope-guard/README.md). |
| `craftkit env [check] [--cwd DIR] [--file FILE] [--example FILE] [--schema FILE] [--write-example] [--replace]` | Parse dotenv, validate optional `.craftkit/env.schema.json`, compare examples, and statically report potentially unused actual variables. | Sensitive names/schema-marked values redacted. `--write-example` is the only write; existing declarations preserved unless `--replace`. Unused-variable results are heuristic. [Details](../packages/env-doctor/README.md). |

## 7. HTTP utilities

Only these commands initiate outbound requests, and only to explicit or previously recorded HTTP(S) targets. They are **not SSRF filters**: callers must not pass untrusted destinations or expose these capabilities to untrusted users. Loopback listeners are enforced. No redirects are followed. See [network security](security.md#network-utilities).

| Command | Contract | Limits and trust boundary |
| --- | --- | --- |
| `craftkit replay capture --target URL [--method METHOD] [--body TEXT] [-H 'Name: value' ...] [--name NAME] [--max-body-bytes N] [--max-recordings N] [--timeout MS] [--redact-header NAME ...] [--redact-field NAME ...]` | Make one request and save redacted request/response under `.craftkit/recordings`. | Absolute HTTP(S), no credentials/fragments. Defaults 64 KiB body, 15 s timeout, 100 recordings. Larger responses stop at limit and set `bodyTruncated`. |
| `craftkit replay record --target URL [--listen-port PORT] [record options]` | Start `127.0.0.1` reverse proxy, default port 8788, record each exchange; Ctrl-C stops. | Local client must deliberately target printed URL. Oversized inbound bodies receive 413 and connection close. |
| `craftkit replay list`, `play ID [--target URL] [--timeout MS] [-H ...]`, `compare LEFT RIGHT` | List/play/compare stored recordings. Play uses recorded target unless an explicit full replacement is supplied. | Redacted credentials cannot be recovered; provide replacement headers deliberately. No redirect following. [Details](../packages/replay/README.md). |
| `craftkit webhook listen [--port PORT] [--method LIST] [--path PATH] [--status N] [--response-body TEXT] [--max-body-bytes N] [--max-requests N] [--redact-header NAME ...] [--redact-field NAME ...]` | Capture filtered requests on loopback, default `127.0.0.1:8787`, into `.craftkit/webhooks`. | 64 KiB body and 100 captures by default; oversize gets 413, not stored. Path exact or trailing `*`; filtered responses 404/405. |
| `craftkit webhook list [--limit N] [--method METHOD] [--path PATH]`, `show ID`, `replay ID --target URL [--timeout MS] [--max-body-bytes N]` | Inspect captures or send one to an explicit destination. | No public bind, no redirects, bounded response. Sensitive headers/body fields are irreversibly redacted. [Details](../packages/webhook-inspector/README.md). |

## 8. Command Doctor

```sh
craftkit command --command 'npm install' --exit-code 1 \
  --stderr 'npm ERR! ERESOLVE unable to resolve dependency tree'
craftkit command explain --command 'git push' --exit-code 1 \
  --stderr '! [rejected] main -> main (non-fast-forward)'
craftkit command --run 'node script.js' --timeout 10000 --max-output-bytes 65536
```

`command` and `command explain` share options. Exactly one of `--command` (observation only) or `--run` (explicit process execution) is required. `--timeout`/`--max-output-bytes` require `--run`. Observation mode never starts a process. Execution uses an allowlisted executable directly with `shell: false`, a timeout, and per-stream capture bounds; it can still perform the named program's side effects. Diagnostic explanations are deterministic pattern matches, not root-cause proofs or automatic fixes. [Command Doctor details](../packages/command-doctor/README.md).

## 9. Standalone executables (after authorized publication)

Only four utilities are independent release candidates. They do not install the unified `craftkit` executable.

```sh
craftkit-diff [--base REF | --diff FILE]
craftkit-handoff save --task 'Task' --objective 'Outcome'
craftkit-handoff inspect
craftkit-yagni check [--base REF | --diff FILE]
craftkit-seatbelt check 'git status'
```

Each standalone tarball bundles its implementation and public declaration types and declares Commander for the exported TypeScript API. Local audit installs actual tarballs, runs these workflows, imports APIs, and compiles strict TypeScript consumers. See [installation](installation.md#standalone-utility-packages) and the corresponding package README.
