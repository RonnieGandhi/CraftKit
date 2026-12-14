import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initializeProject, installIntegration, integrationStatus, providers, runDoctor, uninstallIntegration } from '../src/onboarding/index.js';

let root: string;
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-onboarding-'))); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); process.exitCode = undefined; });
describe('project onboarding', () => {
  it('initializes non-interactively, detects project type, preserves config, and verifies health', async () => {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { typescript: '^5' } }));
    await fs.writeFile(path.join(root, '.craftkitrc.json'), '{"version":1,"general":{"output":"json"}}');
    const first = await initializeProject({ cwd: root, yes: true, config: true, agents: ['claude-code'], utilities: ['handoff'] });
    expect(first.initialized).toBe(true);
    expect(first.project).toMatchObject({ projectTypes: ['Node.js', 'TypeScript'], detectedAgents: [] });
    expect(JSON.parse(await fs.readFile(path.join(root, '.craftkitrc.json'), 'utf8'))).toMatchObject({ general: { output: 'json' } });
    expect(await fs.readFile(path.join(root, '.claude/skills/handoff/SKILL.md'), 'utf8')).toContain('Purpose');
    const second = await initializeProject({ cwd: root, yes: true, agents: ['claude-code'] });
    expect(second.project).toMatchObject({ detectedAgents: ['claude-code'] });
    const health = await runDoctor({ cwd: root });
    expect(health.checks.filter(check => check.status === 'fail')).toEqual([]);
    expect(health.healthy).toBe(true);
    expect(health.checks.find(check => check.id === 'integration.claude-code')?.status).toBe('pass');
  });

  it('refuses conflicts and retains locally modified files on uninstall', async () => {
    const original = '# My custom skill\n';
    await fs.mkdir(path.join(root, '.claude/skills/handoff'), { recursive: true });
    await fs.writeFile(path.join(root, '.claude/skills/handoff/SKILL.md'), original);
    const conflict = await installIntegration(root, 'claude-code');
    expect(conflict.installed).toBe(false);
    expect(conflict.conflicts).toBeGreaterThan(0);
    expect(await fs.readFile(path.join(root, '.claude/skills/handoff/SKILL.md'), 'utf8')).toBe(original);
    const forced = await installIntegration(root, 'claude-code', { force: true });
    expect(forced.installed).toBe(true);
    await fs.writeFile(path.join(root, '.claude/skills/handoff/SKILL.md'), '# Locally edited\n');
    const removed = await uninstallIntegration(root, 'claude-code');
    expect(removed.changes.find(change => change.path.endsWith('handoff/SKILL.md'))?.action).toBe('retained');
    expect(removed.changes.find(change => change.path.endsWith('diff-doctor/SKILL.md'))?.action).toBe('removed');
    expect((await integrationStatus(root, 'claude-code')).installed).toBe(true);
  });

  it('preflights all files and rejects symlinked installation roots without partial writes', async () => {
    await fs.mkdir(path.join(root, '.claude/skills/handoff'), { recursive: true });
    await fs.writeFile(path.join(root, '.claude/skills/handoff/SKILL.md'), 'user content\n');
    const conflict = await installIntegration(root, 'claude-code');
    expect(conflict.installed).toBe(false);
    expect(await fs.readdir(path.join(root, '.claude/skills'))).toEqual(['handoff']);
    expect(await fs.readFile(path.join(root, '.claude/skills/handoff/SKILL.md'), 'utf8')).toBe('user content\n');

    const linkedRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-linked-root-'));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-outside-root-'));
    try {
      await fs.symlink(outside, path.join(linkedRoot, '.claude'), 'dir');
      await expect(installIntegration(linkedRoot, 'claude-code')).rejects.toThrow(/symlink/);
      expect(await fs.readdir(outside)).toEqual([]);
    } finally { await fs.rm(linkedRoot, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true }); }
  });

  it('rejects malformed manifest paths and unrelated in-root ownership claims', async () => {
    await fs.mkdir(path.join(root, '.claude'), { recursive: true });
    await fs.writeFile(path.join(root, '.claude/craftkit-integration.json'), JSON.stringify({ version: 1, provider: 'claude-code', files: [{ path: '../outside', sha256: 'a'.repeat(64) }] }));
    await expect(uninstallIntegration(root, 'claude-code')).rejects.toThrow(/Invalid path/);
    await fs.writeFile(path.join(root, 'package.json'), '{}\n');
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update('{}\n').digest('hex');
    await fs.writeFile(path.join(root, '.claude/craftkit-integration.json'), JSON.stringify({ version: 1, provider: 'claude-code', files: [{ path: 'package.json', sha256 }] }));
    await expect(uninstallIntegration(root, 'claude-code')).rejects.toThrow(/not a CraftKit-owned destination/);
    expect(await fs.readFile(path.join(root, 'package.json'), 'utf8')).toBe('{}\n');
  });

  it('never follows a replaced provider-directory symlink during uninstall', async () => {
    await installIntegration(root, 'claude-code');
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-uninstall-outside-'));
    try {
      await fs.rename(path.join(root, '.claude'), path.join(outside, '.claude'));
      await fs.symlink(outside, path.join(root, '.claude'), 'dir');
      await expect(uninstallIntegration(root, 'claude-code')).rejects.toThrow(/symlink/);
      expect(await fs.readdir(path.join(outside, '.claude'))).toContain('craftkit-integration.json');
      expect(await fs.readdir(path.join(outside, '.claude', 'skills', 'handoff'))).toContain('SKILL.md');
    } finally { await fs.rm(outside, { recursive: true, force: true }); }
  });

  it('aborts a reinstall with a partial retained manifest before writing past a new unowned conflict', async () => {
    await installIntegration(root, 'cursor');
    const retained = path.join(root, '.cursor/rules/craftkit.mdc');
    await fs.writeFile(retained, '# locally modified\n');
    await uninstallIntegration(root, 'cursor');
    await installIntegration(root, 'claude-code');
    const modified = path.join(root, '.claude/skills/handoff/SKILL.md');
    await fs.writeFile(modified, '# retained user edit\n');
    await uninstallIntegration(root, 'claude-code');
    const unowned = path.join(root, '.claude/commands/craftkit-review.md');
    await fs.mkdir(path.dirname(unowned), { recursive: true });
    await fs.writeFile(unowned, '# unrelated user command\n');
    const result = await installIntegration(root, 'claude-code');
    expect(result.installed).toBe(false);
    expect(result.conflicts).toBeGreaterThanOrEqual(1);
    expect(result.changes.some(change => change.path === '.claude/commands/craftkit-review.md' && change.action === 'conflict')).toBe(true);
    expect(await fs.readFile(unowned, 'utf8')).toBe('# unrelated user command\n');
    expect(await fs.readFile(modified, 'utf8')).toBe('# retained user edit\n');
    await expect(fs.access(path.join(root, '.claude/skills/diff-doctor/SKILL.md'))).rejects.toThrow();
  });

  it('refuses init and doctor fixes through a symlinked .craftkit directory', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-init-outside-'));
    try {
      await fs.symlink(outside, path.join(root, '.craftkit'), 'dir');
      await expect(runDoctor({ cwd: root, fix: true })).rejects.toThrow(/symbolic link|symlink/i);
      await expect(initializeProject({ cwd: root, yes: true, agents: ['none'] })).rejects.toThrow(/symbolic link|symlink/i);
      expect(await fs.readdir(outside)).toEqual([]);
    } finally { await fs.rm(outside, { recursive: true, force: true }); }
  });

  it('appends a reference to existing Codex instructions only with explicit force', async () => {
    await fs.writeFile(path.join(root, 'AGENTS.md'), '# Existing instructions\n');
    const conflict = await installIntegration(root, 'codex');
    expect(conflict.installed).toBe(false);
    await expect(fs.access(path.join(root, '.agents'))).rejects.toThrow();
    expect(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8')).toBe('# Existing instructions\n');
    expect(await installIntegration(root, 'codex', { force: true })).toMatchObject({ installed: true });
    const content = await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8');
    expect(content).toContain('# Existing instructions'); expect(content).toContain('craftkit:codex');
    await uninstallIntegration(root, 'codex');
    expect(await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8')).not.toContain('craftkit:codex');
  });

  it('installs all providers simultaneously, detects modifications, and preserves retained ownership', async () => {
    for (const provider of providers) expect((await installIntegration(root, provider)).installed).toBe(true);
    expect((await integrationStatus(root, 'claude-code')).installed).toBe(true);
    const retained = path.join(root, '.cursor/rules/craftkit.mdc');
    await fs.writeFile(retained, '# user modified\n');
    expect((await integrationStatus(root, 'cursor')).conflicts).toBe(1);
    expect((await uninstallIntegration(root, 'cursor')).installed).toBe(true);
    expect(await fs.readFile(retained, 'utf8')).toBe('# user modified\n');
    expect((await uninstallIntegration(root, 'cursor')).installed).toBe(true);
    const reinstalled = await installIntegration(root, 'cursor');
    expect(reinstalled.changes.some(change => change.action === 'conflict')).toBe(true);
    expect((await uninstallIntegration(root, 'cursor')).changes.find(change => change.path === '.cursor/rules/craftkit.mdc')?.action).toBe('retained');
    expect(await fs.readFile(retained, 'utf8')).toBe('# user modified\n');
  });

  it('installs and uninstalls Cursor and OpenCode assets', async () => {
    for (const provider of ['cursor', 'opencode'] as const) {
      expect((await installIntegration(root, provider)).installed).toBe(true);
      expect((await integrationStatus(root, provider)).installed).toBe(true);
      expect((await uninstallIntegration(root, provider)).installed).toBe(false);
    }
  });
});

describe('interactive initialization', () => {
  it('uses prompts in a TTY and honors selected agents, utilities, and config choice', async () => {
    const input = (await import('node:process')).stdin;
    const output = (await import('node:process')).stdout;
    const inputTTY = Object.getOwnPropertyDescriptor(input, 'isTTY');
    const outputTTY = Object.getOwnPropertyDescriptor(output, 'isTTY');
    Object.defineProperty(input, 'isTTY', { value: true, configurable: true });
    Object.defineProperty(output, 'isTTY', { value: true, configurable: true });
    const originalWrite = output.write;
    output.write = ((text: string) => {
      if (text.includes('Agents to configure')) input.emit('data', 'cursor\n');
      else if (text.includes('Utilities to enable')) input.emit('data', 'handoff\n');
      else if (text.includes('safe defaults')) input.emit('data', 'y\n');
      return originalWrite.call(output, text);
    }) as typeof output.write;
    try {
      const result = await initializeProject({ cwd: root });
      expect(result.utilities).toEqual(['handoff']);
      expect((result.integrations as Array<{ provider: string }>).map(item => item.provider)).toEqual(['cursor']);
      expect(await fs.stat(path.join(root, '.craftkitrc.json'))).toBeDefined();
    } finally {
      output.write = originalWrite;
      if (inputTTY) Object.defineProperty(input, 'isTTY', inputTTY); else Reflect.deleteProperty(input, 'isTTY');
      if (outputTTY) Object.defineProperty(output, 'isTTY', outputTTY); else Reflect.deleteProperty(output, 'isTTY');
    }
  });
});

describe('validation and health failures', () => {
  it('rejects unknown agents and utilities', async () => {
    await expect(initializeProject({ cwd: root, yes: true, agents: ['unknown'] })).rejects.toThrow('Unknown agent');
    await expect(initializeProject({ cwd: root, yes: true, utilities: ['unknown'] })).rejects.toThrow('Unknown utility');
  });
  it('reports invalid configuration with remediation', async () => {
    await fs.writeFile(path.join(root, '.craftkitrc.json'), '{invalid');
    const health = await runDoctor({ cwd: root });
    expect(health.healthy).toBe(false);
    expect(health.checks.find(check => check.id === 'configuration')).toMatchObject({ status: 'fail' });
  });
});
