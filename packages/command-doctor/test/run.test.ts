import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/index.js';

describe('runCommand', () => {
  it('executes only an explicitly supplied supported command', async () => {
    const result = await runCommand('node -e "console.log(process.argv[1])" hello');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('hello');
    expect(result.timedOut).toBe(false);
    expect(result.outputTruncated).toBe(false);
  });

  it('does not invoke a shell or interpret operators', async () => {
    await expect(runCommand('node -e "console.log(1)"; echo unsafe')).rejects.toThrow('not allowed');
    await expect(runCommand('sh -c "echo unsafe"')).rejects.toThrow('Unsupported executable');
    await expect(runCommand('node $HOME')).rejects.toThrow('not allowed');
  });

  it('bounds each captured stream independently', async () => {
    const result = await runCommand('node -e "process.stdout.write(\'a\'.repeat(100)); process.stderr.write(\'b\'.repeat(100))"', { maxOutputBytes: 16 });
    expect(result.stdout).toHaveLength(16);
    expect(result.stderr).toHaveLength(16);
    expect(result.outputTruncated).toBe(true);
  });

  it('terminates a process that exceeds the timeout', async () => {
    const result = await runCommand('node -e "setTimeout(() => {}, 60000)"', { timeoutMs: 30 });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.signal).toBe('SIGTERM');
  }, 3_000);

  it('returns observed failures for explainCommand to inspect', async () => {
    const result = await runCommand('node -e "console.error(\'ERR_MODULE_NOT_FOUND\'); process.exitCode = 2"');
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('ERR_MODULE_NOT_FOUND');
  });

  it('validates execution limits', async () => {
    await expect(runCommand('node -e ""', { timeoutMs: 0 })).rejects.toThrow(RangeError);
    await expect(runCommand('node -e ""', { maxOutputBytes: Number.MAX_SAFE_INTEGER })).rejects.toThrow(RangeError);
  });
});
