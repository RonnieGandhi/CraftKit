# @craftkit/breadcrumbs

An explicit decision journal stored as `<id>.json` and `<id>.md` under `.craftkit/decisions`. Both formats carry the same canonical data. A new decision is always `proposed`; only `approve` with a non-empty human identity changes it to `approved`. No approval, decision, or context is inferred from prose or test output. Unknown fields in existing decisions are preserved.

## API

```ts
import { DecisionJournal, registerDecisions } from '@craftkit/breadcrumbs';
const journal = new DecisionJournal();
await journal.add({ title: 'Use JSON Schema', decision: 'Publish portable schemas.', tags: ['protocol'] });
await journal.search('schema');
await journal.approve('use-json-schema', 'Jane Doe');
```

`createDecision`, `approveDecision`, `addDecision`, `listDecisions`, `showDecision`, `searchDecisions`, `approveStoredDecision`, JSON/Markdown serializers, validators, `decisionPaths`, and `registerDecisions(cli)` are exported. Duplicate ids are rejected and writes are atomic and root-confined. A failed Markdown creation is cleaned up rather than leaving a new half-pair; approval updates both formats. Approval cannot be applied twice.

## Non-interactive CLI

```sh
program decisions add --title 'Use JSON Schema' \
  --reason 'Publish portable schemas.' --context 'Interoperability' \
  --author agent --tag protocol --alternative 'TypeScript-only types' \
  --tradeoff 'Maintain both JSON and Markdown'
# --decision can be used instead of --reason; otherwise the title is the decision text.
program decisions list --status proposed
program decisions show use-json-schema
program decisions search schema --status proposed
program decisions approve use-json-schema --approved-by 'Jane Doe'
```

`decision` is an alias for `decisions`. Global `--json` or `--markdown` output can be supplied by the parent CraftKit CLI.
