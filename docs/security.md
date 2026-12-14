# Security model

CraftKit handles source code, credentials, command lines, and captured HTTP data. Its trust boundary is the local repository and explicitly supplied files/endpoints. This page describes controls, not a guarantee of complete safety. Utility-specific caveats are linked from the [CLI reference](cli.md) and [utility index](tools/README.md).

## Filesystem

- Lexical root-relative checks reject absolute paths and `..` traversal. Safe reads reject symlink components, resolve the real path, require containment and a regular file, and enforce size limits before reading. Recursive discovery skips symlinks.
- Root-confined writes reject symlinked parent directories and symlink targets. Atomic replacement avoids partially written files. These checks reduce accidental and malicious path escapes; they are not a race-proof operating-system sandbox.
- Handoffs use exclusive creation and never overwrite an existing file. Integration installation preflights all conflicts before writing. Uninstall removes only unchanged manifest-owned regular files; modified files and symlinks are retained.
- Context Pack, Scope Guard, decisions, environment examples, recordings, and webhooks use the same root-confined write boundary. Scope capture alone intentionally replaces its baseline. Source utilities never revert source or silently delete prompts/files.

Relevant implementation: `packages/core/src/fs.ts`, `packages/cli/src/onboarding/integrations.ts`. Regression coverage includes traversal, escaping symlinks, partial conflicts, malformed manifests, and modified-file retention.

## Commands and processes

Git and subprocess helpers use argument arrays with `shell: false`. Command Doctor executes only an explicitly requested allowlisted executable with bounded timeout/output; observation mode never executes. `--run` still permits the named program's own side effects.

Seatbelt parses commands explicitly submitted to it. It never executes those commands or substitutions and is **not a sandbox or universal command interceptor**. Audit mode only reports. Enforced denial sets exit 2 only in the calling adapter. A clean result is not proof that a command is safe.

## Secrets and logs

Secret Guard is offline pattern/entropy analysis with provider rules, private-key detection, configurable exclusions/suppressions, and redacted evidence. It cannot find every credential and suppression can hide a real one. Findings default to exit 1; operational failures exit 2. `secretGuard.enabled: false` fails explicitly rather than pretending a scan occurred.

Sensitive headers/body fields are redacted before persistence and output. Seatbelt human/JSON reports redact complete command/evidence/explanation strings. Environment reports redact conventional sensitive names and schema-marked variables. Programmatic APIs may intentionally return supplied input for trusted embedding; do not serialize untrusted input without applying the CLI's redaction policy.

Handoffs, decision journals, context packs, recordings, webhooks, and audit logs may still contain sensitive source context. Review before sharing and keep their conventional `.craftkit` paths out of version control. `test:security` scans the working tree; zero findings is not proof that no secrets exist.

## Network utilities

Webhook listener binds only to loopback. Replay recording proxy binds to `127.0.0.1`. Request/response bodies and retained capture counts are bounded; oversized responses stop at the configured boundary and retain truncation metadata. Sensitive headers/body fields are redacted before storage. Redirects are not followed.

Replay capture/playback uses an explicit or previously recorded HTTP(S) target. Webhook replay requires an explicit target. Credentials/fragments in targets are rejected. **These are deliberate outbound-request features, not SSRF protection.** Do not pass untrusted destination URLs, expose the operations to untrusted users, or target cloud metadata/internal control planes. Proxy forwarding of inbound hop-by-hop and application headers deserves the same caution as any local debugging proxy.

No tool performs remote source upload, mandatory LLM calls, telemetry, database access, Docker execution, or external-service setup.

## Protocols and analysis

Four draft-07 JSON Schemas use Ajv with standard format validation. Tests validate examples and reject unsupported versions, malformed timestamps, missing recorded-evidence references, and forbidden extra fields. Additive optional fields are a 1.x compatibility decision only where the schema allows them; unknown future major versions are not silently accepted.

AST/text analyses are deterministic heuristics, not semantic/runtime safety proofs. Racecheck's “confirmed” confidence refers to a syntactic pattern, not an observed runtime race. No static report establishes that code is secure, correct, or fully tested.

## Dependency and release security

`pnpm audit --prod` is run in the release gate; registry results change over time. Public runtime dependencies are limited to Commander for TypeScript declarations; other implementation dependencies are bundled. Direct archive validation rejects workspace/file/link ranges in every dependency section, unexpected runtime dependencies, tests/fixtures/internal TypeScript source, unexpected members, and source maps containing source text. It also secret-scans decompressed payload text; this heuristic check is not proof that no secrets exist. Release is manual-only, requires `PUBLISH` plus the protected `npm-production` environment and an all-five already-published-version preflight, and has never been executed by this audit. See [release preparation](releasing.md) and [release checklist](../RELEASE_CHECKLIST.md).
