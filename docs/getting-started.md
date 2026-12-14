# Getting started

CraftKit is a local-first engineering toolkit for AI coding agents and humans. The current version is `0.1.0`, a working pre-release. **Nothing has been published to npm.** Do not expect public `npm install`/`npx` commands to work until an authorized release.

## Fastest verified source-checkout path

Prerequisites: Node.js **20.19+**, pnpm **12**, and Git for repository-diff commands.

```sh
pnpm install --frozen-lockfile
pnpm build
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js init --yes
node packages/cli/dist/index.js doctor
```

`init --yes` preserves an existing `.craftkitrc.json`, selects detected agent integrations, and creates `.craftkit/decisions`. To avoid changing agent configuration:

```sh
node packages/cli/dist/index.js init --yes --agents none
```

For the complete local artifact test (global install, `npm exec`, standalone binaries, runtime imports, and strict declaration consumers):

```sh
pnpm test:install
```

See [installation](installation.md) for clean temporary-prefix examples and [agent integrations](integrations.md) for provider lifecycle semantics.

## First useful commands

From a Git repository with changes relative to `main`:

```sh
craftkit diff --base main
craftkit test suggest --base main
craftkit secrets scan --base main
craftkit handoff save \
  --task "Describe your task" \
  --objective "Desired outcome" \
  --remaining "Next concrete action"
craftkit handoff inspect
```

Use `node packages/cli/dist/index.js` in place of `craftkit` from this checkout. A configured `diffDoctor.baseBranch` changes the default for `diff`; explicit `--base` wins. For a patch file, use `craftkit diff --diff change.patch` without invoking Git.

## First local data workflow

```sh
craftkit decision add --title "Retry only transient failures" \
  --reason "Avoid duplicating caller errors" \
  --alternative "Retry every failure" \
  --tradeoff "429 requires a separate policy"
craftkit context "review retry policy" --path src --path docs
craftkit context-prune docs/guide.md
```

Outputs live under `.craftkit/`. Handoff saves are exclusive: choose a new output rather than overwriting an existing handoff. Recordings, webhooks, packs, audit logs, and scope baselines are local sensitive artifacts; the root `.gitignore` excludes their conventional locations.

## What to read next

- Every command and exit behavior: [CLI reference](cli.md).
- Every config field: [configuration](configuration.md).
- Filesystem/command/network trust boundaries: [security model](security.md).
- Programmatic APIs and utility-specific limits: [utility documentation index](tools/README.md).
- Local protocol fixtures and log formats: [examples](../examples/README.md).
- Verified and unverified release status: [independent audit](../AUDIT_REPORT.md).

Static findings are heuristics, not runtime safety proofs. Seatbelt is not a sandbox or universal interceptor. Replay/webhook destinations are explicit trust decisions, not SSRF-protected input.
