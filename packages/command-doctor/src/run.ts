import { spawn } from 'node:child_process';
import { parseCommand, assertRunnable, CommandParseError } from './parser.js';
import type { RunCommandOptions, RunCommandResult } from './types.js';

const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_CAPTURE_BYTES = 10 * 1024 * 1024;
const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const KILL_GRACE_MS = 500;

function boundedInteger(value: number | undefined, fallback: number, maximum: number, label: string): number {
  const selected = value ?? fallback;
  if (!Number.isSafeInteger(selected) || selected <= 0 || selected > maximum) {
    throw new RangeError(`${label} must be an integer from 1 to ${maximum}.`);
  }
  return selected;
}

function bufferFrom(data: unknown): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(String(data));
}

/** Run one supported executable directly. No shell is created. */
export async function runCommand(command: string, options: RunCommandOptions = {}): Promise<RunCommandResult> {
  const tokens = parseCommand(command);
  assertRunnable(tokens);
  const executable = tokens[0]?.value;
  if (executable === undefined) throw new CommandParseError('An executable is required.');
  const maxOutputBytes = boundedInteger(options.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES, MAX_CAPTURE_BYTES, 'maxOutputBytes');
  const timeoutMs = boundedInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, 'timeoutMs');
  const cwd = options.cwd ?? process.cwd();

  return await new Promise<RunCommandResult>((resolve, reject) => {
    const child = spawn(executable, tokens.slice(1).map(token => token.value), {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let timedOut = false;
    let outputTruncated = false;
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      // The child has no descendants created by a shell; terminate only the
      // process explicitly requested by the caller.
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
      killTimer.unref();
    }, timeoutMs);

    const clearTimers = (): void => {
      clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
    };

    const capture = (stream: 'stdout' | 'stderr', data: unknown): void => {
      const incoming = bufferFrom(data);
      const previous = stream === 'stdout' ? stdout : stderr;
      const remaining = maxOutputBytes - previous.length;
      const addition = incoming.subarray(0, Math.max(0, remaining));
      const combined = Buffer.concat([previous, addition]);
      if (stream === 'stdout') stdout = combined;
      else stderr = combined;
      if (incoming.length > addition.length) outputTruncated = true;
    };

    child.stdout.on('data', (data: unknown) => capture('stdout', data));
    child.stderr.on('data', (data: unknown) => capture('stderr', data));
    child.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimers();
      reject(error);
    });
    child.once('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve({
        command,
        exitCode,
        stdout: stdout.toString('utf8'),
        stderr: stderr.toString('utf8'),
        signal,
        timedOut,
        outputTruncated,
      });
    });

  });
}
