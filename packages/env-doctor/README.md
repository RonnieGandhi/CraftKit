# @craftkit/env-doctor

Local dotenv validation and drift reporting. The programmatic API and CLI never modify files unless `--write-example` (or `writeExample()`) is explicitly requested.

## CLI

```sh
craftkit env [--cwd .] [--file .env] [--example .env.example]
craftkit env --write-example [--replace]
```

The command reports parse errors, required variables missing from the actual file, schema-invalid values, differences between actual and example files, and potentially unused actual variables. Unused detection is a bounded, static source-text search (2,000 source files, 1 MB each by default), not proof that a variable is unnecessary. Dynamic access and unsupported languages can produce false positives. Dependency, build, VCS, cache, `.craftkit`, and `.env*` paths are excluded from the source scan.

Values whose names contain common secret markers (for example `TOKEN`, `PASSWORD`, `SECRET`, `API_KEY`, or `PRIVATE_KEY`) and variables marked `secret: true` are replaced with `[REDACTED]` in API/CLI output. Parse diagnostics do not include source values.

### Writing an example

`--write-example` creates `.env.example` or appends missing declarations. Existing comments and non-sensitive declarations are preserved by default; sensitive declarations are replaced with a redacted placeholder so writing never preserves an exposed secret. `--replace` regenerates the file. Non-secret actual values are copied; schema examples fill missing values. Schema `example` values provide non-secret placeholders, including when no actual value exists. Writes use core's atomic-write helper and mode `0600` for newly created files.

## Schema

The optional `.craftkit/env.schema.json` has a top-level `variables` object. `version: 1` is optional. Variables are **required by default**; use `required: false` or `optional: true` for optional variables (not both). Supported types are `string`, `number`, `boolean`, `enum`, `url`, and `json`.

```json
{
  "version": 1,
  "variables": {
    "PORT": { "type": "number", "example": "3000" },
    "PUBLIC_URL": { "type": "url" },
    "FEATURES": { "type": "json", "required": false },
    "DEBUG": { "type": "boolean", "optional": true },
    "NODE_ENV": { "type": "enum", "values": ["development", "test", "production"] },
    "API_TOKEN": { "type": "string", "secret": true, "description": "Server credential" }
  }
}
```

- Numbers must be finite and non-empty.
- Booleans accept `true`/`false`, `1`/`0`, `yes`/`no`, and `on`/`off`, case-insensitively.
- Enums require a non-empty `values` string array (`enum` is accepted as an alias for that property).
- URLs must be absolute HTTP or HTTPS URLs.
- JSON values must parse successfully; any valid JSON value is accepted.
- `description` and string/number/boolean `example` metadata are optional. `secret` defaults to name-based detection.

Unknown properties and contradictory/invalid definitions produce a schema diagnostic rather than silently disabling validation.

## Dotenv syntax

The parser supports blank lines, full-line and whitespace-delimited trailing comments, an optional `export ` prefix, single/double quotes, and unquoted values. Double-quoted values support common escapes (`\n`, `\r`, `\t`, `\\`, `\"`, and others) and may span lines; a backslash-newline is a continuation. Single-quoted values also span lines but preserve backslashes literally. Variable expansion is intentionally not performed. Later duplicate declarations replace earlier values. `parseEnv()` throws on malformed input; `parseEnvDocument()` returns values plus line-numbered issues.

## Programmatic API

```ts
import { analyzeEnv, parseEnv, writeExample } from '@craftkit/env-doctor';

const report = await analyzeEnv({ cwd: process.cwd() });
// report.data.actual/example/differences are already redacted.
const values = parseEnv('PORT=3000');
```

`registerEnv(program: Command): Command` registers the `env` subcommand and returns the parent program. Other exports include `parseSchema`, `loadSchema`, `validateValue`, `createExample`, and their TypeScript types. `analyzeEnv` accepts optional `schema`/`schemaFile`, source scan limits, and alternate actual/example paths. All paths are constrained to the project directory by core's safe-read/write path handling.

## Development

```sh
pnpm --filter @craftkit/env-doctor build
pnpm exec vitest run packages/env-doctor/test
```
