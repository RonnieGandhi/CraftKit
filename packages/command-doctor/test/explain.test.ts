import { describe, expect, it } from 'vitest';
import { explainCommand, sanitizeText } from '../src/index.js';

function explain(command: string, stderr: string, stdout = '') {
  return explainCommand({ command, exitCode: 1, stderr, stdout });
}

describe('explainCommand', () => {
  it.each([
    ['git push', '! [rejected] main -> main (non-fast-forward)', 'git.non-fast-forward'],
    ['git merge main', 'Auto-merging file.ts\nCONFLICT (content): Merge conflict in file.ts\nAutomatic merge failed', 'git.merge-conflict'],
    ['git push', 'Permission denied (publickey).', 'git.authentication'],
    ['npm install', 'npm ERR! code ERESOLVE\nnpm ERR! ERESOLVE unable to resolve dependency tree', 'npm.dependency-resolution'],
    ['npm view missing', 'npm ERR! code E404\nnpm ERR! 404 Not Found', 'npm.not-found'],
    ['npm publish', 'npm ERR! code E401\nnpm ERR! authentication required', 'npm.authentication'],
    ['pnpm install --frozen-lockfile', 'ERR_PNPM_OUTDATED_LOCKFILE Cannot install with frozen-lockfile', 'pnpm.lockfile'],
    ['pnpm --filter @scope/missing test', 'ERR_PNPM_WORKSPACE_PKG_NOT_FOUND project not found in the workspace', 'pnpm.workspace'],
    ['node dist/main.js', "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'missing'", 'node.module-not-found'],
    ['node test.js', 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal', 'node.assertion'],
    ['python app.py', "ModuleNotFoundError: No module named 'missing'", 'python.module-not-found'],
    ['python3 app.py', 'TypeError: run() takes 1 positional argument but 2 were given', 'python.type-error'],
    ['docker pull example/image:tag', 'manifest for example/image:tag not found: manifest unknown', 'docker.manifest'],
    ['docker ps', 'Cannot connect to the Docker daemon at unix:///socket. Is the docker daemon running?', 'docker.connection'],
    ['tsc -p tsconfig.json', 'src/index.ts(4,7): error TS2322: Type string is not assignable to type number.', 'tsc.type-error'],
    ['vitest run', 'AssertionError: expected 4 to be 3', 'tests.assertion'],
    ['jest --ci', 'Snapshot Summary\n1 snapshot failed from 1 test suite', 'tests.snapshot'],
    ['python -m pytest', 'Expected: valid\nReceived: invalid', 'tests.assertion'],
  ])('maps %s to %s', (command, stderr, id) => {
    const report = explain(command, stderr);
    expect(report.explanations.map(item => item.id)).toContain(id);
    expect(report.outcome).toBe('failure');
  });

  it('is deterministic and returns independent arrays', () => {
    const input = { command: 'npm install', exitCode: 1, stderr: 'npm ERR! ERESOLVE unable to resolve dependency tree' };
    const first = explainCommand(input);
    const second = explainCommand(input);
    expect(first).toEqual(second);
    first.explanations[0]?.nextSteps.push('changed');
    expect(explainCommand(input)).toEqual(second);
  });

  it('does not treat shell-looking command text as instructions to execute', () => {
    const report = explain('git push; echo unsafe', 'non-fast-forward');
    expect(report.tool).toBe('unknown');
    expect(report.explanations[0]?.id).toBe('command.unrecognized');
    expect(report.limitations.join(' ')).toContain('not allowed');
  });

  it('uses an explicit unknown fallback', () => {
    const report = explain('my-custom-tool --check', 'a novel application failure');
    expect(report.tool).toBe('unknown');
    expect(report.explanations[0]?.id).toBe('command.unrecognized');
    expect(report.explanations[0]?.explanation).toContain('not a diagnosis');
  });

  it('does not report failure patterns on a successful exit', () => {
    const report = explainCommand({ command: 'node script.js', exitCode: 0, stdout: 'ERR_MODULE_NOT_FOUND in an example' });
    expect(report.outcome).toBe('success');
    expect(report.explanations).toEqual([]);
  });

  it('handles a missing exit code and reports truncation and timeout', () => {
    const missing = explainCommand({ command: 'docker ps' });
    expect(missing.outcome).toBe('unknown');
    expect(missing.exitCode).toBeNull();
    expect(missing.limitations).toContain('No observed exit code was supplied.');

    const timedOut = explainCommand({ command: 'node script.js', exitCode: null, timedOut: true, outputTruncated: true });
    expect(timedOut.explanations[0]?.id).toBe('command.timeout');
    expect(timedOut.limitations.join(' ')).toContain('truncated');
  });

  it('redacts secrets from the command and evidence', () => {
    const secret = 'ghp_123456789012345678901234567890';
    const report = explain(
      'git push --token extremely-secret',
      `non-fast-forward; token=another-secret; Authorization: Bearer ${secret}`,
      'password=stdout-secret',
    );
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('extremely-secret');
    expect(serialized).not.toContain('another-secret');
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('stdout-secret');
    expect(serialized).toContain('[REDACTED]');
  });

  it('sanitizes ANSI, private keys, URL credentials, and common tokens', () => {
    const output = sanitizeText('\u001b[31mfailed\u001b[0m https://user:pass@example.test api_key=abc');
    expect(output).toBe('failed https://[REDACTED]@example.test api_key=[REDACTED]');
    const syntheticKey = [`-----BEGIN RSA ${'PRIVATE KEY'}-----`, 'secret', `-----END RSA ${'PRIVATE KEY'}-----`].join('\n');
    expect(sanitizeText(syntheticKey)).toBe('[REDACTED PRIVATE KEY]');
  });
});
