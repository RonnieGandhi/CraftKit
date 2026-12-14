# Contributing to CraftKit

Thanks for improving the engineering layer around AI coding agents.

## Development

Use Node.js 20.19+ and pnpm 12. CI is configured for Node 20.19, 22, and 24 on Ubuntu, Windows, and macOS; verify actual remote results for your change:

```sh
pnpm install
pnpm --filter craftkit build
node packages/cli/dist/index.js --help
pnpm validate
pnpm test:integration
pnpm test:install
```

`validate` covers lint/type/tests/protocol/build/package/docs gates. Installation testing additionally executes packed binaries, runtime imports, and strict TypeScript consumers. `release:check` runs the complete local release gate including secret scanning and production dependency audit.

Add unit tests beside every behavior change and integration tests for filesystem, Git, or HTTP behavior. Do not commit credentials, generated recordings, dependency directories, or build artifacts. Keep packages independent and avoid provider-specific dependencies in core.

## Design expectations

- Small, explicit modules; strict TypeScript; documented heuristics.
- Safe defaults, bounded input/storage, secret redaction, no implicit network uploads.
- Root-confined no-symlink writes; preserve user changes and ownership manifests.
- Never auto-fix, auto-commit, auto-push, or revert a user's work.
- Stable CLI names and protocol fields. Version incompatible protocol changes.
- Actionable errors and reproducible documentation examples.

Start with the [documentation map](docs/README.md), [architecture](docs/architecture.md), [CLI reference](docs/cli.md), and [detailed development guide](docs/contributing.md). See [SECURITY.md](SECURITY.md) for reporting and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Commits, changelog, and release

Use concise, imperative commit subjects (Conventional Commits are welcome). Record user-visible features, fixes, and breaking changes under `Unreleased` in [CHANGELOG.md](CHANGELOG.md). Do not publish packages or create public releases as part of an ordinary contribution. Maintainers follow [release preparation](docs/releasing.md) and the [release checklist](RELEASE_CHECKLIST.md); explicit owner authorization is required.
