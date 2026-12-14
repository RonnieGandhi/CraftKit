# Portable protocols

CraftKit publishes four standalone draft-07 JSON Schemas in `protocols/` for interoperability without importing CraftKit at runtime.

| Protocol | Purpose | Compatibility and proof boundaries |
| --- | --- | --- |
| [Handoff 1.0](../protocols/handoff.schema.json) | Task transfer, work claims, test evidence, files, decisions, risks, and next steps. | Every claim/test has `agent-reported` or `recorded` provenance. Recorded evidence requires a reference. CLI `--executed` is agent-reported, not captured execution. |
| [Decision 1.0](../protocols/decision.schema.json) | Rationale, alternatives, tradeoffs, metadata, and explicit human approval. | New records are proposed; approval requires supplied identity/timestamp. Prose is not interpreted as approval. |
| [Risk Report 1.0](../protocols/risk-report.schema.json) | Findings, severity, evidence, source locations, confidence, and limitations. | Additional top-level/finding fields are rejected. “Confirmed” can mean confirmed syntactic evidence, not an observed runtime exploit/race. |
| [Tool Result 1.0](../protocols/tool-result.schema.json) | Consistent success/findings/error envelopes for automation. | Error status requires `errors`. Extra top-level fields are rejected. |

Runnable JSON/Markdown examples are in [examples](../examples/README.md). Markdown handoff/decision formats carry canonical JSON in an HTML comment; prose is never promoted into facts.

## Versioning

Every document has `version: "1.0"` and stable required properties. Consumers should tolerate unknown optional fields only where the schema permits them, especially handoff/decision metadata. Unknown fields never make missing required fields valid. Within 1.x, additive optional fields may be compatible. Removing/renaming fields, narrowing types, or changing required semantics needs a new major version and migration documentation. Unknown future major versions must not be treated as 1.0.

## Validation

```sh
pnpm test:protocols
```

Ajv standard formats are enabled. Validation covers all four examples, rejects an unsupported version for each schema, and unit tests reject malformed timestamps, missing recorded-evidence references, and unexpected fields. Production Handoff and Decision parsers enforce the corresponding timestamp, evidence and tag constraints. Other projects can copy the schemas and use any draft-07 validator; CraftKit is not required at runtime. `https://craftkit.dev/...` identifiers are vocabulary identifiers only; domain availability is not claimed.

Risk Report and Tool Result are portable **base envelopes**, not claims that every current utility output validates against the strict schemas without adaptation. Several CLI tools add top-level or finding fields that those schemas intentionally reject; consumers must use the per-command contracts in [the CLI reference](cli.md), or map extended output into the base protocol before validating it. Curated example validation does not establish that all utility payloads conform to these two strict schemas.
