const packageManagers = new Set(['npm', 'pnpm']);

function assertSingleLine(value) {
  if (/[\r\n]/.test(value)) throw new TypeError('Windows command-shim arguments cannot contain line breaks.');
}

// Quote for cmd.exe, then for the batch file's second argument parse (%* / %~n).
// Percent expansion is interrupted because it also occurs inside double quotes.
function quoteBatchArgument(value) {
  value = String(value);
  assertSingleLine(value);
  let quoted = '"';
  let backslashes = 0;
  for (const character of value) {
    if (character === '\\') {
      backslashes++;
    } else {
      quoted += character === '"'
        ? '\\'.repeat(backslashes * 2) + '""'
        : '\\'.repeat(backslashes) + character;
      backslashes = 0;
    }
  }
  return `${quoted}${'\\'.repeat(backslashes * 2)}"`.replaceAll('%', '%%cd:~,%');
}

/** Select direct execution on Unix and safely quoted cmd.exe invocation for Windows shims. */
export function selectCommand(command, args = [], { platform = process.platform, comSpec = process.env.ComSpec, commandShim = false } = {}) {
  if (platform !== 'win32') return { command, args };
  if (!commandShim && !packageManagers.has(command)) return { command, args };
  assertSingleLine(command);
  const line = [quoteBatchArgument(command), ...args.map(quoteBatchArgument)].join(' ');
  return { command: comSpec || 'cmd.exe', args: ['/d', '/s', '/c', line] };
}
