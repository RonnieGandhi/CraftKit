import { emit, readText, redactBody, redactHeaders, redactSecrets, unlinkSafe, writeAtomic } from '@craftkit/core';
import type { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

export const WEBHOOK_VERSION = 1 as const;
export const DEFAULT_WEBHOOK_PORT = 8787;
export const DEFAULT_WEBHOOK_BODY_LIMIT = 64 * 1024;
export const DEFAULT_WEBHOOK_STORAGE_LIMIT = 100;

export interface CapturedWebhook {
  version: typeof WEBHOOK_VERSION;
  id: string;
  receivedAt: string;
  method: string;
  path: string;
  headers: Record<string, string | string[]>;
  body: string;
  bodyTruncated: boolean;
  bytesReceived: number;
  responseStatus: number;
}
export interface WebhookListenerOptions {
  cwd?: string;
  host?: string;
  port?: number;
  methods?: string[];
  path?: string;
  responseStatus?: number;
  responseBody?: string;
  maxBodyBytes?: number;
  maxRequests?: number;
  redactHeaders?: string[];
  redactFields?: string[];
}
export interface WebhookReplayResult {
  id: string;
  target: string;
  status: number;
  headers: Record<string, string | string[]>;
  body: string;
  bodyTruncated: boolean;
}
export interface WebhookListener {
  url: string;
  close: () => Promise<void>;
}

function safeId(id: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id) || id === '.' || id === '..') throw new Error('Invalid webhook ID');
  return id;
}
function storageDirectory(cwd = process.cwd()): string { return path.join(path.resolve(cwd), '.craftkit', 'webhooks'); }
function webhookPath(id: string, cwd?: string): string { return path.join(storageDirectory(cwd), `${safeId(id)}.json`); }
function normalizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string | string[]> {
  return Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string | string[]] => entry[1] !== undefined));
}
function limitedBody(buffer: Buffer, limit: number): { body: string; truncated: boolean } {
  return { body: buffer.subarray(0, limit).toString('utf8'), truncated: buffer.length > limit };
}
function checkLimit(value: number, name: string, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`);
}
function parseMethods(methods?: string[]): Set<string> | undefined {
  if (!methods?.length) return undefined;
  const result = new Set(methods.flatMap(method => method.split(',')).map(method => method.trim().toUpperCase()).filter(Boolean));
  for (const method of result) if (!/^[A-Z]+$/.test(method)) throw new Error(`Invalid HTTP method filter: ${method}`);
  return result.size ? result : undefined;
}
function matchesPath(actual: string, filter?: string): boolean {
  if (!filter) return true;
  if (!filter.startsWith('/')) throw new Error('Path filter must begin with /');
  if (filter.endsWith('*')) return actual.startsWith(filter.slice(0, -1));
  return actual === filter;
}
async function pruneWebhooks(cwd: string | undefined, keep: number): Promise<void> {
  const directory = storageDirectory(cwd);
  const names = (await fs.readdir(directory).catch(() => [] as string[])).filter(name => name.endsWith('.json'));
  const entries = await Promise.all(names.map(async name => ({ name, stat: await fs.stat(path.join(directory, name)) })));
  entries.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  await Promise.all(entries.slice(keep).map(entry => unlinkSafe(path.resolve(cwd ?? process.cwd()), path.join('.craftkit', 'webhooks', entry.name))));
}
export async function saveWebhook(webhook: CapturedWebhook, cwd?: string): Promise<void> {
  await writeAtomic(webhookPath(webhook.id, cwd), `${JSON.stringify(webhook, null, 2)}\n`, { root: path.resolve(cwd ?? process.cwd()) });
}
function validateWebhook(value: unknown): CapturedWebhook {
  if (!value || typeof value !== 'object') throw new Error('Invalid webhook');
  const webhook = value as Partial<CapturedWebhook>;
  if (webhook.version !== WEBHOOK_VERSION || typeof webhook.id !== 'string' || typeof webhook.method !== 'string' ||
      typeof webhook.path !== 'string' || typeof webhook.body !== 'string' || !webhook.headers || typeof webhook.responseStatus !== 'number') {
    throw new Error('Unsupported or invalid webhook');
  }
  return webhook as CapturedWebhook;
}
export async function loadWebhook(id: string, cwd?: string): Promise<CapturedWebhook> {
  const raw = await readText(path.resolve(cwd ?? process.cwd()), path.join('.craftkit', 'webhooks', `${safeId(id)}.json`), 10_000_000);
  return validateWebhook(JSON.parse(raw) as unknown);
}
export async function listWebhooks(options: { cwd?: string; limit?: number; method?: string; path?: string } = {}): Promise<CapturedWebhook[]> {
  const limit = options.limit ?? 20;
  checkLimit(limit, 'List limit', 1, DEFAULT_WEBHOOK_STORAGE_LIMIT);
  const names = (await fs.readdir(storageDirectory(options.cwd)).catch(() => [] as string[])).filter(name => name.endsWith('.json')).sort().reverse();
  const webhooks = await Promise.all(names.slice(0, DEFAULT_WEBHOOK_STORAGE_LIMIT).map(name => loadWebhook(name.slice(0, -5), options.cwd)));
  return webhooks.filter(webhook => (!options.method || webhook.method === options.method.toUpperCase()) && matchesPath(new URL(webhook.path, 'http://localhost').pathname, options.path)).slice(0, limit);
}

/** Listen on loopback only. Matching requests are redacted before being persisted. */
export async function startWebhookListener(options: WebhookListenerOptions = {}): Promise<WebhookListener> {
  const host = options.host ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') throw new Error('Webhook listener must use a loopback host');
  const port = options.port ?? DEFAULT_WEBHOOK_PORT;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_WEBHOOK_BODY_LIMIT;
  const maxRequests = options.maxRequests ?? DEFAULT_WEBHOOK_STORAGE_LIMIT;
  const responseStatus = options.responseStatus ?? 200;
  checkLimit(port, 'Port', 0, 65_535);
  checkLimit(maxBodyBytes, 'Body limit', 1, 10_000_000);
  checkLimit(maxRequests, 'Storage limit', 1, 1000);
  checkLimit(responseStatus, 'Response status', 200, 599);
  const methods = parseMethods(options.methods);
  const responseBody = options.responseBody ?? '{"received":true}';
  checkLimit(Buffer.byteLength(responseBody), 'Response body', 0, 10_000_000);
  const server = http.createServer((request, response) => { void (async () => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    let size = 0;
    let limited = false;
    let clientError = false;
    try {
      for await (const chunk of request) {
        const buffer = Buffer.from(chunk as Buffer);
        size += buffer.length;
        if (size > maxBodyBytes) {
          if (!limited) {
            limited = true;
            chunks.length = 0;
            response.writeHead(413, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
            response.end('Webhook body limit exceeded');
          }
          continue;
        }
        chunks.push(buffer);
      }
    } catch { clientError = true; }
    if (clientError || limited) return;
    const parsed = new URL(request.url ?? '/', 'http://localhost');
    const method = request.method ?? 'GET';
    if (!matchesPath(parsed.pathname, options.path)) { response.writeHead(404).end('Not captured: path filtered'); return; }
    if (methods && !methods.has(method)) { response.writeHead(405, { allow: [...methods].join(', ') }).end('Not captured: method filtered'); return; }
    const body = Buffer.concat(chunks);
    const webhook: CapturedWebhook = {
      version: WEBHOOK_VERSION,
      id: `${new Date(started).toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
      receivedAt: new Date(started).toISOString(), method, path: redactSecrets(`${parsed.pathname}${parsed.search}`),
      headers: redactHeaders(normalizeHeaders(request.headers), options.redactHeaders),
      body: redactBody(body.toString('utf8'), options.redactFields), bodyTruncated: false,
      bytesReceived: size, responseStatus,
    };
    try {
      await saveWebhook(webhook, options.cwd);
      await pruneWebhooks(options.cwd, maxRequests);
      response.writeHead(responseStatus, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(responseBody) });
      response.end(responseBody);
    } catch (error) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`Could not store webhook: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    }
  })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))); });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine listener address');
  return { url: `http://${host === '::1' ? '[::1]' : host}:${address.port}`, close: () => new Promise(resolve => server.close(() => resolve())) };
}

/** Replay requires an explicit destination. Redirects are never followed. */
export async function replayWebhook(id: string, options: { cwd?: string; target: string; timeoutMs?: number; maxBodyBytes?: number }): Promise<WebhookReplayResult> {
  const webhook = await loadWebhook(id, options.cwd);
  let target: URL;
  try { target = new URL(options.target); } catch { throw new Error('Replay requires an absolute HTTP(S) --target URL'); }
  if ((target.protocol !== 'http:' && target.protocol !== 'https:') || target.username || target.password || target.hash) throw new Error('Replay target must be HTTP(S), without credentials or a fragment');
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_WEBHOOK_BODY_LIMIT;
  checkLimit(timeoutMs, 'Timeout', 1, 300_000);
  checkLimit(maxBodyBytes, 'Body limit', 1, 10_000_000);
  const headers = Object.fromEntries(Object.entries(webhook.headers).filter(([name]) => !['host', 'content-length', 'transfer-encoding', 'connection'].includes(name.toLowerCase())).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value]));
  const response = await fetch(target, { method: webhook.method, headers, ...(['GET', 'HEAD'].includes(webhook.method) ? {} : { body: webhook.body }),
    redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) { await reader.cancel(); break; }
      chunks.push(value);
    }
  } finally { reader?.releaseLock(); }
  const body = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
  const limited = limitedBody(body, maxBodyBytes);
  return { id, target: redactSecrets(target.toString()), status: response.status,
    headers: redactHeaders(Object.fromEntries(response.headers.entries())), body: redactBody(limited.body),
    bodyTruncated: limited.truncated || size > maxBodyBytes };
}

function integer(value: string, name: string, min = 1, max = 10_000_000): number {
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be an integer`);
  const number = Number(value);
  checkLimit(number, name, min, max);
  return number;
}
export function registerWebhook(program: Command): Command {
  const webhook = program.command('webhook').description('Inspect, store and replay localhost webhooks');
  webhook.command('listen').description('start a loopback-only webhook listener')
    .option('--port <port>', 'loopback listen port', DEFAULT_WEBHOOK_PORT.toString())
    .option('--method <methods>', 'comma-separated method allowlist')
    .option('--path <path>', 'exact path or prefix ending in *')
    .option('--status <status>', 'response status for captured requests', '200')
    .option('--response-body <text>', 'response body', '{"received":true}')
    .option('--max-body-bytes <bytes>', 'request body limit', DEFAULT_WEBHOOK_BODY_LIMIT.toString())
    .option('--max-requests <count>', 'maximum stored requests', DEFAULT_WEBHOOK_STORAGE_LIMIT.toString())
    .option('--redact-header <name...>', 'additional sensitive headers', [])
    .option('--redact-field <name...>', 'additional sensitive JSON fields', [])
    .action(async (options: { port: string; method?: string; path?: string; status: string; responseBody: string; maxBodyBytes: string; maxRequests: string; redactHeader: string[]; redactField: string[] }) => {
      const listener = await startWebhookListener({ port: integer(options.port, 'Port', 0, 65_535), ...(options.method ? { methods: options.method.split(',') } : {}),
        ...(options.path ? { path: options.path } : {}), responseStatus: integer(options.status, 'Status', 200, 599), responseBody: options.responseBody,
        maxBodyBytes: integer(options.maxBodyBytes, 'Body limit'), maxRequests: integer(options.maxRequests, 'Storage limit', 1, 1000),
        redactHeaders: options.redactHeader, redactFields: options.redactField });
      console.log(`Webhook listener: ${listener.url}. Ctrl-C to stop.`);
      const close = (): void => { void listener.close().then(() => process.exit(0)); };
      process.once('SIGINT', close); process.once('SIGTERM', close);
    });
  webhook.command('list').description('list saved webhooks, newest first')
    .option('--limit <count>', 'maximum results', '20').option('--method <method>', 'method filter').option('--path <path>', 'path filter')
    .action(async (options: { limit: string; method?: string; path?: string }, command: Command) => emit(command, await listWebhooks({ limit: integer(options.limit, 'List limit', 1, 100), ...(options.method ? { method: options.method } : {}), ...(options.path ? { path: options.path } : {}) })));
  webhook.command('show <id>').description('show a redacted saved webhook').action(async (id: string, command: Command) => emit(command, await loadWebhook(id)));
  webhook.command('replay <id>').description('replay a saved webhook to an explicit target')
    .requiredOption('--target <url>', 'absolute HTTP(S) destination').option('--timeout <ms>', 'request timeout', '10000')
    .option('--max-body-bytes <bytes>', 'response body limit', DEFAULT_WEBHOOK_BODY_LIMIT.toString())
    .action(async (id: string, options: { target: string; timeout: string; maxBodyBytes: string }, command: Command) => emit(command, await replayWebhook(id, { target: options.target, timeoutMs: integer(options.timeout, 'Timeout', 1, 300_000), maxBodyBytes: integer(options.maxBodyBytes, 'Body limit') })));
  return webhook;
}
export default registerWebhook;
