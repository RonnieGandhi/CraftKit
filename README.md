<div align="center">
  <img src="docs/assets/logo.svg" width="88" alt="CraftKit logo" />

  # CraftKit

  ### Engineering tools for AI agents.

  **Small tools. Better agents. Better software.**
</div>

AI agents can write code. But writing code isn't the same as engineering software.

CraftKit is an open-source collection of small, composable engineering tools that help AI coding agents build better software—from code review and testing to agent handoffs, security, reliability, and context management.

Works alongside your existing coding agent. **No framework lock-in. No mandatory API keys. Just better engineering.**

> **Status:** working pre-release (`0.1.0`). Static analysis is deterministic and heuristic, not a substitute for human review, tests, or runtime verification. The name has known ecosystem collisions; see [Launch readiness](#launch-readiness).

## Why CraftKit?

- **Continue, don't reconstruct.** Portable handoffs preserve objectives, decisions, test evidence, risks, and next actions between agents.
- **Review the change, not just the code.** Diff, simplicity, concurrency, failure, scope, and test-gap checks catch common engineering omissions.
- **Keep agents inside the guardrails.** Validate shell commands, scan credentials, and compare changes with approved scope.
- **Spend context deliberately.** Find repeated tool calls, loops, duplicate content, and relevant project context without uploading source.

## Install and run

Requires Node.js **20.19+**. The primary npm package bundles its implementation—no workspace setup or API keys. Commander is installed for its public TypeScript API declarations.

```sh
npm install -g craftkit
craftkit --help
craftkit init
craftkit doctor
```

Or run without a global installation:

```sh
npx craftkit diff
npx craftkit handoff save --task "My task" --objective "Desired outcome"
npx craftkit secrets scan
```

> **Publication status:** no package has been published. `npm view craftkit version` returned 404 on 2026-12-12. The commands above become available only after an authorized release; they are not a claim of current npm availability.

To verify the release candidate locally instead:

```sh
git clone <your-craftkit-repository-url>
cd CraftKit
pnpm install --frozen-lockfile
pnpm build
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js init --yes
node packages/cli/dist/index.js doctor
```

For a real tarball installation test, run `pnpm test:install`, or `cd packages/cli && pnpm pack --pack-destination /tmp && npm install -g /tmp/craftkit-0.1.0.tgz`. See [installation, Windows notes, standalone packages, and CI setup](docs/installation.md).

Install project-level agent integrations without overwriting user configuration:

```sh
craftkit install claude-code  # also: codex, cursor, opencode
craftkit install status
craftkit install uninstall claude-code
```

The primary package includes every utility. Only Diff Doctor, Handoff, YAGNI Police, and Seatbelt are independent public-release candidates; internal workspace packages are private by default.

## A 60-second workflow

```sh
craftkit diff --base main
craftkit test suggest --base main
craftkit secrets scan
craftkit blast-radius src/orders/service.ts
craftkit handoff save --task "Implement payment retries" \
  --objective "Recover transient failures safely" \
  --remaining "Add idempotency tests"
craftkit handoff inspect
craftkit decision add --title "Retry only 5xx responses" \
  --reason "Avoid replaying caller errors" \
  --alternative "Retry every failure" \
  --tradeoff "429 needs a separate policy"
craftkit webhook listen --port 8787
craftkit token-diet analyze ./agent-log.json
```

Every command supports `--help`. Global `--json` and `--markdown` output make reports usable in CI, scripts, and handoffs. See [the complete CLI reference](docs/cli.md), [documentation map](docs/README.md), and [security model](docs/security.md).

## The toolkit

| Area | Tools |
| --- | --- |
| Code quality | `diff`, `yagni check`, `complexity`, `blast-radius` |
| Testing & reliability | `test suggest`, `racecheck`, `failure`, `replay` |
| Memory & collaboration | `handoff`, `decision`, `context` |
| Agent safety | `seatbelt`, `secrets`, `scope` |
| Efficiency | `token-diet`, `loop-detect`, `context-prune` |
| Developer experience | `env`, `webhook`, `command explain` |

Each utility is an independent `@craftkit/*` workspace package with tests and [usage documentation](docs/tools/README.md). TypeScript/JavaScript analysis uses the TypeScript parser where AST fidelity matters; other language support is explicitly limited.

## Works with your agent

| Agent | Integration |
| --- | --- |
| Claude Code | Project `.claude/skills/*/SKILL.md` and a review command |
| OpenAI Codex | `.agents/skills/*/SKILL.md` plus `AGENTS.md` guidance |
| Cursor | `.cursor/rules/craftkit.mdc` project rule |
| OpenCode | `.opencode/skills/*/SKILL.md` and review command |
| Custom agents / humans | Stable CLI, JSON Schemas, JSON output, portable Markdown skills |

See [integration installation](docs/integrations.md). Integrations invoke CraftKit; they do not grant universal interception of agent tool calls. Filesystem lifecycle tests are simulated; live loading/invocation has not been verified for any of the four providers.

## Architecture

```text
Claude Code · Codex · Cursor · OpenCode · custom agents · humans
                              │
                       portable skills
                              │
                     craftkit unified CLI
                              │
         ┌────────────────────┼────────────────────┐
         │                    │                    │
 independent utility packages  shared core     versioned protocols
         │                    │                    │
    local files/Git/HTTP   safe I/O + output    JSON Schema + Markdown
```

CraftKit runs locally by default. Only explicit HTTP record/replay/webhook operations make network requests; destinations are deliberate trust decisions, not SSRF-protected input. There is no LLM provider dependency and no telemetry. Read [architecture](docs/architecture.md), [security](docs/security.md), and [protocols](docs/protocols.md).

## Example report

```text
diff-doctor: 2 heuristic findings; absence of findings is not proof of safety.
Overall risk: high

## High findings
[HIGH] Dynamic code execution
  at src/parser.ts:12
  Evidence: eval(input)
  Suggestion: Use a constrained parser instead.
```

No tool automatically fixes source, reverts changes, commits, pushes, or publishes packages.

## Configuration

Configuration is optional. `craftkit init --config` creates a validated `.craftkitrc.json`; existing files are never overwritten. CLI arguments override defaults. See [configuration reference](docs/configuration.md).

## Contribute

Run `pnpm validate` before submitting a change. Contributions should include tests, actionable errors, security review, and documentation. See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/contributing.md](docs/contributing.md), and the [security policy](SECURITY.md).

For release evidence and remaining launch gates, read the [final release handoff](FINAL_RELEASE_READINESS.md), [independent audit](AUDIT_REPORT.md), [release checklist](RELEASE_CHECKLIST.md), [verification history](PROGRESS.md), and [product milestones](milestone.md).

## Launch readiness

A public naming check found existing AI-agent projects and scoped npm packages using **CraftKit**. This repository retains the requested working name; no trademark, domain, GitHub organization, or unscoped npm availability is claimed. Resolve branding and package ownership before launch. The repository URL in CLI help is a placeholder until a real project home is chosen.

Licensed under [MIT](LICENSE).
