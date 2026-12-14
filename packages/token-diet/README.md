# @craftkit/token-diet

Local, usage-grounded analysis of JSON and JSONL agent logs. It sums **reported** token counters and finds exact repeated outputs, large output payloads, optional context pressure, and reviewable output waste. It does not run a tokenizer, infer tokens from characters, or claim that removed bytes equal billable token savings.

## Install and use

```sh
craftkit tokens analyze ./session.jsonl --adapter claude
craftkit tokens analyze ./codex-events.jsonl --adapter codex --context-limit-tokens 200000
craftkit tokens analyze ./generic-log.json --large-output-bytes 12000
cat ./session.jsonl | craftkit --json tokens analyze - --adapter claude
# `token-diet` is an alias for `tokens`.
```

The global CraftKit `--json`, `--markdown`, and `--fail-on-findings` options are supported. JSONL auto-detection is the default; `--format json` or `--format jsonl` makes parsing strict. `--allow-invalid` skips malformed JSONL lines and non-object records while recording diagnostics. Input is bounded by `--max-bytes` (2 MB default) and `--max-records` (100,000 default).

Other thresholds:

- `--large-output-bytes` defaults to 10,000 UTF-8 bytes.
- `--duplicate-min-bytes` defaults to 1; empty outputs are never duplicate findings.
- `--context-limit-tokens` is optional and is the **only** way to enable context findings.
- `--context-threshold` defaults to 0.8 and must be in `(0, 1]`.

File paths must resolve inside the current working directory. Absolute paths, `..` traversal, directories, and symlinks whose real path escapes that root are rejected. Standard input is supported with `-`; no network access is used.

## Public API

```ts
import {
  analyze,             // in-memory string API
  analyzeTokens,       // alias of analyze
  analyzeTokenFile,    // root-confined file API
  analyzeFile,         // alias of analyzeTokenFile
  registerTokenDiet,
} from '@craftkit/token-diet';

const report = analyze(jsonOrJsonl, {
  adapter: 'claude',
  largeOutputBytes: 10_000,
  duplicateMinBytes: 1,
  contextLimitTokens: 200_000,
  contextThreshold: 0.8,
});

const fromDisk = await analyzeTokenFile('logs/session.jsonl', {
  root: process.cwd(),
  adapter: 'codex',
  maxBytes: 2_000_000,
});
```

`AnalyzeOptions` and `TokenDietAnalysis` are exported. The analysis includes per-record usage/coverage, observed and complete totals, output byte counts, duplicate SHA-256 groups, context metrics, findings, and limitations. Raw output payloads are not included in the result.

## Adapters and supported shapes

### `claude`

Reads `message.usage` (or top-level `usage`) and `message.content`. Recognized usage keys are `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, and optional `total_tokens`; camelCase variants are also accepted. If no total is reported, it is derived from input + output + both cache components. This follows Claude's separate cache counters. Text content and tool-result content are extracted as output; tool-use arguments are not treated as output.

```json
{"message":{"content":[{"type":"text","text":"Done"}],"usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":40,"cache_creation_input_tokens":10}}}
```

### `codex`

Reads `response.usage` (or top-level `usage`) and `response.output`. Recognized keys are `input_tokens`, `output_tokens`, optional `total_tokens`, and `input_tokens_details.cached_tokens`. Common `prompt_tokens`/`completion_tokens` and camelCase variants are accepted. Cached input is already part of Codex/OpenAI `input_tokens`, so it is **not** added again.

```json
{"response":{"output":[{"content":[{"text":"Done"}]}],"usage":{"input_tokens":50,"output_tokens":10,"total_tokens":60,"input_tokens_details":{"cached_tokens":30}}}}
```

### `generic`

Reads top-level `usage`, then `response.usage` or `message.usage`. It accepts camelCase provider-neutral fields and the Claude/Codex field names above. Output is read from `output`, `result`, `response`, `content`, or `text`, including common nested text/content arrays.

A JSON document can be one object, an array of objects, or an envelope whose `records`, `logs`, or `entries` property is an array. JSONL has one object per non-empty line.

## Accounting guarantees and limits

- Missing, malformed, negative, fractional, and unsafe token values become `null`, never zero. Invalid numeric counters are excluded from observed sums.
- `usage.inputTokens`, `outputTokens`, and `totalTokens` are whole-log sums only when **every valid record** has that value. Otherwise they are `null`.
- `observedInputTokens`, `observedOutputTokens`, and `observedTotalTokens` sum only known values and must be read alongside `coverage`, missing-record indexes, and limitations. Any aggregate that exceeds JavaScript's safe-integer range becomes `null`.
- A missing input or output side is not inferred by subtracting from a total. A missing total is derived only from reported input/output/cache components and is marked `totalDerived`.
- Output sizes are exact UTF-8 byte sizes. Duplicate groups use exact-content SHA-256 hashes. `redundantBytes` is bytes after first occurrences, not an estimated token or monetary saving.
- Context findings compare the largest **reported per-record total** with an explicitly supplied budget. Summed usage across records is not presented as a context-window measurement. Logs without per-request totals cannot establish actual context pressure.
- Output extraction is adapter-dependent. Arbitrary vendor-specific fields may require a normalized generic log. Findings identify optimization candidates, not proof that data is safe to delete.
