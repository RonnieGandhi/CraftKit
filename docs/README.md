# CraftKit documentation map

The repository is the complete CraftKit manual; no documentation website is required. All paths below are relative to the repository and usable by coding agents.

## Start and operate

1. [Project overview and 60-second workflow](../README.md) — product scope, local installation, limitations.
2. [Getting started](getting-started.md) — shortest reproducible source-checkout path.
3. [Installation and onboarding](installation.md) — future registry commands, local tarball verification, Windows notes, standalone packages.
4. [CLI reference](cli.md) — canonical commands, input/output, exit behavior, workflows, and boundaries for all 20 utilities.
5. [Configuration](configuration.md) — `.craftkitrc.json` fields and precedence.

## Understand contracts and safety

- [Architecture](architecture.md) — package boundaries, build/distribution model, integration lifecycle.
- [Security model](security.md) — filesystem, command, secret, protocol, and network trust boundaries.
- [Protocols](protocols.md) — four JSON Schemas, provenance, versioning, validation.
- [Agent integrations](integrations.md) — Claude Code, Codex, Cursor, and OpenCode paths, installation lifecycle, live-vs-simulated verification.
- [Utility documentation index](tools/README.md) — each utility's implementation-specific API, examples, and limitations.
- [Runnable examples](../examples/README.md) — local protocol/log/diff inputs.

## Contribute and release

- [Contribution guide](../CONTRIBUTING.md) and [development workflow](contributing.md).
- [Security reporting](../SECURITY.md), [code of conduct](../CODE_OF_CONDUCT.md), and [MIT license](../LICENSE).
- [Final release handoff](../FINAL_RELEASE_READINESS.md) — current evidence, limitations, external gates, and release recommendation.
- [Release preparation](releasing.md) — versioning, authorization, provenance, partial-publication recovery.
- [Independent audit](../AUDIT_REPORT.md) — findings, feature matrix, evidence, limitations.
- [Release checklist](../RELEASE_CHECKLIST.md) — owner, agent, external-service, and authorization gates.
- [Implementation and verification history](../PROGRESS.md) — original claims preserved plus independent results.
- [Product milestones](../milestone.md) — roadmap status and launch responsibilities.
- [Changelog](../CHANGELOG.md) — user-visible changes.

The optional `apps/docs/index.html` is not a prerequisite and is not the source of truth. Built-in `craftkit <command> --help` is authoritative for the installed version's option spelling; this documentation describes repository version `0.1.0`.
