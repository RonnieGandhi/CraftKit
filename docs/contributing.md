# Contribution guide

Start with the smallest package that owns the behavior. Read the [documentation map](README.md), [architecture](architecture.md), and [canonical CLI reference](cli.md). Add failing tests first where practical, implement strict TypeScript, then run targeted tests and `pnpm validate`; also run `pnpm test:integration` and `pnpm test:install` for CLI/package changes. Do not create placeholder packages or fake telemetry/provider behavior.

A utility needs exported programmatic APIs, a CLI registration where appropriate, human and JSON-compatible structured results, input/error/security tests, a README linked from the [utility index](tools/README.md), and a command contract in the [CLI reference](cli.md). Use `@craftkit/core` for common contracts rather than copying filesystem/redaction/Git logic. Avoid dependencies unless they materially improve correctness.

Review the actual diff. Test invalid repositories, corrupt JSON, hostile paths, redaction, bounded input, and clean package consumers for relevant changes. Document what analysis cannot know. New protocol breaking changes require a new major version; new agent configuration must cite official current conventions and distinguish simulated from live verification.

Maintainers handle releases manually after authorization. Never publish, tag a public release, create external accounts, or commit/push automatically during ordinary development. Use [release preparation](releasing.md) and the [release checklist](../RELEASE_CHECKLIST.md).
