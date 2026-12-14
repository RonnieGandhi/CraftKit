# CraftKit authoritative release checklist

**Current decision: BLOCKED — EXTERNAL VERIFICATION.** The final local gate passes; the current candidate remains unapproved `0.1.0`. Do not publish it or any other version until every applicable gate below has evidence. Local engineering completion is not publication or release authorization. See [final release handoff](FINAL_RELEASE_READINESS.md), [audit](AUDIT_REPORT.md), and [release procedure](docs/releasing.md).

Status language: **Complete** means performed with cited local evidence; **Awaiting owner**, **Awaiting external verification**, and **Blocked** are not completed. “Published” may be used only after registry evidence exists. No npm package or GitHub release has been published/created, and no public registry installation has been verified.

## 1. Coding-agent tasks

### Completed locally

- [x] Inspect the workspace, all 20 utilities, protocols, integrations, package manifests, CI/release scripts, examples, and documentation.
- [x] Preserve the original 39-file/312-test baseline and post-remediation 39-file/323-test history in [PROGRESS.md](PROGRESS.md).
- [x] Implement and regression-test the remediations recorded in [REMEDIATION_SUMMARY.md](REMEDIATION_SUMMARY.md).
- [x] Exercise local global-prefix installation, `npm exec`, four standalone executables/APIs, and strict TypeScript consumers from actual tarballs.
- [x] Canonicalize `milestone.md`, validate local links/documented command paths, and distinguish simulated from live provider behavior.
- [x] Add direct five-tarball content/dependency/export/asset/secret inspection and an already-published-version release preflight with regression tests.
- [x] Prepare nine-job OS/Node CI and a manual-only `PUBLISH`/`npm-production` publication workflow with provenance configuration and non-atomic recovery instructions.
- [x] Perform no commit, tag, push, npm publication, GitHub release, or destructive Git operation.

### Required before requesting authorization

- [x] Obtain complete `pnpm install --frozen-lockfile` and `pnpm release:check` results from the final reviewed source; 41 files/345 unit tests, 3 integration files/14 tests, environment and dependency audit are recorded in [PROGRESS.md](PROGRESS.md).
- [x] Regenerate and directly inspect all five final tarballs; archive SHA-256 values, no embedded source text/workspace ranges/unexpected files, and payload secret results are recorded in [PROGRESS.md](PROGRESS.md).
- [x] Confirm the final documentation/count/status changes with `pnpm docs:check` and a case-sensitive `milestone.md` path check.
- [ ] Present Ronnie the exact candidate, five-package list, evidence, limitations, and unresolved external gates; stop for approval.

## 2. Ronnie's account, ownership, and product decisions

- [ ] Review material findings, current limitations, Handoff exclusive-creation behavior, public CLI/API semantics, and intended compatibility claims.
- [ ] Choose canonical GitHub owner/organization, repository slug, visibility, default branch, and administrators.
- [ ] Decide whether **CraftKit** remains the public brand after legal/trademark/ecosystem review; registry 404s are not clearance.
- [ ] Confirm ownership and intended use of `craftkit`, `@craftkit/diff-doctor`, `@craftkit/handoff`, `@craftkit/yagni-police`, and `@craftkit/seatbelt`; configure organization/maintainers/access as needed.
- [ ] Approve the exact release version (currently unapproved `0.1.0`) and five-package list.
- [ ] Decide whether live provider verification is mandatory for launch. Until completed, public claims must remain simulated/filesystem-only.
- [ ] Configure protected `npm-production` with required reviewers and the narrowest trusted-publishing or credential policy. Never expose credentials in chat, source, artifacts, or logs.
- [ ] Separately authorize source push, publication, tags/GitHub release, visibility changes, and launch communications; none is implied by another.

## 3. External CI and provider tests

- [ ] Create/configure the canonical repository, branch protection/rules, Actions permissions, issues/PRs, and private vulnerability reporting.
- [ ] Replace clone/help placeholders and add canonical package `repository` metadata only after ownership is chosen; push reviewed source only with authorization.
- [ ] Run actual Ubuntu, Windows, and macOS jobs on Node **20.19.0, 22, and 24**. Require all nine jobs and their install/docs/integration/package/security/audit logs to pass; YAML presence is not evidence.
- [ ] On Windows, verify `.cmd` shims, paths, junction/symlink behavior, Unicode/CRLF, temporary prefixes, permissions, and global installation.
- [ ] Run live project-level discovery/invocation for Claude Code, Codex, Cursor, and OpenCode with valid owner-controlled credentials and synthetic fixtures; record exact versions/results. No provider currently has live evidence.
- [ ] Validate real GitHub environment protection and npm publishing setup without publishing where supported.
- [ ] Refresh the production dependency audit at release time; registry vulnerability results can change.

## 4. Actions requiring explicit release authorization

- [ ] If changing the version, run `pnpm release:version -- <approved-version>`, review all source/manifest/lockfile changes, then rerun frozen install and the full release gate.
- [ ] An authorized maintainer dispatches `.github/workflows/release.yml` with the exact manifest version and `confirm=PUBLISH`; protected-environment approval remains required.
- [ ] Require the all-five already-published-version preflight to succeed. Existing coordinates or registry/network uncertainty must stop before the first publish.
- [ ] Monitor all five sequential publishes; registry transactions are not atomic.
- [ ] On partial publication, **stop**. Query exact coordinates, coordinate with the npm owner, and publish only confirmed-missing packages after renewed authorization. Never replace a published version; corrections need a new version.
- [ ] Create tags/GitHub release only under separate authorization, with notes linked to evidence and limitations.

## 5. Post-publication verification

- [ ] Verify `npm view <package>@<version> version`, provenance/attestations, maintainers, and package pages for all five packages.
- [ ] Install public `craftkit` into clean global and `npm exec` environments; exercise representative workflows.
- [ ] Install all four public standalone packages; verify binaries and versions, APIs, strict declarations, and provider assets.
- [ ] Compare public artifacts with the approved local candidates and inspect public installation/documentation paths.
- [ ] Only after evidence, update documentation from “not published” to actual registry/version status and record the GitHub release if separately created.
- [ ] Monitor installation/provider issues and triage real-user feedback; download/star counts are not correctness evidence.

Local implementation and packaging evidence does not substitute for remote platforms, live providers, external ownership, release authorization, or public registry verification. Static analysis is heuristic, Seatbelt is not a sandbox/interceptor, and explicit HTTP destinations require caller trust decisions.
