# Agent integrations

CraftKit installs project-level instruction/skill assets that call the local CLI. It does not install provider plugins, mutate global agent configuration, or intercept arbitrary provider tool calls. The primary tarball bundles all assets.

## Current conventions

| Provider | Installed paths | Convention checked against public documentation |
| --- | --- | --- |
| Claude Code | `.claude/skills/{breadcrumbs,diff-doctor,handoff,test-me-maybe,yagni-police}/SKILL.md`; `.claude/commands/craftkit-review.md`; `.claude/craftkit-integration.json` | [Claude Code docs](https://code.claude.com/docs): Agent Skills `SKILL.md`; Markdown commands remain a legacy/compatibility convention. |
| Codex | `.agents/skills/*/SKILL.md`; `.craftkit/integrations/codex/AGENTS.md`; root `AGENTS.md` marked reference; `.craftkit/craftkit-integration.json` | [Codex docs](https://developers.openai.com/codex): repository `AGENTS.md` and project `.agents/skills`. Existing instructions are appended, never replaced. |
| Cursor | `.cursor/rules/craftkit.mdc`; `.cursor/craftkit-integration.json` | [Cursor docs](https://cursor.com/docs): `.mdc` project rules with `description`, `globs`, `alwaysApply`. |
| OpenCode | `.opencode/skills/*/SKILL.md`; `.opencode/commands/craftkit-review.md`; `.opencode/craftkit-integration.json` | [OpenCode docs](https://opencode.ai/docs): project Agent Skills and Markdown commands; provider permission settings still apply. |

The portable sources are `skills/<name>/SKILL.md` and `integrations/<provider>/`; the CLI bundles copies under `dist/assets/integrations`. Each skill states purpose, invocation conditions, inputs, workflow, rules, outputs, failures, and examples. Agents need permission to execute the local `craftkit` CLI. If skills are unsupported, follow the [CLI reference](cli.md) manually.

## Install and verify lifecycle

```sh
craftkit install claude-code
craftkit install codex
craftkit install cursor
craftkit install opencode
craftkit install status
craftkit doctor
```

- All target paths and parent symlinks are preflighted before the first write.
- Existing unrelated/conflicting files are preserved and reported. Without an existing ownership manifest, a conflict prevents all provider writes.
- Reinstallation updates unchanged owned files and retains modified owned files in the new manifest, so later uninstall cannot delete user edits.
- `--force` explicitly replaces conflicting integration files. For Codex it appends a marked root `AGENTS.md` reference while preserving existing instructions.
- Manifests use SHA-256 hashes and validated relative paths. Malformed/traversal manifests stop modification.
- Multiple providers can coexist; manifests live in their respective provider directory except Codex's `.craftkit` manifest.

## Uninstall

```sh
craftkit install uninstall claude-code
# or
craftkit uninstall claude-code
```

Only unchanged regular files listed in the ownership manifest are removed. Locally modified files and symlinks are retained, and the manifest is retained for remaining modified files. The exact Codex marker block is removed without replacing other `AGENTS.md` content. Empty provider directories are not recursively deleted.

## Verification status

Filesystem fixtures cover installation, reinstallation, simultaneous providers, conflicts, forced replacement, status, modified-file retention, malformed manifests, and symlink boundaries. These are **simulated integration lifecycle tests**, not proof that each provider discovered or executed a skill.

Claude Code CLI is installed in the audit environment; Codex, Cursor, and OpenCode CLIs were not found. Current public conventions support the file layouts above, but live provider loading/invocation must be verified before making live compatibility claims. See [independent audit](../AUDIT_REPORT.md#integration-findings) and [release checklist](../RELEASE_CHECKLIST.md).
