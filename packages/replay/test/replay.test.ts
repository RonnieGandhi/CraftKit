import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { capture, compareRecordings, listRecordings, loadRecording, playRecording, registerReplay, requestTarget, saveRecording, startRecordingProxy } from '../src/index.js';

let cwd: string;
let server: http.Server;
let origin: string;
beforeEach(async () => {
  cwd = await mkdtemp(path.join(os.tmpdir(), 'craftkit-replay-'));
  server = http.createServer((request, response) => {
    if (request.url?.startsWith('/slow')) return;
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => response.writeHead(request.url?.includes('created') ? 201 : 200, { 'content-type': 'application/json', 'set-cookie': 'session=private' })
      .end(JSON.stringify({ method: request.method, url: request.url, body, authorization: request.headers.authorization, password: 'server-secret' })));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  origin = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await rm(cwd, { recursive: true, force: true });
});

describe('replay', () => {
  it('captures status, bodies and headers with secrets redacted on disk', async () => {
    const recording = await capture({ cwd, target: `${origin}/created?q=1`, method: 'POST', body: '{"password":"client-secret","ok":true}', headers: { Authorization: 'Bearer private', 'Content-Type': 'application/json' } });
    expect(recording.response.status).toBe(201);
    const disk = await readFile(path.join(cwd, '.craftkit/recordings', `${recording.id}.json`), 'utf8');
    expect(disk).not.toContain('client-secret');
    expect(disk).not.toContain('server-secret');
    expect(disk).not.toContain('Bearer private');
    expect(recording.response.headers['set-cookie']).toBe('[REDACTED]');
    expect((await listRecordings(cwd))[0]?.id).toBe(recording.id);
  });

  it('proxies loopback traffic and plays an explicitly targeted recording', async () => {
    const proxy = await startRecordingProxy({ cwd, target: origin, listenPort: 0 });
    try {
      const response = await fetch(`${proxy.url}/from-proxy`, { method: 'POST', body: 'hello' });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ url: '/from-proxy', body: 'hello' });
      const [summary] = await listRecordings(cwd);
      expect(summary).toBeDefined();
      const played = await playRecording(summary!.id, { cwd, target: `${origin}/played` });
      expect(played.status).toBe(200);
      expect(played.body).toContain('/played');
    } finally { await proxy.close(); }
  });

  it('compares responses and validates an explicit override target', async () => {
    const first = await capture({ cwd, target: `${origin}/one`, name: 'one' });
    await saveRecording({ ...first, id: 'two', response: { ...first.response, status: 500 } }, cwd);
    const result = await compareRecordings('one', 'two', cwd);
    expect(result.equal).toBe(false);
    expect(result.statusChanged).toBe(true);
    await expect(playRecording(first.id, { cwd, target: 'file:///tmp/one' })).rejects.toThrow('HTTP(S)');
    await expect(playRecording(first.id, { cwd, target: 'http://user:password@example.com/one' })).rejects.toThrow('credentials');
  });

  it('enforces input targets, response limits and timeouts', async () => {
    await expect(capture({ cwd, target: 'file:///etc/passwd' })).rejects.toThrow('HTTP(S)');
    await expect(requestTarget(`${origin}/`, { maxBodyBytes: 5 })).resolves.toMatchObject({ body: expect.any(Buffer) });
    const exchange = await requestTarget(`${origin}/`, { maxBodyBytes: 5 });
    expect(exchange.body.length).toBeLessThanOrEqual(5);
    expect(exchange.bodyTruncated).toBe(true);
    const truncatedCapture = await capture({ cwd, target: `${origin}/large`, maxBodyBytes: 5 });
    expect(truncatedCapture.response.bodyTruncated).toBe(true);
    await expect(requestTarget(`${origin}/slow`, { timeoutMs: 20 })).rejects.toThrow('timed out');
  });

  it('refuses recording file symlinks and symlinked storage parents', async () => {
    const first = await capture({ cwd, target: origin, name: 'safe-id' });
    const outside = await mkdtemp(path.join(os.tmpdir(), 'craftkit-recording-outside-'));
    try {
      const file = path.join(cwd, '.craftkit/recordings/safe-id.json');
      await rm(file);
      await symlink(path.join(outside, 'recording.json'), file);
      await expect(loadRecording('safe-id', cwd)).rejects.toThrow(/symlink/i);
      expect(first.id).toBe('safe-id');
      await rm(file);
      await rm(path.join(cwd, '.craftkit/recordings'), { recursive: true });
      await symlink(outside, path.join(cwd, '.craftkit/recordings'), 'dir');
      await expect(loadRecording('safe-id', cwd)).rejects.toThrow(/symlink/i);
      expect(await readFile(path.join(outside, 'recording.json'), 'utf8').catch(() => 'missing')).toBe('missing');
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it('loads saved data without exposing original secrets and registers Commander commands', async () => {
    const first = await capture({ cwd, target: origin, name: 'safe-id' });
    expect((await loadRecording('safe-id', cwd)).id).toBe(first.id);
    await expect(loadRecording('../safe-id', cwd)).rejects.toThrow('name');
    const program = new Command();
    expect(registerReplay(program).name()).toBe('replay');
    expect(program.commands[0]?.commands.map(command => command.name())).toEqual(['capture', 'record', 'list', 'play', 'compare']);
  });
});
