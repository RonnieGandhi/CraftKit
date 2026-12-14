import { expect, it } from 'vitest';
import { analyzeDiff } from '../src/index.js';

it('assigns real new-file line numbers for zero-length old hunks', () => {
  const input = [
    'diff --git a/src/new.ts b/src/new.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/new.ts',
    '@@ -0,0 +1,2 @@',
    '+const ok = true;',
    '+debugger;',
  ].join('\n');
  const result = analyzeDiff(input);
  expect(result.findings[0]?.location).toEqual({ file: 'src/new.ts', line: 2 });
});
