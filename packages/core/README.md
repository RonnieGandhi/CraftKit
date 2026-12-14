# @craftkit/core

Shared contracts and infrastructure for CraftKit utility packages. It provides Commander output helpers, risk/tool-result types, Git execution and unified-diff parsing, validated `.craftkitrc.json` loading, JSON Schema validation, workspace discovery, bounded file reads, traversal/symlink-safe paths, root-confined atomic/exclusive writes, standard-format JSON Schema validation, and secret/header/body redaction. See [core filesystem tests](test/core.test.ts) and the [repository security model](../../docs/security.md).

```ts
import { getDiff, parseUnifiedDiff, report, safePath } from '@craftkit/core';
```

This package does not execute shell command strings, apply fixes, upload source, or provide a sandbox. `getDiff` reads committed/staged/unstaged Git changes; untracked-file handling belongs to repository scanners. Heuristic reports explicitly state that no findings is not proof of safety. All utilities use Node.js 20.19+ and strict ESM TypeScript.
