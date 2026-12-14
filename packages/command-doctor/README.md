# @craftkit/command-doctor

Deterministic, local explanations for common development-command failures. Command Doctor uses a fixed set of signatures and templates. It does **not** use an LLM, access a network service, or apply fixes.

## Command-line use

The package exports `registerCommand(program)`, which adds `craftkit command` to a Commander program.

Explain observations that you supply (the command string is only classified; it is **not executed**):

```sh
craftkit command \
  --command "npm install" \
  --exit-code 1 \
  --stderr "npm ERR! ERESOLVE unable to resolve dependency tree"
```

The available observation inputs are:

- `--command <command>`: the command line to classify (required unless `--run` is used)
- `--exit-code <code>`: the observed exit code
- `--stderr <text>` and `--stdout <text>`: observed output

The repository-wide `--json` and `--markdown` options are supported. Human output includes an explanation, likely causes, advisory next steps, and short sanitized evidence.

### Explicit execution

Only `--run` starts a process:

```sh
craftkit command --run 'node script.js' --timeout 10000 --max-output-bytes 65536
```

Execution is opt-in and has these safeguards:

- The executable must be one of the supported commands (`git`, `npm`, `pnpm`, `node`, `python`/`python3`, `docker`, `tsc`, `jest`, `vitest`, `mocha`, or `pytest`).
- The child is started directly with `spawn(..., { shell: false })`, standard input closed, and no implicit retry.
- Quotes and backslash escapes group literal arguments. Shell operators, redirects, substitutions, variable expansion, leading environment assignments, newlines, and NUL bytes are rejected.
- Each output stream is capped separately (64 KiB by default; at most 10 MiB).
- The process is terminated after 10 seconds by default (configurable up to 10 minutes).

`--run` can still perform whatever the named program itself does; for example, an explicitly requested `git push` or `npm publish` is not made read-only by this wrapper. Use observation mode for analysis without side effects.

## Programmatic use

```ts
import { explainCommand } from '@craftkit/command-doctor';

const report = explainCommand({
  command: 'git push origin main',
  exitCode: 1,
  stderr: '! [rejected] main -> main (non-fast-forward)',
});

console.log(report.explanations[0]?.nextSteps);
```

`explainCommand` never starts a process. It returns a JSON-serializable `CommandExplanation` with stable ordering. Unknown commands and unmatched failures receive an explicit `command.unrecognized` fallback.

For explicit execution from an application:

```ts
import { explainCommand, runCommand } from '@craftkit/command-doctor';

const observed = await runCommand('node script.js', {
  timeoutMs: 5_000,
  maxOutputBytes: 32_768,
});
const report = explainCommand({
  command: observed.command,
  exitCode: observed.exitCode,
  stdout: observed.stdout,
  stderr: observed.stderr,
  timedOut: observed.timedOut,
  outputTruncated: observed.outputTruncated,
});
```

The lower-level `parseCommand`, `identifyCommand`, `formatExplanation`, and `sanitizeText` helpers and their TypeScript types are also exported.

## Built-in diagnostics

| Command family | Signatures |
| --- | --- |
| Git | non-fast-forward rejection, merge conflicts, authentication/access failures |
| npm | `ERESOLVE`, registry 404, authentication failures |
| pnpm | outdated/broken lockfiles, workspace package/project resolution |
| Node.js | module not found, assertion failures |
| Python | `ModuleNotFoundError`, `TypeError` |
| Docker | missing/incompatible image manifests, daemon connection failures |
| TypeScript | `error TS...` diagnostics |
| Tests | assertion failures and snapshot mismatches (`jest`, `vitest`, `mocha`, `pytest`, and `python -m pytest`) |

Every match describes possible causes and inspection steps only. It cannot prove a root cause from a short log, and it never modifies files, dependencies, snapshots, credentials, services, or repository history.

## Privacy and limitations

Returned commands and evidence pass through local redaction for common credentials, authorization values, tokens, passwords, private keys, URL user information, and ANSI escapes. Redaction is best-effort: callers should avoid supplying secrets and should review output before sharing it.

## Development

From the repository root:

```sh
pnpm --filter @craftkit/command-doctor build
pnpm --filter @craftkit/command-doctor typecheck
pnpm --filter @craftkit/command-doctor test
```
