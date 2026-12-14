# @craftkit/context-pack

Create a deterministic, task-ranked **local** context bundle. The command reads repository files and writes two files: `manifest.json` (metadata, ranking, hashes, symbols/imports, and omissions) and `context.md` (the selected file contents). It never makes network requests or uploads content.

```sh
craftkit context-pack --task "fix token verification" \
  --path src --path docs/auth.md \
  --max-files 20 --max-bytes 100000 \
  --out .craftkit/packs/auth-fix
```

`--path` is repeatable and accepts repository-relative files or directories. Explicit files receive priority over automatic ranking. Other candidates are ranked by task terms in paths, contents, extracted symbols and imports, with separate relevance for documentation, decision records, status/progress documents, source, and configuration. Scores are deterministic heuristics, not semantic judgments. Equal scores are resolved by path. No token count is estimated: all limits are explicitly **bytes and files**.

Defaults: 128,000 included content bytes, 40 files, 100,000 bytes read per file, and 2,000 scanned candidates. Files are included whole rather than clipped. Oversized, binary, empty, unreadable, sensitive, and limit-omitted files are identified in the manifest and bundle. Secret-like filenames and private-key material are excluded; this is a safeguard, not a complete secret scanner. The candidate limit and all omissions are reported.

Paths may not escape `--root`, and symlink escapes are rejected or skipped. Output directories must also remain inside the root. Source files are never modified. Generated `.craftkit/packs` directories are excluded from subsequent scans. Markdown code fences are lengthened when necessary to avoid collisions with source contents.

## API

```ts
import { packContext, writeContextPack } from '@craftkit/context-pack';

const output = await packContext({ root: process.cwd(), task: 'fix login', paths: ['src'] });
await writeContextPack(process.cwd(), '.craftkit/packs/login', output);
```

`packContext` (also exported as `createContextPack`) returns a standard CraftKit result plus a `markdown` property. `writeContextPack` writes the manifest without duplicating Markdown into the JSON file. `registerContextPack(program)` registers the Commander command.
