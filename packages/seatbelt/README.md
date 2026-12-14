# @craftkit/seatbelt

Static shell-command validation for CraftKit. **Seatbelt never executes the supplied command**, including command substitutions. It validates commands explicitly submitted to `analyzeCommand`/`analyzeAndAudit` or `craftkit seatbelt check`; it is not universal shell interception.

```sh
craftkit seatbelt check 'git status'
craftkit seatbelt check --mode enforce --explain 'rm -rf ./dist'
craftkit seatbelt check --dry-run --deny docker 'docker ps'
```

The lexer handles single/double quotes, escapes, shell metacharacters, pipelines, chains, redirections, and nested command/process substitutions. Built-in findings include recursive deletion and permission changes, destructive Git commands and force pushes, raw disk/filesystem writes, download-to-shell pipelines, paths outside the working directory, network commands, and sensitive environment/credential access. No findings is not a guarantee of safety.

The default mode is `audit`; `enforce` sets process exit code 2 for a denial. Dry runs never enforce or execute. Policies can allow or deny executable names, but allow rules do not suppress danger findings. Audit records are appended with atomic replacement to `.craftkit/audit.log` (mode 0600), with sensitive assignments redacted. Human and JSON CLI reports also redact command text, evidence, and explanations; the programmatic analysis API returns the supplied command and is intended for trusted callers.

```ts
import { analyzeCommand } from '@craftkit/seatbelt';
const result = analyzeCommand('printf "hello"', { cwd: process.cwd() });
console.log(result.data.decision); // allow
```

Build with `pnpm --filter @craftkit/seatbelt build`; test with `vitest run packages/seatbelt/test`.

## Standalone installation (after authorized publication)

```sh
npm install @craftkit/seatbelt
npx craftkit-seatbelt check "git status"
```

The standalone tarball bundles runtime dependencies and includes TypeScript declarations. It does not install the unified `craftkit` CLI. This package is not currently published.
