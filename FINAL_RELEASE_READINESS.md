# CraftKit final release-readiness handoff

**Consolidation date:** 2026-12-13  
**Candidate:** unapproved `0.1.0` working pre-release  
**Local environment:** macOS arm64, Node 24.16.0, pnpm 12.11.2, npm 11.13.0, Git 2.50.1  
**Final recommendation:** **BLOCKED — EXTERNAL VERIFICATION.** The final local release gate passes; owner and external gates independently remain open. Do not publish or announce a public release yet.

This is the current handoff, not a replacement for the dated [independent audit](AUDIT_REPORT.md), [remediation record](REMEDIATION_SUMMARY.md), or chronological [PROGRESS.md](PROGRESS.md). [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) is the authoritative actionable checklist. The canonical tracker is [milestone.md](milestone.md).

## 1. Executive summary

All 20 utilities have concrete implementations, local tests, CLI routes, and documented limitations. The independent audit's original 39 files/312 tests were followed by 39 files/323 tests after remediation. Final consolidation added release-payload and publication-preflight coverage; the latest complete counts are recorded in [actual test results](#6-actual-test-results) after the final run.

Consolidation found additional defects beyond the earlier reports. Two high-severity filesystem escapes—provider-parent symlinks during uninstall and raw `init`/`doctor --fix` directory creation—were reproduced and fixed with regressions. Other corrections cover ownership scope, retained-manifest conflicts, Seatbelt human output, production protocol validation, staged-diff duplication, severity validation, replay/webhook storage, Decision pair writes, Windows launchers, release-payload inspection, declaration maps, and publication preflight. A synthetic Bearer fixture also made the initial final `release:check` fail; it now has a narrow detector-specific suppression, not a disabled scan. No issue is called resolved solely from a summary; final status depends on the complete rerun below.

Local evidence cannot establish canonical ownership, remote platform compatibility, live agent loading, protected publishing, or public installation. Those gates, plus Ronnie's explicit approval, remain open. **No npm package is published, no public registry installation is verified, no GitHub release exists, and no commit/tag/push was created.**

## 2. Current repository version and source state

The root and all 22 workspace manifests are `0.1.0`; the five public candidates use the same version and synchronized CLI literals. The isolated `0.2.0` updater exercise was only a rehearsal and did not change this repository or publish a release.

The local Git repository has **no commits, no remotes, and no tags**; project files began this review untracked. Existing work was preserved using pre-review SHA-256 checksums. Generated artifacts are local outputs only. The exact candidates are:

1. `craftkit`
2. `@craftkit/diff-doctor`
3. `@craftkit/handoff`
4. `@craftkit/yagni-police`
5. `@craftkit/seatbelt`

The other 17 packages remain private. Public manifests currently lack canonical `repository` metadata because the repository owner/URL is undecided.

## 3. Final implementation status

**Implementation: complete for the reviewed pre-release scope. Local verification: passing/failing exactly as reported in section 6. External release verification: incomplete. Owner authorization: absent. Published: no.**

The utilities are deterministic local tools with documented heuristic and trust boundaries, not proof of semantic correctness, runtime safety, or universal agent enforcement. Four provider layouts are installed and lifecycle-tested as filesystem simulations; none has live loading/invocation evidence.

## 4. All 20 utility statuses

“Verified with limitations” means real implementation and representative local execution, with the stated boundary. It does not mean a stub. The detailed audit evidence is in [the feature matrix](AUDIT_REPORT.md#feature-verification-matrix).

| Utility | Status | Implementation evidence and remaining boundary |
| --- | --- | --- |
| Handoff | Locally verified working | JSON/Markdown, migration, provenance validation, exclusive storage; unified/standalone workflows. `--executed` is agent-reported, not captured execution. |
| Diff Doctor | Verified with limitations | Unified-diff lexical/API/dependency heuristics; direct CLI package. Not semantic review. |
| YAGNI Police | Verified with limitations | Added-line text/limited JS/TS checks and config tests. No reachability/requirements proof. |
| Complexity Check | Verified with limitations | TypeScript AST metrics and threshold precedence tests. Maintainability only. |
| Blast Radius | Verified with limitations | Literal TS/JS module resolution and reverse graph. Dynamic/runtime dependencies are outside scope. |
| Test Me Maybe | Verified with limitations | Changed-function and test-text suggestions. Not coverage proof. |
| Racecheck | Verified with limitations | Syntactic read/check–await–write patterns. Not observed runtime race detection. |
| Failure Finder | Verified with limitations | Promise/call/retry/partial-effect AST heuristics. No client-default/business-invariant knowledge. |
| Replay | Verified with limitations | Real local HTTP capture/proxy/play/compare with bounds/redaction. Explicit targets are trust decisions, not SSRF protection. |
| Breadcrumbs | Locally verified working | Decision JSON/Markdown journal, CLI, and explicit approval. Approver identity is supplied, not externally authenticated. |
| Context Pack | Verified with limitations | Local ranking, exclusions, manifest/Markdown and bounded/symlink tests. Relevance is heuristic. |
| Seatbelt | Verified with limitations | Non-executing parser/policy analysis and redacted reports. Not a sandbox or interceptor. |
| Secret Guard | Verified with limitations | Offline patterns/entropy, suppressions and redaction. Cannot find every credential; suppressions can hide real ones. |
| Scope Guard | Verified with limitations | Hash baselines and Git/filesystem comparison. Not provenance or sandboxing. |
| Token Diet | Verified with limitations | Actual telemetry, size, and duplicate analysis. No invented usage/savings. |
| Loop Detector | Verified with limitations | Bounded JSON/JSONL no-progress detection. Only logged progress is visible. |
| Context Pruner | Verified with limitations | Bounded duplicate/log/repetition advice. Read-only; no deletion. |
| Env Doctor | Verified with limitations | Dotenv/schema/example analysis and redacted writer. Unused-variable detection is static. |
| Webhook Inspector | Verified with limitations | Loopback capture/filter/limit/replay tests. Outbound replay targets require trust. |
| Command Doctor | Verified with limitations | Observation diagnostics and explicit bounded runner. Pattern explanations are not root-cause proof; `--run` has side effects. |

Summary: 2 locally verified working, 18 verified with limitations, 0 known stubs. Platform/provider/registry status is separate.

## 5. Remediation verification matrix

Results below combine source/test tracing with the executed suites, not the remediation summary alone. “Regression” names the controlling test or installation harness.

| Finding / original defect | Current implementation | Regression and actual result | Remaining limitation |
| --- | --- | --- | --- |
| CK-01: integration conflicts could leave partial writes and lose modified ownership | `packages/cli/src/onboarding/integrations.ts`: full target/manifest/`AGENTS.md` preflight before writes; prior owned hashes retained for modified entries | `packages/cli/test/onboarding.test.ts`: conflict/no-partial-files, repeated reinstall/uninstall and all-provider cases; passed | Concurrent multi-process writes are not transactionally locked. |
| CK-02: symlinked parents/targets could redirect writes | `packages/core/src/fs.ts`: lexical/realpath containment, no-symlink parents/targets, atomic writes; integration and artifact writers use rooted helpers | Core and integration symlink fixtures prove external directories remain unchanged; passed | Reduces path attacks but is not an OS race-proof sandbox. |
| CK-06: malformed ownership entries/unsafe uninstall | `integrations.ts`: version/provider/path/hash/duplicate validation; uninstall only unchanged regular files | malformed traversal manifest, modified files, symlink and repeated-uninstall tests; passed | Manifest is local integrity metadata, not authenticated provenance. |
| CK-03: secrets in Seatbelt human/JSON evidence | `packages/core/src/security.ts` complete assignment/Bearer redaction; `packages/seatbelt/src/index.ts` recursively redacts structured report strings | `packages/seatbelt/test/cli.test.ts` full JSON and human-output paths; core redaction tests; passed | Pattern redaction is inherently incomplete; trusted programmatic APIs may return supplied input. |
| CK-05: Handoff silently overwrote existing files | `packages/handoff/src/serialization.ts` and core `writeNew`: exclusive `wx`, symlink rejection | `packages/handoff/test/handoff.test.ts`: corrupt original retained and overwrite/symlink refused; passed | Users must deliberately move/review an old file before replacement. |
| CK-07: Replay response continued past bounds/lost truncation | `packages/replay/src/index.ts`: request limit, response destroy at boundary, preserved `bodyTruncated`, proxy 413/close | `packages/replay/test/replay.test.ts`: local HTTP truncation/capture/timeout/target tests; passed | Proxy overrun transport behavior and platform networking need remote CI; no untrusted-target SSRF filter. |
| CK-08: accepted config fields were ignored | `packages/core/src/config.ts` plus Diff Doctor, Complexity, YAGNI, Secret Guard, Scope Guard and Seatbelt CLIs | Complexity config/CLI precedence and disabled-state tests in corresponding package suites; passed | Defaults and exit behavior differ intentionally by utility; read each CLI contract. |
| CK-09: formats ignored and repeated schema compilation failed | `packages/core/src/schema.ts`: per-call Ajv plus `ajv-formats`; protocol negative validators | `scripts/validate-protocols.mjs`, `packages/handoff/test/schema.test.ts`: valid examples, bad version/time/evidence/additional properties; passed | Draft/schema compatibility does not validate semantic truth of agent claims. |
| CK-04: standalone executables had invalid nested routes | Standalone `src/bin.ts` registration with direct/descendant leaf commands; unified routes unchanged | `scripts/test-install.mjs`: all four actual packed binaries, workflows, APIs and strict consumers; passed | These are Node executables, not native OS binaries. |
| Package types/declarations and workspace leakage | Public conditional exports; bundled declarations; Commander sole runtime dependency; direct archive checks | All five strict `skipLibCheck:false` consumers and archive inventory/reference checks; passed | Packed `devDependencies` contain normalized registry version ranges but are not installed as runtime dependencies; runtime `@craftkit/*` imports are rejected. |
| CK-10: version updater missed ranges/CLI/lockfile | `scripts/version.mjs`; root/manifest/CLI checks in `scripts/check-version.mjs`; standalone `--version` assertions | Prior isolated 0.2.0 rehearsal; current 0.1.0 check and packed standalone versions passed | Updater writes multiple files before lockfile refresh; inspect partial changes on failure. No version changed during consolidation. |
| CK-11: initial `HEAD`-less Git and dash refs | `packages/core/src/git.ts`: empty-tree index diff, unsafe base rejection | `packages/core/test/core.test.ts`: staged initial content, untracked exclusion and dash base; passed on Node 24; historical Node 20 pass recorded | Unstaged untracked files remain outside Git diff analysis; use working-tree secret scan. |
| Windows executable handling | `scripts/test-install.mjs`: root `.cmd`, `cmd.exe`; CI OS matrix | Static path/launch review and Unix execution pass; Windows regression runs only in configured CI | **Not verified on Windows.** Junctions, CRLF, Unicode and permissions await CI. |
| Documentation links/command paths | `scripts/check-docs.mjs`; canonical lowercase milestone; CI now calls docs and built-CLI tests | Initial final run: 229 links/98 files/83 unified CLI paths passed; latest counts in section 6 | External URLs, every example option, live registry commands and provider invocation are not proven by help-path checks. |
| Final gate synthetic fixture caused secret scan failure | Detector-specific `craftkit-ignore:generic-bearer` on synthetic core/archive fixtures | Focused security scan: 288 files, zero unsuppressed findings, then 4 documented synthetic suppressions; final count in section 6 | Suppression is a review exception, not proof that all fixtures or repository content are harmless. |
| Tarball payload omitted from content/secret validation | `scripts/check-artifacts.mjs`: exact five archives, regular files, bounded extraction, member allowlist, dependencies/exports/assets, workspace references and decompressed secret scan | `tests/release-scripts.test.ts`: real tarballs, source-map and secret rejection; direct final artifact inspection | Heuristic scan cannot prove absence of secrets; compressed/expanded bounds are deliberate safety limits. |
| Declaration maps embedded source text | Public builds call `scripts/remove-declaration-maps.mjs`; archive checker rejects nonempty `sourcesContent` | Real-tarball regression passed; final candidates contain no declaration maps | Internal source maps may remain in private build output; public payload is the controlled boundary. |
| Existing version could cause partial sequential publication | `scripts/check-registry-versions.mjs` invoked before first publish in manual workflow | Mocked exact five 404s, existing second package and network uncertainty tests; fail closed before publish | Lookup-to-publish race/non-atomic registry behavior remains; recovery requires owner coordination. No real registry check performed locally. |
| Final consolidation: uninstall followed replaced provider-parent symlinks; init/doctor used raw mkdir | Core `assertSafeReadPath`/`unlinkSafe`; integration safe reads; root-confined onboarding preflight | Replaced `.claude` symlink preserves every external file; symlinked `.craftkit` leaves external fixture empty; focused onboarding tests passed | Check-then-act paths still are not an OS race-proof sandbox. |
| Final consolidation: manifest could claim unrelated in-root files; partial retained manifest allowed new conflicts | Provider asset allowlist in `readManifest`; every conflict aborts before writes | Unrelated `package.json` retained; new unowned conflict plus retained file reports failure and creates no missing skills | Local manifest remains untrusted input requiring validation, not ownership proof. |
| Final consolidation: Seatbelt human/Markdown executable token leaked secrets | `redactSecrets(item.command)` in `packages/seatbelt/src/index.ts` | Secret-bearing executable token tests for human and Markdown output passed | Trusted programmatic API remains intentionally unredacted. |
| Final consolidation: production Handoff/Decision parsers diverged from schemas | Strict RFC3339 timestamps, integer exit codes, nonblank references, unique nonempty tags; exclusive Decision Markdown and approval rollback | Production parser and store regressions; 22 delegated focused tests passed | Strict Risk Report/Tool Result schemas are base envelopes; extended utility output requires mapping, documented in `docs/protocols.md`. Cross-file rollback failure is surfaced. |
| Final consolidation: valid-HEAD staged changes duplicated | `packages/core/src/git.ts`: separate cached diff only for unborn HEAD | Core test now stages after a valid commit and asserts exactly one patch block | Unstaged untracked files remain excluded from Git diff. |
| Final consolidation: severity prototype names bypassed finding gates | Own-property validation and typed rank lookup in Diff Doctor CLI | `toString`, `constructor`, and arbitrary invalid values reject before analysis | Other heuristic analysis boundaries remain. |
| Final consolidation: replay/webhook storage reads followed symlinks; reads/pruning lacked containment | Bounded `readText` and `unlinkSafe` for recordings/webhooks | File/parent symlink regressions preserve external fixtures; focused tests passed | Concurrent storage replacement is not fully race-proof. |
| Final consolidation: bare npm/pnpm failed on Windows harness | `scripts/select-command.mjs` used by install/pack/version scripts | Four platform-selection/quoting tests passed | Actual Windows end-to-end behavior remains not verified. |
| Final consolidation: simultaneous JSON/Markdown contradicted docs | Unified CLI rejects both flags before loading/running a command | Built-CLI regression added | Documentation checks still do not execute arbitrary examples. |

## 6. Actual test results

Historical results are preserved: original baseline **39 files/312 tests**; post-remediation verification **39 files/323 tests**. The final consolidation adds 22 regression tests across release scripts, onboarding/filesystem behavior, protocol/Decision handling, redaction, storage, severity and Windows launch selection. The complete final execution results, after all documentation/code changes, must be read from the final run recorded below and in [PROGRESS.md](PROGRESS.md).

| Gate | Current final result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed; lockfile up to date |
| ESLint and strict TypeScript | Passed in the complete final release gate |
| Unit suite | **41 files/345 tests passed** in the complete final release gate |
| Protocol positive/negative checks | Passed for four examples and negative cases |
| Workspace builds | All 22 passed after public declaration-map cleanup |
| Built CLI integration | **3 files/14 tests passed**, including the original five scenarios |
| Direct archive content/secret validation | Passed for exactly five final candidates; 62 CLI and seven files per standalone; real-tarball regressions passed |
| Global install and `npm exec` | Passed from final local tarballs |
| Four standalone binaries/APIs/strict TS consumers | Passed from final local tarballs, including version assertions |
| Documentation | Final handoff validation: 254 links/99 files/83 unified CLI paths passed; the full gate earlier passed 248 before final evidence links were added |
| Working-tree Secret Guard | Final gate: 295 files/23,799 lines scanned, zero unsuppressed findings, four documented synthetic suppressions |
| `pnpm audit --prod` | No known vulnerabilities at focused execution time |
| Complete `pnpm release:check` | **Passed end to end** on the final consolidation code |

Intermediate failures are preserved in PROGRESS.md and were not counted as passing evidence.

## 7. Packaging verification

The initial final run generated exactly five local `0.1.0` candidates and exercised global-prefix `craftkit`, `npm exec`, all four standalone workflows, runtime API imports, and strict NodeNext TypeScript consumers. Packed runtime dependencies were limited to Commander; manifests had no `workspace:` ranges; exports, declarations, executable mappings, and provider assets existed.

The final direct gate prints fresh archive hashes. The archive checker rejects extra/missing candidates, unsafe paths, non-regular files, internal source/tests/dependency trees, non-registry dependency ranges, unexpected runtime dependencies, missing exports/types/bins/assets, embedded source text, and unsuppressed payload secret findings. It also emits SHA-256 values for the actual `.tgz` files. Final values are recorded in [PROGRESS.md](PROGRESS.md#final-consolidation--2026-12-13) after the complete run.

Local tarball success is **not** public registry installation, package-page verification, or provenance verification.

## 8. Documentation consistency

- `milestone.md` is the single canonical filename; an exact directory-entry check confirmed the capitalized path is absent. The docs checker requires the lowercase path and this handoff.
- Historical 312 and post-remediation 323 counts are retained in chronological context; latest actual results control the final decision.
- `0.1.0` remains the actual unapproved version; `0.2.0` is described only as an isolated updater rehearsal.
- README, CLI, integration, audit, changelog and release documentation distinguish local/simulated evidence from live provider and public registry behavior.
- The milestone tracker uses only Complete, In progress, Blocked, Awaiting owner, and Awaiting external verification. Engineering subtask completion is not whole-milestone completion.
- No document may claim publication, a GitHub release, remote CI, protected environment configuration, or registry installation without new evidence.

## 9. Security limitations

Filesystem containment is not a race-proof OS sandbox. Redaction and secret detection are heuristic, and narrow fixture suppressions require review. Handoffs, decisions, recordings, context packs, webhooks and audit logs can contain sensitive context. Seatbelt is not a sandbox/interceptor; Command Doctor `--run` executes real side effects. Replay/webhook outbound destinations are explicit trust decisions, not SSRF-safe input. Static AST/text analysis is not semantic/runtime proof. Release actions use major-version action tags rather than immutable commit SHAs; pinning remains supply-chain hardening work. Production audit and registry checks are time-sensitive.

## 10. Cross-platform verification status

| Gate | Required evidence | Status |
| --- | --- | --- |
| GitHub repository | Canonical public repository and reviewed source | Not verified |
| Repository naming | Ownership, slug and brand decision | Not verified |
| Linux CI | Passing Ubuntu jobs | Not verified |
| Windows CI | Passing Windows jobs and executable/filesystem behavior | Not verified |
| macOS CI | Actual hosted macOS jobs; local macOS is not remote CI | Not verified |
| Node 20.19 | Actual CI execution | Not verified; historical local Node 20.20.2 tests are not exact 20.19.0 |
| Node 22 | Actual CI execution | Not verified |
| Node 24 | Actual CI execution | Not verified remotely; local 24.16.0 evidence exists |
| Claude Code | Live skill loading/invocation | Not verified; prior 2.1.311 discovery failed expired OAuth |
| Codex | Live skill loading/invocation | Not verified |
| Cursor | Live integration verification | Not verified |
| OpenCode | Live integration verification | Not verified |
| npm ownership | Verified ownership/maintainers for all five names | Not verified |
| Protected publishing | Actual GitHub environment/reviewer/credential configuration | Not verified |
| Public installation | Actual registry global/npm exec/standalone installation | Not verified; no packages published |

Until live provider tests occur, compatibility claims must be limited to shipped file conventions and simulated lifecycle behavior. They must not promise that applications discover, load or invoke CraftKit successfully.

## 11. Provider integration status

Preflight, conflicts, force behavior, simultaneous providers, ownership manifests, modified-file retention, uninstall and symlink rejection are locally implemented and regression-tested. Assets are bundled in the CLI tarball. Claude Code authentication expired during a prior read-only discovery attempt; the other provider CLIs were unavailable. No live provider pass is claimed. [Integration details](docs/integrations.md) define the required follow-up.

## 12. Release workflow status

**Static configuration reviewed; external configuration and execution not verified.** The release workflow has only `workflow_dispatch`, exact `confirm == 'PUBLISH'`, `npm-production`, read-only contents plus OIDC token permission, manifest/CLI version checks, full local gate, all-five registry preflight, and sequential publication of the exact five candidates. Ordinary pushes cannot publish. Provenance is configured in public manifests and registry setup.

Publication remains non-atomic. Recovery instructions require stopping, querying exact coordinates, renewed owner authorization, and publishing only confirmed-missing packages; npm versions cannot be replaced. The preflight reduces avoidable partial publication but cannot eliminate lookup/publish races. Workflow success alone would not prove registry/provenance/install correctness; section 5 of the checklist remains mandatory. No release was executed.

## 13. Remaining owner actions

Ronnie must decide/perform:

1. Canonical GitHub owner, slug, visibility, administrators, and CraftKit public brand.
2. npm organization/package ownership and maintainers for all five names.
3. Exact release version/list, public API/CLI/Handoff semantics, and acceptable limitations.
4. Whether live provider verification is a mandatory launch gate; otherwise retain explicit simulated-only claims.
5. Protected `npm-production`, reviewers, and trusted publishing or narrow credential configuration without exposing secrets.
6. Separate authorization for source push, publication, tags/GitHub release, visibility, and launch communications.
7. After publication, registry/provenance/install verification and only then publication-status updates.

The full actionable matrix is [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

## 14. Final release recommendation

**BLOCKED — EXTERNAL VERIFICATION.** The complete final local release gate passes from the finished source. Public release remains blocked until every owner/external gate in the checklist has evidence. This report is not release authorization. Do not publish, tag, push, create a GitHub release, or change visibility during this consolidation.
