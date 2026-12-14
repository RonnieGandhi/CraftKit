# CraftKit independent production readiness audit

**Audit date:** 2026-12-13  
**Version audited:** `0.1.0` working pre-release  
**Reviewer:** independent principal-engineer/security audit in the local Forge session  
**Evidence scope:** complete source/test/config/documentation inventory, independent execution on macOS arm64, adversarial temporary fixtures, locally packed npm tarballs, public provider-convention research.

## Executive summary

**Decision: NOT READY for first public release.** The implementation is substantially real: all twenty advertised utilities have concrete implementations, programmatic entry points, unified CLI registration, tests, and documentation. There are no placeholder utility packages or hardcoded example-result implementations. The initial report's baseline of 22 workspace packages, 39 test files, 312 tests, five CLI integration tests, and five publish candidates was reproduced.

The independent audit nevertheless found and fixed high-severity filesystem/lifecycle defects, secret-redaction leaks, broken standalone executables, incomplete package declarations, misleading configuration behavior, incomplete protocol validation, response-boundary bugs, version-update defects, and missing platform/install coverage. These defects meant the original readiness claim was not sufficient.

At the time of this report, confirmed critical/high findings discovered during the audit have remediations and regression coverage. **Release remains blocked by external requirements:** no canonical repository or naming/ownership decision, no actual Ubuntu/Windows CI results, no live provider verification, no protected publishing configuration, no approved release, and no public registry verification. Node 22 has not been run locally; Node 20 and Node 24 are the locally exercised runtimes. This is a dated audit record; [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md) contains the subsequent consolidation results, [PROGRESS.md](PROGRESS.md) the chronological command results, and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) every remaining gate.

## Method and evidence boundaries

1. Read `PROGRESS.md` and inventoried all source, tests, package manifests, protocols, integrations, scripts, workflows, examples, and documentation.
2. Saved a separate baseline under `/tmp/craftkit-independent-audit.T7yp2k/baseline` because Git had **no commits** and all project files were untracked. Final changes are reviewed against that snapshot.
3. Ran inherited checks independently, then inspected each implementation and added adversarial cases instead of trusting green output.
4. Used temporary directories for integration, filesystem, Git, HTTP, version-update, and package-consumer tests. No package was published, no tag/commit/push/release was created.
5. Expanded tests to prove fixes. Intermediate failures were retained in audit logs and not counted as passing evidence.
6. Checked provider file conventions against current public documentation. Filesystem lifecycle tests are simulated integration; live application loading is a separate requirement.

## Architecture findings

| Priority | Finding | Disposition |
| --- | --- | --- |
| High | Root-confined lexical paths did not prevent integration parent-directory symlinks from redirecting writes outside the project. | Fixed with root-confined no-symlink parent/target validation, atomic writes, and regression tests across project-local writes. |
| High | Package metadata/declarations exposed non-existent CLI declarations and private `@craftkit/core` types; Commander types had no runtime declaration. | Fixed build order, bundled public declarations, declared Commander, and strict clean-consumer compilation for all five artifacts. |
| Medium | CLI bundled all utilities into a large executable; this is a deliberate distribution tradeoff, not workspace coupling. | Verified no internal workspace imports remain in packed JS or declarations. No unnecessary runtime plugin framework introduced. |
| Medium | Accepted config fields were cosmetic: Diff Doctor base/threshold, Complexity thresholds, and YAGNI/Secret Guard/Scope Guard enable flags. | Wired actual behavior; explicit disabled states fail rather than silently returning clean output. |
| Medium | Version updater only handled `workspace:*`, left exact/caret ranges and CLI literals stale, and did not refresh lockfile. | Updater now handles exact/caret/tilde workspace ranges, shared CLI version/tests, and lockfile; isolated `0.2.0` rehearsal passed. |
| Low | Error/exit behavior varied by utility and was under-documented. | Canonical [CLI reference](docs/cli.md) now documents global placement, custom exit codes, finding gates, and error behavior. |
| Informational | No circular package dependency was found. Core has no utility imports. Duplicate utility-specific heuristics are intentional rather than forced into an abstraction. | Retain package boundaries; avoid new coupling. |

## Feature verification matrix

“Verified with limitations” means the implementation and representative execution are real, but the stated heuristic/platform/trust boundary remains. It does not mean a stub or partial feature.

| Utility | Implementation | Tests | CLI | Documentation | Verdict |
| --- | --- | --- | --- | --- | --- |
| Handoff | JSON/Markdown model, migration, provenance validation, exclusive storage | Unit/protocol/CLI/overwrite/symlink | Unified + standalone `save/load/inspect/create` | [Package](packages/handoff/README.md), [protocol](docs/protocols.md) | Verified working; no captured test execution from `--executed` |
| Diff Doctor | Unified-diff parsing and deterministic lexical/API/dependency heuristics | Unit + standalone package/CLI | Unified + direct `craftkit-diff` | [Package](packages/diff-doctor/README.md), [CLI](docs/cli.md) | Verified with limitations; not semantic review |
| YAGNI Police | Added-line textual/limited JS/TS analysis | Unit/CLI/config | Unified + standalone `check` | [Package](packages/yagni-police/README.md) | Verified with limitations; no reachability/requirements proof |
| Complexity Check | TypeScript AST function metrics | Unit/CLI/config thresholds | `complexity` recursive/file input | [Package](packages/complexity-check/README.md) | Verified with limitations; TS/JS maintainability only |
| Blast Radius | TS module resolution and reverse graph | Unit/CLI | `blast-radius [--graph]` | [Package](packages/blast-radius/README.md) | Verified with limitations; literal TS/JS modules only |
| Test Me Maybe | AST changed-function categories and test-text matching | Unit/diff/current source | `test suggest` | [Package](packages/test-me-maybe/README.md) | Verified with limitations; suggestions, not coverage proof |
| Racecheck | Syntactic read/check–await–write patterns | Unit/CLI | `racecheck` | [Package](packages/racecheck/README.md) | Verified with limitations; not runtime race proof |
| Failure Finder | Promise/external-call/retry/partial-effect AST heuristics | Unit/CLI | `failure` | [Package](packages/failure-finder/README.md) | Verified with limitations; no runtime/client-default knowledge |
| Replay | One-shot capture, loopback proxy, bounded persistence/play/compare | Real local HTTP tests, truncation/timeout/redaction | `replay capture/record/list/play/compare` | [Package](packages/replay/README.md) | Verified with limitations; explicit outbound trust, not SSRF guard |
| Breadcrumbs | Decision JSON/Markdown journal and explicit approval | Unit/store/CLI | `decision` / `decisions` | [Package](packages/breadcrumbs/README.md) | Verified working; approver identity supplied, not externally authenticated |
| Context Pack | Local ranking, manifest/Markdown output, sensitive-file exclusions | Unit/limits/symlink/output | `context` / `context-pack` | [Package](packages/context-pack/README.md) | Verified with limitations; heuristic relevance |
| Seatbelt | Shell lexer and policy rules, no execution | Parser/danger/substitution/redaction/CLI | Unified + standalone `check` | [Package](packages/seatbelt/README.md) | Verified with limitations; **not sandbox/interceptor** |
| Secret Guard | Provider/private-key/entropy scan, suppressions, redaction | Text/diff/repo/CLI/config | `secrets scan` | [Package](packages/secret-guard/README.md) | Verified with limitations; heuristic coverage, suppressions risky |
| Scope Guard | Baseline hash capture/compare and Git context | Unit/CLI/status/violations | `scope capture/status/check` | [Package](packages/scope-guard/README.md) | Verified with limitations; not provenance/sandbox |
| Token Diet | Actual usage extraction, output size/duplicate analysis | Unit/adapters/malformed/missing metrics | `tokens` / `token-diet analyze` | [Package](packages/token-diet/README.md) | Verified with limitations; no invented tokens/savings |
| Loop Detector | JSON/JSONL normalization and repeated no-progress runs | Unit/thresholds/limits | `loop-detect` | [Package](packages/loop-detector/README.md) | Verified with limitations; only logged progress |
| Context Pruner | Bounded duplicate/large-log/repeated-line analysis | Unit/limits/read-only | `context-prune` | [Package](packages/context-pruner/README.md) | Verified with limitations; advisory only, no deletion |
| Env Doctor | Dotenv parser, schema/example analysis, redacted example writer | Parser/schema/analysis/CLI | `env` / `env check` | [Package](packages/env-doctor/README.md) | Verified with limitations; static unused detection |
| Webhook Inspector | Loopback capture/redaction/storage and explicit replay | Real local HTTP/filter/limit/replay | `webhook listen/list/show/replay` | [Package](packages/webhook-inspector/README.md) | Verified with limitations; explicit outbound trust |
| Command Doctor | Observation parser/diagnostic rules and explicit bounded runner | Parser/explain/run/CLI | `command` / `command explain` | [Package](packages/command-doctor/README.md) | Verified with limitations; pattern explanations, `--run` has side effects |

## Security findings

Severity reflects the defect at discovery in the local CLI threat model, not a claim of remote exploitation.

| ID | Severity | Confirmed issue | Fix and regression evidence |
| --- | --- | --- | --- |
| CK-01 | **High** | Integration install wrote four unrelated skills before finding a conflicting fifth skill. Reinstall could also drop ownership metadata for a modified file. | Full preflight before first write; preserve modified owned entries; test no partial files and repeated modified-file retention. |
| CK-02 | **High** | `.claude` parent symlink redirected installation and manifest writes outside root. Similar rooted writes lacked no-symlink protection. | Root-confined no-symlink write helper used for integrations, handoffs, decisions, context packs, env examples, scope baselines, audit, recordings, webhooks. External fixture remains empty. |
| CK-03 | **High** | Seatbelt JSON emitted original command/evidence; shared redaction could leave credential values. | Whole structured CLI report redaction and stronger assignment/Bearer redaction; regression asserts secret absent. |
| CK-04 | **High (distribution correctness)** | Standalone commands had extra nested groups (`handoff save`/`yagni check` invalid); CLI declaration path missing; private core types leaked. | Correct leaf registrations and build/declaration pipeline; actual packed workflows and strict consumer compilation now pass. |
| CK-05 | **Medium** | Handoff silently overwrote existing files, contrary to corruption-preservation claim. | Exclusive creation, rejects existing/symlink destination; tests preserve corrupt original. |
| CK-06 | **Medium** | Manifest validation accepted insufficient entry shapes and unsafe paths; symlink target deletion semantics needed hardening. | Strict path/hash/duplicate validation; retain modified files and symlinks. |
| CK-07 | **Medium** | Replay response truncation flag was lost and transport continued beyond body limit. | Stop response at boundary, preserve flag; local HTTP regression. Proxy inbound overrun closes. |
| CK-08 | **Medium** | Config accepted but ignored security/analysis settings. | Actual enable/default behavior and tests/docs. |
| CK-09 | **Medium** | Protocol `date-time` ignored; repeated schema compilation failed on duplicate IDs. | Ajv formats, per-call validators, negative schema tests. |
| CK-10 | **Medium** | Version update left internal ranges/CLI/lockfile stale. | Isolated version rehearsal verifies `0.2.0` everywhere without changing repo version. |
| CK-11 | **Medium** | Initial `HEAD`-less Git repository and base refs beginning with dash needed correct handling. | Empty-tree staged diff and dash-ref rejection; Node 20/24 tests. |
| Informational | Explicit HTTP target is a trust decision, not an SSRF defense. Redaction cannot identify every secret. Heuristic static analysis cannot guarantee runtime safety. Temporary-file symlink races are reduced, not eliminated by a privileged OS sandbox. | Documented in [security model](docs/security.md), CLI, and package guides. |

No unresolved confirmed critical/high issue remained in the code reviewed at the original report time. Final consolidation subsequently reproduced and fixed additional high-severity uninstall/onboarding symlink defects and other gaps; this dated statement is not a substitute for [the current handoff](FINAL_RELEASE_READINESS.md) and its final execution evidence. This is not a formal penetration test or proof that no other vulnerabilities exist.

## Installation findings

Independently verified using generated local tarballs:

- Global-prefix `npm install --global` and actual global `craftkit` help/version/doctor/init.
- `npm exec --yes --package <tarball>` for version, diff, and a distinct Handoff output.
- Handoff save/inspect, Secret Guard working-tree scan, patch diff, integration install/status/uninstall.
- All four standalone packages: documented binary workflows, runtime API imports, strict TypeScript consumer compilation with `skipLibCheck: false`.
- Packed JS has no workspace imports; public declarations do not reference private `@craftkit/core`; Commander is the sole allowed runtime declaration dependency.
- Provider integration assets are bundled. Tarballs contain only expected runtime/README/LICENSE/package/declaration files; no tests, internal TS source, dependency trees, or credential fixtures.
- Package check now verifies declaration existence and provider assets instead of printing success without access checks.

Public registry installation is **not verified** because publication was intentionally not performed.

## Cross-platform findings

- CI now defines Ubuntu, Windows, and macOS jobs for Node `20.19.0`, `22`, and `24`, with install/test/build/package/docs/security gates.
- Windows harness uses root-level `.cmd` global shims and `cmd.exe`; Unix uses `bin/` launchers. Path conversion and symlink skips were reviewed.
- Local execution is macOS arm64. Node 20.20.2 and Node 24.16.0 are exercised; exact Node 20.19.0 and Node 22 require CI.
- **Ubuntu, Windows, Node 22, and the remote matrix are not verified by this local audit.** They remain release blockers.
- Symlink tests require normal fixture privileges; Windows CI is needed for junction/permission behavior, Unicode, CRLF, executable resolution, and npm temporary-prefix behavior.

## Integration findings

Filesystem fixtures verify all providers together, install/status/reinstall/conflict/force/uninstall, modified-file retention, manifests, malformed paths, and symlink rejection. These are simulated lifecycle tests.

Claude Code `2.1.311` is installed. A read-only print-mode discovery attempt returned `is_error: true` with **“Failed to authenticate: OAuth session expired and could not be refreshed”**. No live skill discovery or invocation was proven and no credentials were changed. Codex, Cursor, and OpenCode CLIs were not found. Current public conventions support the shipped file layouts, but all four providers require live application verification before compatibility claims. See [integration guide](docs/integrations.md).

## Documentation findings

Original docs omitted several actual behaviors and contained invalid standalone syntax/global-option placement. Remediation adds:

- A repository-wide [documentation map](docs/README.md).
- A canonical [CLI reference](docs/cli.md) with exact commands, inputs, outputs, exit behavior, examples, and trust boundaries.
- Updated installation/configuration/architecture/security/protocol/integration/release guides and utility README links.
- [Examples](examples/README.md), [contribution](CONTRIBUTING.md), [release checklist](RELEASE_CHECKLIST.md), [remediation summary](REMEDIATION_SUMMARY.md), and updated [progress](PROGRESS.md)/[milestones](milestone.md).
- `docs:check` validates local links and documented CLI paths using built `--help`.

The repository is the full agent-facing manual; `apps/docs` is optional and unnecessary for operation. Registry availability remains clearly marked as future/authorized only.

## Release engineering findings

- Release workflow is `workflow_dispatch` only, gated by exact `PUBLISH` and `npm-production`; ordinary pushes cannot publish.
- Provenance is enabled in publish config and Node registry setup. Protected environment and npm ownership/credentials are external and unverified.
- Publishing is sequential and non-atomic. [Release guide](docs/releasing.md) now documents stop/inspect/recover-only-missing behavior and forbids blind rerun or replacing published versions.
- Version updater was fixed and rehearsed. Exact package version remains `0.1.0`; no release version was changed.
- Release artifacts are local only. [Release checklist](RELEASE_CHECKLIST.md) is the authoritative gate list.

## Final evidence categories

### Verified working

All twenty implementations have concrete local execution evidence and unified CLI discovery; utility-level verdicts are two verified working and eighteen verified with limitations as listed above. Local package build; strict typing/lint/unit/integration/protocol checks; five local tarballs and strict consumers; integration filesystem lifecycle; local HTTP behavior; version-update rehearsal; source-linked documentation.

### Verified with limitations

Heuristic static analyses; bounded/redacted local HTTP utilities; Node 20/24 on macOS only; simulated agent lifecycle; local-only artifact installation; dependency audit at execution time; initial repository has no committed baseline.

### Not verified

Ubuntu/Windows CI, Node 22, exact Node 20.19.0, live provider loading/invocation, public registry availability/install, protected environment/credentials, release workflow execution, publication recovery in a real registry, public GitHub rendering/community workflows.

### Requires external action

Canonical repository/brand/npm ownership, remote CI, provider live tests, protected release configuration, final owner approval and explicit publication, registry verification, then publication-status updates. See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
