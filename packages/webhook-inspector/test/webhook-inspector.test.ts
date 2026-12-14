import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { listWebhooks, loadWebhook, registerWebhook, replayWebhook, saveWebhook, startWebhookListener, WEBHOOK_VERSION } from '../src/index.js';

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(path.join(os.tmpdir(), 'craftkit-webhook-')); });
afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });

describe('webhook inspector', () => {
  it('captures filtered requests with timestamps, status and redacted storage', async () => {
    const listener = await startWebhookListener({ cwd, port: 0, methods: ['POST'], path: '/hooks/*', responseStatus: 202 });
    try {
      const missedPath = await fetch(`${listener.url}/other`, { method: 'POST' });
      expect(missedPath.status).toBe(404);
      const missedMethod = await fetch(`${listener.url}/hooks/test`);
      expect(missedMethod.status).toBe(405);
      const response = await fetch(`${listener.url}/hooks/test?source=local`, { method: 'POST', headers: { Authorization: 'Bearer private', Cookie: 'session=private', 'Content-Type': 'application/json' }, body: '{"token":"secret-value","event":"opened"}' });
      expect(response.status).toBe(202);
      const [webhook] = await listWebhooks({ cwd });
      expect(webhook).toMatchObject({ method: 'POST', path: '/hooks/test?source=local', responseStatus: 202 });
      expect(webhook?.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(webhook?.headers.authorization).toBe('[REDACTED]');
      expect(webhook?.body).toContain('opened');
      expect(webhook?.body).not.toContain('secret-value');
      const disk = await readFile(path.join(cwd, '.craftkit/webhooks', `${webhook!.id}.json`), 'utf8');
      expect(disk).not.toContain('private');
      expect(disk).not.toContain('secret-value');
    } finally { await listener.close(); }
  });

  it('rejects oversized bodies without storing them', async () => {
    const listener = await startWebhookListener({ cwd, port: 0, maxBodyBytes: 10 });
    try {
      const response = await fetch(listener.url, { method: 'POST', body: 'a'.repeat(100) });
      expect(response.status).toBe(413);
      expect(await listWebhooks({ cwd })).toEqual([]);
    } finally { await listener.close(); }
  });

  it('bounds retained captures and shows saved webhooks', async () => {
    const listener = await startWebhookListener({ cwd, port: 0, maxRequests: 2 });
    try {
      for (const value of ['one', 'two', 'three']) await fetch(listener.url, { method: 'POST', body: value });
      expect(await listWebhooks({ cwd, limit: 10 })).toHaveLength(2);
      const [latest] = await listWebhooks({ cwd, limit: 1 });
      expect((await loadWebhook(latest!.id, cwd)).body).toBe('three');
      await expect(loadWebhook('../bad', cwd)).rejects.toThrow('ID');
    } finally { await listener.close(); }
  });

  it('replays only to an explicit target and redacts the result', async () => {
    const target = http.createServer((request, response) => {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ body, password: 'private' })));
    });
    await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve));
    const address = target.address();
    if (!address || typeof address === 'string') throw new Error('No test address');
    try {
      await saveWebhook({ version: WEBHOOK_VERSION, id: 'replay-me', receivedAt: new Date().toISOString(), method: 'POST', path: '/hook', headers: { 'content-type': 'text/plain' }, body: 'payload', bodyTruncated: false, bytesReceived: 7, responseStatus: 200 }, cwd);
      const result = await replayWebhook('replay-me', { cwd, target: `http://127.0.0.1:${address.port}/receiver` });
      expect(result.status).toBe(201);
      expect(result.body).toContain('payload');
      expect(result.body).not.toContain('private');
      await expect(replayWebhook('replay-me', { cwd, target: 'file:///tmp/nope' })).rejects.toThrow('HTTP(S)');
    } finally { await new Promise<void>(resolve => target.close(() => resolve())); }
  });

  it('refuses symlinked webhook storage reads without following external files', async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), 'craftkit-webhook-outside-'));
    try {
      await saveWebhook({ version: WEBHOOK_VERSION, id: 'safe', receivedAt: new Date().toISOString(), method: 'POST', path: '/', headers: {}, body: 'safe', bodyTruncated: false, bytesReceived: 4, responseStatus: 200 }, cwd);
      await rm(path.join(cwd, '.craftkit/webhooks'), { recursive: true });
      await symlink(outside, path.join(cwd, '.craftkit/webhooks'), 'dir');
      await expect(loadWebhook('safe', cwd)).rejects.toThrow(/symlink/i);
      expect(await readFile(path.join(outside, 'safe.json'), 'utf8').catch(() => 'missing')).toBe('missing');
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it('refuses non-loopback listeners and registers Commander commands', async () => {
    await expect(startWebhookListener({ host: '0.0.0.0', port: 0 })).rejects.toThrow('loopback');
    const program = new Command();
    expect(registerWebhook(program).name()).toBe('webhook');
    expect(program.commands[0]?.commands.map(command => command.name())).toEqual(['listen', 'list', 'show', 'replay']);
  });
});
