# Architecture

CraftKit is a pnpm monorepo of ESM TypeScript packages targeting Node.js 20.19+. Each utility owns its analysis/I/O, Commander registration, tests, and README. `craftkit` composes those registrations without a runtime plugin framework.

## Boundaries and data flow

```text
Claude Code · Codex · Cursor · OpenCode · custom agents · humans
                              │
                       portable skills / CLI
                              │
                       craftkit unified CLI
                              │
         ┌────────────────────┼────────────────────┐
         │                    │                    │
 independent utility packages  shared core     versioned protocols
         │                    │                    │
    local files/Git/HTTP   safe I/O + output    JSON Schema + Markdown
```

- `@craftkit/core` contains shared contracts, Git diff parsing, configuration, schema validation, output formatting, safe path/write utilities, and redaction. Utility-to-utility imports are avoided; core does not import utilities.
- The unified CLI depends on all utilities only at development time and bundles their implementations. Internal workspace packages are private and never published.
- AST-aware analysis uses TypeScript's compiler API. Git/process execution uses argument arrays and `shell: false`.
- Data remains local. Handoffs/decisions live under `.craftkit/`; context packs, recordings, webhooks, scope baselines, and audit logs have explicit bounded/root-confined paths. Only explicit HTTP record/replay/webhook operations make network requests.

Analysis is deliberately incomplete: static parsers cannot establish business intent, full runtime dependency graphs, distributed locking correctness, or safety from an empty report. Reports carry limitations and confidence labels. No LLM fallback or fabricated telemetry exists.

## Filesystem and integration lifecycle

Safe reads enforce lexical and realpath containment, regular-file type, and size limits. Root-confined writes reject symlinked parents/targets and use atomic replacement. Handoff creation is exclusive. Integration installation preflights all target conflicts; uninstall compares SHA-256 ownership hashes and retains modified files/symlinks. Doctor is read-only except explicit `--fix` directory creation.

## Build and distribution

TypeScript project references establish build order. Twenty-two workspace packages build: twenty internal utility/core packages, the unified CLI, and the root test project scope (the manifest count is 22 packages plus the private root).

The unified `craftkit` artifact uses `tsdown` to bundle runtime modules and provider assets. Four standalone packages generate source declarations, bundle JavaScript, and then bundle their public declarations. All five declare Commander at runtime because their public TypeScript API exposes it; no workspace dependency appears in packed artifacts or declarations. Tarball tests execute binaries, import APIs, and compile strict consumers with library checks enabled.

CI is configured for Node 20.19, 22, and 24 on Ubuntu, Windows, and macOS with lint, strict type checking, tests, protocol validation, builds, package checks, tarball installation, secret scanning, and production dependency audit. Actual remote results must be inspected; a configured matrix alone does not verify those platforms.

## Documentation and release

The repository is the complete manual. [CLI reference](cli.md) is the canonical command contract, [utility docs](tools/README.md) provide APIs, and [protocols](protocols.md) define interoperability. [Release preparation](releasing.md) describes manual authorization, provenance, version synchronization, and partial-publication recovery. [Independent audit](../AUDIT_REPORT.md) records verified evidence and remaining launch blockers.
