import { describe, expect, it } from 'vitest';
import { selectCommand } from '../scripts/select-command.mjs';

describe('release script command selection', () => {
  it('keeps package-manager execution direct on Unix', () => {
    const args = ['pack', '--pack-destination', '/tmp/release artifacts'];
    expect(selectCommand('pnpm', args, { platform: 'darwin' })).toEqual({ command: 'pnpm', args });
    expect(selectCommand('npm', ['install'], { platform: 'linux' })).toEqual({ command: 'npm', args: ['install'] });
  });

  it('uses the Windows command interpreter for package-manager shims without interpolation', () => {
    const args = ['install', '--lockfile-only', '--workspace-root', 'name; echo unsafe'];
    expect(selectCommand('pnpm', args, { platform: 'win32', comSpec: 'C:\\Windows\\System32\\cmd.exe' })).toEqual({
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', ['pnpm', ...args].map(argument => `"${argument}"`).join(' ')],
    });
    expect(selectCommand('npm', ['install'], { platform: 'win32', comSpec: undefined })).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', '"npm" "install"'],
    });
  });

  it('rejects command-shim line breaks, which cmd.exe cannot escape', () => {
    expect(() => selectCommand('npm', ['safe\nmalicious'], { platform: 'win32' })).toThrow('line breaks');
  });

  it('selects generated command shims explicitly and leaves native executables direct', () => {
    expect(selectCommand('C:\\prefix\\craftkit.cmd', ['--version'], { platform: 'win32', commandShim: true })).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', '"C:\\prefix\\craftkit.cmd" "--version"'],
    });
    expect(selectCommand(process.execPath, ['--version'], { platform: 'win32' })).toEqual({
      command: process.execPath,
      args: ['--version'],
    });
  });
});
