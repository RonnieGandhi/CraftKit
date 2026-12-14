# Runnable examples

These fixtures are local, non-secret examples for the unified CLI and protocol validators. They do not demonstrate live agent/provider compatibility.

| Fixture | Use |
| --- | --- |
| [`sample.diff`](sample.diff) | `craftkit diff --diff examples/sample.diff`, `craftkit yagni check --diff examples/sample.diff`, or `craftkit test suggest --diff examples/sample.diff` from a suitable repository. |
| [`handoff.json`](handoff.json), [`handoff.md`](handoff.md) | Canonical v1.0 Handoff with explicit evidence provenance. `craftkit handoff inspect examples/handoff.json`. |
| [`decision.json`](decision.json), [`decision.md`](decision.md) | Canonical proposed/approved Decision structure and approval metadata. |
| [`risk-report.json`](risk-report.json) | Risk Report 1.0 envelope used by analysis utilities. |
| [`tool-result.json`](tool-result.json) | Tool Result 1.0 envelope used by context and automation APIs. |
| [`agent-log.jsonl`](agent-log.jsonl) | `craftkit loop-detect examples/agent-log.jsonl` or `craftkit tokens analyze examples/agent-log.jsonl --adapter generic`. Missing telemetry remains `null`, never estimated. |

Validate every protocol example and reject unsupported versions:

```sh
pnpm test:protocols
```

Do not replace fixtures with real credentials. Secret Guard test fixtures synthesize credential-shaped strings at runtime and mark intentional suppressions. See [protocol contracts](../docs/protocols.md), [CLI reference](../docs/cli.md), and [security model](../docs/security.md).
