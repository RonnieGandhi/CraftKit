# @craftkit/complexity-check

Local, deterministic function-complexity analysis using the TypeScript compiler AST. It supports TypeScript, TSX, JavaScript, and JSX (including `.mts`, `.cts`, `.mjs`, and `.cjs`) and does not execute the analyzed source. Node.js 20.19+ is required.

## API

```ts
import { analyzeComplexity } from '@craftkit/complexity-check';

const report = analyzeComplexity(
  `function choose(value: number) {
    if (value > 0 && value < 100) return 'in range';
    return 'outside';
  }`,
  'choose.ts',
  { maxComplexity: 2, maxNesting: 3, maxLines: 60, maxParameters: 4 },
);
// report is a @craftkit/core RiskReport (version 1.0).
```

The function is synchronous and does not read the path supplied as `filename`. That name is used for locations, parse diagnostics, and selecting the TypeScript/JavaScript syntax mode. Unsupported filename extensions throw. TypeScript accepts malformed source to support editor-style analysis, so syntax diagnostics are included in `limitations` and available metrics are still returned; malformed source is not silently treated as fully analyzed.

Options are optional and must be positive safe integers:

| Option | Default | Meaning |
| --- | ---: | --- |
| `maxComplexity` | 10 | McCabe complexity, starting at 1 per callable |
| `maxNesting` | 4 | Nested branches/loops/cases |
| `maxLines` | 80 | Physical declaration-through-end line span |
| `maxParameters` | 5 | Declared parameters |

Values equal to a threshold pass. Each exceeded threshold creates a medium-severity, heuristic finding with stable location and evidence. Functions, arrow/function expressions, methods, constructors, getters, and setters are measured independently; nested functions do not inflate their parents. Complexity counts `if`, loops, non-default `case`, `catch`, ternaries, and `&&`, `||`, `??` (including their assignment forms). Switch nesting counts its cases and finally blocks; `else if` stays at the same depth. This is intentionally a simple, transparent heuristic—not a proof of code correctness or safety.

## CLI registration

The unified CraftKit CLI registers this package automatically. For another Commander program:

```ts
import { Command } from 'commander';
import { registerComplexity } from '@craftkit/complexity-check';

const program = new Command();
registerComplexity(program);
await program.parseAsync();
```

```sh
craftkit complexity [files...] \
  [--max-complexity 10] [--max-nesting 4] [--max-lines 80] [--max-parameters 5]
```

The unified CLI reads `complexity.maxComplexity`, `maxNesting`, `maxLines`, and `maxParameters` from `.craftkitrc.json`; explicit CLI options take precedence. Files and directories may be mixed. With no paths, the current directory is searched. Directories are traversed recursively in deterministic order; symbolic links and `node_modules`, `dist`, `coverage`, `build`, and `.git` directories are skipped. Explicit files must have a supported extension. Multiple files produce one `RiskReport`. Use CraftKit's global `--json` or `--markdown` flags for machine-readable or Markdown output, and `--fail-on-findings` to set a failing exit code when thresholds are exceeded.

## Development

```sh
pnpm --filter @craftkit/complexity-check build
pnpm vitest run packages/complexity-check/test
```
