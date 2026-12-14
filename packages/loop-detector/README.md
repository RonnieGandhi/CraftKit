# @craftkit/loop-detector

Local, deterministic detection of repeated **commands, errors, reads, and tool calls** in agent execution logs. It looks for consecutive occurrences of the same action and outcome with no recorded progress. Findings are heuristic: a log may omit progress, external state changes, or an application's reason for retrying.

Node.js 20.19 or newer is required.

## Public API

```ts
import { detect, parseLoopLog, readLoopLog } from '@craftkit/loop-detector';

const report = detect([
  { command: 'pnpm test', output: 'same failure', success: false },
  { command: 'pnpm test', output: 'same failure', success: false },
  { command: 'pnpm test', output: 'same failure', success: false },
], { thresholds: { command: 3 } });

console.log(report.loops[0]?.occurrences); // 3
```

### `detect(entries, options?)`

Accepts any iterable of log-entry objects. It returns a CraftKit `RiskReport` plus:

- `entriesAnalyzed` and `recognizedEntries` counts;
- the resolved per-kind `thresholds`; and
- `loops`, containing kind, occurrence count, original one-based entry positions, success, and SHA-256 action/outcome fingerprints.

No command text, file contents, tool arguments, output, or error body is reproduced in findings or loop evidence. The in-memory result is bounded even for large input strings; serialization still hashes those strings to distinguish events.

Thresholds count **total occurrences**, including the first event. They default to `3` and must be integers from 2 through 1000. Set one value for all kinds or override individual kinds:

```ts
detect(entries, { thresholds: 4 });
detect(entries, { thresholds: { command: 4, error: 2, read: 5, tool: 3 } });
detect(entries, { maxEntries: 20_000 }); // default 10,000; maximum 100,000
```

Consecutive means no intervening recognized event. Unknown log entries are counted in `entriesAnalyzed` and original positions but do not split a run. A run is not considered stalled when it contains a truthy `progress` value or a changed output/error. In a complete log, an earlier failed run is also treated as a legitimate transient retry if a later attempt of the same action changes its result or succeeds. Changed arguments or actions start a separate run.

Supported common fields include:

| Kind | Recognizing fields |
| --- | --- |
| command | `command` |
| error | non-empty `error`, or `kind: "error"` |
| read | `file`, `input`, or `kind: "read"` |
| tool | `tool`, or `kind: "tool"` |

`kind`/`type` can explicitly select the event kind. `arguments`, `output`, `error`, `success`, and boolean/string `progress` are used when present. Object argument key order and line-ending/trailing-whitespace differences do not create distinct events. Other unknown fields are deliberately ignored.

### Parsing and safe file reads

`parseLoopLog(text)` accepts a JSON array, one event object, an object with an `entries`, `events`, or `logs` array, and newline-delimited JSON (blank lines are ignored). It returns `{ entries, errors, format }`. Malformed JSONL lines are skipped and reported by line number without echoing their content.

`readLoopLog(root, input, maxBytes?)` reads a file beneath `root` using CraftKit core's traversal, escaping-symlink, regular-file, and size checks. The default limit is 2,000,000 bytes. It returns the same parsed-log shape. Programmatic callers should validate configuration and input errors as appropriate for their application.

## CLI

This package exports `registerLoopDetect(program)` and is included by the unified `craftkit` executable:

```sh
craftkit loop-detect agent.jsonl
craftkit loop-detect agent.json --command-threshold 4 --error-threshold 2
craftkit loop-detect --threshold 3 < agent.jsonl
craftkit --json loop-detect agent.jsonl
craftkit --markdown loop-detect agent.jsonl
craftkit --fail-on-findings loop-detect agent.jsonl
```

The file path must resolve beneath the current working directory. Omit the path or pass `-` to read standard input. `--max-bytes` limits file/stdin input (default 2,000,000; maximum 50,000,000), and `--max-entries` limits event processing. Per-kind options override `--threshold`:

```text
--command-threshold <number>
--error-threshold <number>
--read-threshold <number>
--tool-threshold <number>
```

The command emits the full structured report through CraftKit's human, JSON, or Markdown output modes. JSONL diagnostics are included as limitations, while successfully parsed lines are still analyzed. `--fail-on-findings` sets exit status 1 when a loop is found; an empty or loop-free log exits successfully.
