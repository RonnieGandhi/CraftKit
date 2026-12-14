# @craftkit/handoff

Portable CraftKit handoff v1.0 documents in JSON and lossless Markdown. Required fields are `task`, `status`, `objective`, `completed`, `remaining`, `files`, `decisions`, `rejectedAlternatives`, `constraints`, `tests.executed`, `tests.failed`, `discoveries`, `risks`, and `nextSteps`. Additional optional fields are retained.

Every claim has an explicit source: `agent-reported` or `recorded`. Recorded test evidence must have a recording reference. **Adding an executed test through the CLI records only the user's report; it does not run the test or invent an exit code/output.**

## API

```ts
import { createHandoff, claim, saveHandoff, loadHandoff, inspectHandoff, registerHandoff } from '@craftkit/handoff';

const handoff = createHandoff({
  task: 'release', objective: 'Prepare the release',
  completed: [claim('Updated the changelog', 'release-agent')],
  tests: { executed: [], failed: [] },
});
await saveHandoff(handoff, 'handoff.md');
const same = await loadHandoff('handoff.md');
console.log(inspectHandoff(same));
```

`recordedEvidence(...)` accepts a captured result and its reference. `handoffFromJSON`, `handoffFromMarkdown`, `handoffToJSON`, `handoffToMarkdown`, `migrateHandoff`, `parseHandoff`, `validateHandoff`, and `registerHandoff(cli)` are also exported. Markdown contains canonical JSON in an HTML comment; prose is never interpreted as facts. Writes are exclusive, root-confined creations: an existing destination or symbolic link is rejected rather than overwritten. Move or rename an existing file deliberately before saving to that path again. Paths are confined to the selected working directory.

## Non-interactive CLI

After registering on a Commander program:

```sh
program handoff create --task release --objective 'Prepare release' \
  --completed 'Updated changelog' --remaining 'Review artifacts' \
  --file CHANGELOG.md --next-step 'Review artifacts' \
  --executed 'targeted unit tests' -o handoff.md
program handoff save --task release --objective 'Prepare release' --remaining 'Review artifacts'
program handoff inspect
program handoff load
program handoff inspect handoff.md
program handoff load handoff.md
program handoff save --input handoff.json --output handoff.md
```

`create` and `save` default to `.craftkit/HANDOFF.json`; `load` and `inspect` read the same file when no argument is given. Status values are `in_progress`, `blocked`, and `completed`. Migration also accepts legacy `in-progress`, `complete`, and `done` statuses and normalizes them.

Use `--format json|markdown` to override extension detection. `save --input -` reads JSON from stdin. Legacy handoff strings migrate to `agent-reported` claims with missing original test details stated explicitly.

## Standalone installation (after authorized publication)

```sh
npm install @craftkit/handoff
npx craftkit-handoff save --task "My task" --objective "Desired outcome"
npx craftkit-handoff inspect
```

The standalone tarball bundles runtime dependencies and includes TypeScript declarations. It does not install the unified `craftkit` CLI. This package is not currently published.
