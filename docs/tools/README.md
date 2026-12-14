# Utility documentation

The unified [CLI reference](../cli.md) is the canonical command contract. These package READMEs provide implementation-specific programmatic APIs, examples, and limitations. All twenty utilities are available through the unified CLI; only Diff Doctor, Handoff, YAGNI Police, and Seatbelt are standalone public-release candidates. Other scoped packages are private implementation units, not promises of independent registry availability.

| Utility | Implementation / API documentation | Primary command |
| --- | --- | --- |
| Handoff | [Evidence-aware JSON/Markdown handoffs](../../packages/handoff/README.md) | `craftkit handoff save/load/inspect` |
| Diff Doctor | [Unified-diff heuristics](../../packages/diff-doctor/README.md) | `craftkit diff` |
| YAGNI Police | [Added-line simplicity heuristics](../../packages/yagni-police/README.md) | `craftkit yagni check` |
| Complexity Check | [TypeScript AST metrics](../../packages/complexity-check/README.md) | `craftkit complexity` |
| Blast Radius | [Static import/dependent graph](../../packages/blast-radius/README.md) | `craftkit blast-radius` |
| Test Me Maybe | [AST-based test suggestions](../../packages/test-me-maybe/README.md) | `craftkit test suggest` |
| Racecheck | [Syntactic async state patterns](../../packages/racecheck/README.md) | `craftkit racecheck` |
| Failure Finder | [Promise/retry/partial-failure heuristics](../../packages/failure-finder/README.md) | `craftkit failure` |
| Replay | [Bounded redacted HTTP recording](../../packages/replay/README.md) | `craftkit replay capture/record/list/play/compare` |
| Breadcrumbs | [Decision journal and human approval](../../packages/breadcrumbs/README.md) | `craftkit decision` |
| Context Pack | [Ranked local context bundle](../../packages/context-pack/README.md) | `craftkit context` |
| Seatbelt | [Non-executing shell validator](../../packages/seatbelt/README.md) | `craftkit seatbelt check` |
| Secret Guard | [Offline redacted credential scan](../../packages/secret-guard/README.md) | `craftkit secrets scan` |
| Scope Guard | [Content-hash workspace baseline](../../packages/scope-guard/README.md) | `craftkit scope capture/status/check` |
| Token Diet | [Actual telemetry and output-byte analysis](../../packages/token-diet/README.md) | `craftkit tokens analyze` |
| Loop Detector | [Repeated no-progress event detection](../../packages/loop-detector/README.md) | `craftkit loop-detect` |
| Context Pruner | [Read-only redundancy recommendations](../../packages/context-pruner/README.md) | `craftkit context-prune` |
| Env Doctor | [Dotenv/schema/example validation](../../packages/env-doctor/README.md) | `craftkit env` |
| Webhook Inspector | [Loopback capture and explicit replay](../../packages/webhook-inspector/README.md) | `craftkit webhook` |
| Command Doctor | [Observed failure explanation and explicit runner](../../packages/command-doctor/README.md) | `craftkit command explain` |

Shared contracts live in [@craftkit/core](../../packages/core/README.md). For protocol schemas see [portable protocols](../protocols.md); for safety boundaries see the [security model](../security.md).
