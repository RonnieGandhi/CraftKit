# Installation and onboarding

CraftKit `0.1.0` is a working pre-release. **No package has been published.** Registry commands below are future instructions, not current availability claims. The independently verified path uses locally generated tarballs.

## Requirements

- Node.js **20.19+** (CI is configured for 20.19, 22, and 24).
- pnpm **12** for source development; npm is sufficient for tarball consumers.
- Git for repository-diff/test-suggestion/scope context commands. File-based utilities can work without Git.
- macOS local verification is available in this audit. Ubuntu and Windows require remote CI execution; workflow presence is not proof of a passing platform.

## Verify a local release candidate

From the source checkout:

```sh
pnpm install --frozen-lockfile
pnpm build
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js init --yes --agents none
node packages/cli/dist/index.js doctor
pnpm release:check
```

`release:check` runs lint, strict type checking, all tests, protocol validation, builds, package/declaration checks, docs checks, built-CLI integration tests, actual tarball installation, secret scanning, and production dependency audit.

To test only installation:

```sh
pnpm test:install
```

This creates five tarballs and uses clean temporary projects to verify global installation, global executable resolution, `npm exec`, `init`, `doctor`, integration lifecycle, representative utilities, all four standalone binaries, runtime API imports, and strict TypeScript declaration consumers. The global test prefix is disposable; it does not alter the developer's normal global npm prefix.

### Manual tarball installation

macOS/Linux example:

```sh
pnpm build
mkdir -p /tmp/craftkit-prefix
cd packages/cli
pnpm pack --pack-destination /tmp
npm install --global --prefix /tmp/craftkit-prefix /tmp/craftkit-0.1.0.tgz
/tmp/craftkit-prefix/bin/craftkit doctor
```

On Windows, pack into `%TEMP%`, install with a chosen prefix, and invoke `%PREFIX%\craftkit.cmd` through `cmd.exe` or use `npx` after publication. `npm prefix -g` shows the host's global prefix. Do not assume the Unix `bin/` layout on Windows.

## Future public npm commands (after authorized release)

```sh
npm install -g craftkit
craftkit --help
craftkit init
craftkit doctor
```

Zero-install execution after publication:

```sh
npx craftkit diff
npx craftkit handoff save --task "My task" --objective "Desired outcome"
npx craftkit secrets scan
```

The primary package bundles its implementation and integration assets. Commander is a declared runtime dependency for the public TypeScript API; there are no workspace requirements or mandatory API keys.

## Interactive and non-interactive setup

In a TTY, `craftkit init` prompts for agents, utility selections, and safe config. Non-TTY defaults detect agents, select the five selectable utilities, and create config unless explicitly disabled. Existing `.craftkitrc.json` is preserved.

```sh
craftkit init --yes --config \
  --agents claude-code codex \
  --utilities diff-doctor handoff yagni-police
```

Use `--agents none` to skip integrations. Utility choices are onboarding metadata, not command enablement. `--force` is only for reviewed integration conflicts; it never replaces root config or existing Codex instructions (the marked reference is appended).

## Agent integration lifecycle

```sh
craftkit install claude-code
craftkit install codex
craftkit install cursor
craftkit install opencode
craftkit install status
craftkit install uninstall claude-code
# Equivalent:
craftkit uninstall claude-code
```

Installation is project-local. Every target is checked before the first write. Existing unrelated content causes a conflict, not a partial installation or overwrite. Reinstall preserves locally modified previously owned files in the manifest. Uninstall removes only unchanged regular files and retains modifications/symlinks. See [integration conventions and live-verification limits](integrations.md).

## Standalone utility packages

Only four utilities are independent release candidates; internal packages are private. After authorized publication:

```sh
npm install @craftkit/diff-doctor
npx craftkit-diff --base main

npm install @craftkit/handoff
npx craftkit-handoff save --task "Task" --objective "Outcome"

npm install @craftkit/yagni-police
npx craftkit-yagni check --base main

npm install @craftkit/seatbelt
npx craftkit-seatbelt check "git status"
```

Each candidate bundles implementation and public declarations, declares Commander for its TypeScript API, and has its own executable. It does not install the unified CLI. Exact workflows and limits are in the [CLI reference](cli.md#9-standalone-executables-after-authorized-publication).

## Health checks

`craftkit doctor` checks Node compatibility, bundled assets, config, Git/repository, integration manifests, and writable `.craftkit` directories. Warnings (no repository/integration) do not fail; actual failures return 1. `craftkit doctor --fix` only creates missing `.craftkit` directories.

## Release preparation

`pnpm release:version -- <semver>` updates manifests, exact/caret workspace ranges, CLI-reported versions, tests, and the lockfile without committing or tagging. Review changes and run `pnpm install --frozen-lockfile && pnpm release:check`. See [release preparation](releasing.md) and [release checklist](../RELEASE_CHECKLIST.md).
