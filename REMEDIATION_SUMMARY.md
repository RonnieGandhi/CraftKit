# Remediation summary

This document records bugs discovered by the independent audit and their actual disposition. Detailed evidence and remaining release gates are in [AUDIT_REPORT.md](AUDIT_REPORT.md) and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). Original implementation history remains in [PROGRESS.md](PROGRESS.md).

## Bugs discovered and fixes implemented

1. **Partial integration writes and unsafe ownership updates.** All targets are now preflighted before writes; modified previously owned files remain in the manifest across reinstall/uninstall.
2. **Symlink filesystem escapes.** Added root-confined no-symlink parent/target write validation and applied it to all project-local artifact writers. Reads retain realpath containment and size limits.
3. **Unsafe manifest and overwrite behavior.** Integration manifests validate paths/hashes/duplicates; modified files and symlinks are retained. Handoffs use exclusive creation instead of silent overwrite. Decision pair creation cleans up a failed new Markdown write.
4. **Secret redaction leaks.** Seatbelt human/JSON output redacts full report strings; core assignment/Bearer redaction handles complete values. Docs distinguish trusted programmatic APIs from CLI output.
5. **Standalone executable nesting.** Fixed direct Diff Doctor, Handoff save/load/inspect/create, YAGNI check, and Seatbelt check workflows without changing unified command paths.
6. **Broken published type contracts.** Fixed CLI declaration paths, included declaration files, bundled core types into standalone declarations, and declared Commander runtime types. Added strict consumer compilation for all five tarballs.
7. **Packaging check blind spots.** Package checks now access declarations/assets and reject private workspace declaration imports and unexpected runtime/workspace dependencies. `tsdown` explicitly bundles Commander implementation.
8. **Configuration fields ignored.** Wired Diff Doctor base/severity, Complexity thresholds, YAGNI/Secret Guard/Scope Guard enable flags; documented actual precedence. Config default base applies only when config exists.
9. **Replay bounds.** Stop response transport at configured limit, retain truncation, close oversized proxy request bodies; tests assert truncation and bounded behavior.
10. **Protocol validation gaps.** Enabled standard Ajv formats, isolated validators per call, rejected unsupported versions/timestamps/missing evidence references/forbidden fields.
11. **Version synchronization.** Updates exact/caret/tilde workspace ranges, CLI constants/tests, and lockfile; isolated rehearsal confirmed all move to `0.2.0`.
12. **Git edge behavior.** `HEAD`-less staged initial diffs use empty tree, dash-prefixed base refs reject clearly, and tests accept supported Git wording.
13. **Cross-platform/install gaps.** CI matrix now targets Ubuntu/Windows/macOS on Node 20.19/22/24; Windows `.cmd` path/launch corrected; packed workflows beyond `--help` are exercised.
14. **Documentation drift.** Added full agent-oriented manual, documentation map, CLI contracts, security/trust limits, integration distinctions, release recovery, examples, and required reports. Docs checker validates links and command paths.

## New and expanded regression tests

- Integration: no partial writes, symlink roots, malformed manifests, simultaneous providers, modified-file retention across repeated reinstall/uninstall.
- Core: symlinked parent/target writes, complete redaction, empty-tree initial diffs, dash-prefixed refs, protocol repeat validation.
- Handoff: refuse overwrite/symlink and preserve corrupt originals; protocol timestamp/version/evidence/additional-property negatives.
- Replay: actual response truncation metadata and capture.
- Seatbelt: secret-bearing full JSON redaction.
- Configuration: Complexity config precedence, YAGNI disabled, Secret Guard disabled.
- Installation: actual standalone workflows, runtime imports, strict TypeScript consumers with library checking, provider assets/declarations.
- Documentation: local links and built CLI command-path validation.

Exact chronological test counts and commands are recorded in [PROGRESS.md](PROGRESS.md); the current release decision and later consolidation checks are in [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md). Intermediate failing runs were not counted as passes.

## Tests executed

- Baseline: `pnpm validate`, `pnpm test:integration`, `pnpm test:install`, `pnpm test:security`, `pnpm audit --prod`.
- During remediation: focused package suites, strict type checks, repeated builds, package checks, standalone artifact tests, protocol negatives, version-update rehearsal.
- Final: `pnpm release:check`, complete Node 20.20.2 unit suite and built CLI integration, artifact content/SHA inspection, docs checks.
- Provider: Claude Code version/help succeeded; read-only print-mode discovery failed authentication, so no live integration pass is claimed.

## Final consolidation corrections

A subsequent independent source review reproduced defects not covered by the original regression suite. The current tree adds focused fixes/tests for provider-parent symlink deletion, raw init/doctor directory creation, provider-scoped ownership paths, retained-manifest conflicts, Seatbelt human/Markdown command-token redaction, production Handoff/Decision validation, exclusive Decision Markdown and approval rollback, valid-HEAD staged-diff duplication, Diff Doctor severity validation, replay/webhook storage reads/pruning, Windows npm/pnpm launchers, and simultaneous JSON/Markdown rejection. Release packaging now inspects decompressed payloads and the manual workflow checks all five exact registry coordinates before its first publish. See [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md) and the appended [PROGRESS.md](PROGRESS.md) for actual final execution results; these summary entries alone are not verification evidence.

## Remaining limitations

- No local Ubuntu/Windows or Node 22 execution; remote CI required.
- No live Claude/Codex/Cursor/OpenCode skill loading verification; Claude authentication expired, other CLIs unavailable.
- No canonical repository/naming/ownership/protected environment/public registry verification or actual release workflow run.
- Static analysis is heuristic and bounded. Seatbelt is not a sandbox/interceptor; explicit HTTP destinations are not SSRF-safe by default; redaction and secret patterns are incomplete by nature.
- Root no-symlink checks reduce but do not replace OS-level race isolation. Publishing multiple packages remains non-atomic and needs owner-managed recovery if partially successful.
- The repository had no commits at audit start, so the saved filesystem baseline is the change reference; `milestone.md` appeared externally during the audit and was preserved before being updated at the owner's request.
