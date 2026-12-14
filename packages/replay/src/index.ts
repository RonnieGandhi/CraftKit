import { emit, readText, redactBody, redactHeaders, redactSecrets, unlinkSafe, writeAtomic } from '@craftkit/core';
import type { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';
import path from 'node:path';

export const REPLAY_VERSION = 1 as const;
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
export const DEFAULT_MAX_RECORDINGS = 100;
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface ReplayRequest {
  method: string;
  target: string;
  headers: Record<string, string | string[]>;
  body: string;
  bodyTruncated: boolean;
}
export interface ReplayResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: string;
  bodyTruncated: boolean;
}
export interface Recording {
  version: typeof REPLAY_VERSION;
  id: string;
  name: string;
  recordedAt: string;
  durationMs: number;
  request: ReplayRequest;
  response: ReplayResponse;
}
export interface RecordOptions {
  cwd?: string;
  target: string;
  name?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  maxRecordings?: number;
  redactHeaders?: string[];
  redactFields?: string[];
  listenPort?: number;
}
export interface PlayOptions {
  cwd?: string;
  timeoutMs?: number;
  target?: string;
  headers?: Record<string, string>;
}
export interface CompareResult {
  ids: [string, string];
  equal: boolean;
  statusChanged: boolean;
  requestChanged: boolean;
  responseHeadersChanged: boolean;
  responseBodyChanged: boolean;
  left: Recording;
  right: Recording;
}

function boundedInteger(value: string, name: string, minimum = 1, maximum = 10_000_000): number {
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be an integer`);
  const result = Number(value);
  if (result < minimum || result > maximum) throw new Error(`${name} must be between ${minimum} and ${maximum}`);
  return result;
}
function normalizeHeaders(headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>): Record<string, string | string[]> {
  return Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string | string[]] => entry[1] !== undefined));
}
function truncateUtf8(buffer: Buffer, maxBytes: number, alreadyTruncated = false): { body: string; truncated: boolean } {
  const truncated = alreadyTruncated || buffer.length > maxBytes;
  return { body: (buffer.length > maxBytes ? buffer.subarray(0, maxBytes) : buffer).toString('utf8'), truncated };
}
function redactNestedBody(body: string, fields?: string[]): string {
  const visit = (value: unknown, level: number): unknown => {
    if (level >= 20) return '[REDACTED]';
    if (Array.isArray(value)) return value.map(item => visit(item, level + 1));
    if (typeof value === 'object' && value !== null) {
      const sensitive = new Set((fields ?? ['password', 'token', 'secret', 'apiKey', 'authorization']).map(field => field.toLowerCase()));
      return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, sensitive.has(key.toLowerCase()) ? '[REDACTED]' : visit(nested, level + 1)]));
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try { return JSON.stringify(visit(JSON.parse(redactBody(value, fields)), level + 1)); } catch { return redactBody(value, fields); }
      }
    }
    return value;
  };
  try { return JSON.stringify(visit(JSON.parse(body), 0)); } catch { return redactBody(body, fields); }
}
function sanitizeBody(body: string, fields?: string[]): string { return redactNestedBody(body, fields); }
function safeName(value: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value) || value === '.' || value === '..') {
    throw new Error('Recording name must be 1-80 letters, numbers, dots, underscores or hyphens');
  }
  return value;
}
function directory(cwd = process.cwd()): string { return path.join(path.resolve(cwd), '.craftkit', 'recordings'); }
function recordingPath(id: string, cwd?: string): string { return path.join(directory(cwd), `${safeName(id)}.json`); }
async function prune(cwd: string | undefined, keep: number): Promise<void> {
  const names = (await fs.readdir(directory(cwd)).catch(() => [] as string[])).filter(name => name.endsWith('.json'));
  const entries = await Promise.all(names.map(async name => ({ name, stat: await fs.stat(path.join(directory(cwd), name)) })));
  entries.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  await Promise.all(entries.slice(keep).map(entry => unlinkSafe(path.resolve(cwd ?? process.cwd()), path.join('.craftkit', 'recordings', entry.name))));
}
function explicitTarget(target: string, protocol?: 'http:' | 'https:'): URL {
  let url: URL;
  try { url = new URL(target); } catch { throw new Error('An absolute HTTP(S) target URL is required'); }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.hash) {
    throw new Error('Target must be an absolute HTTP(S) URL without credentials or a fragment');
  }
  if (protocol && url.protocol !== protocol) throw new Error(`Target must use ${protocol}//`);
  return url;
}
function splitPath(target: URL, route: string): string {
  const incoming = new URL(route, 'http://localhost');
  if (incoming.pathname === '/') return `${target.pathname}${incoming.search}`;
  if (target.pathname === '/') return `${incoming.pathname}${incoming.search}`;
  return `${target.pathname.replace(/\/$/, '')}${incoming.pathname}${incoming.search}`;
}
interface Exchange { status: number; headers: IncomingHttpHeaders; body: Buffer; bodyTruncated: boolean; durationMs: number; }
export async function requestTarget(target: string, options: {
  method?: string; headers?: Record<string, string | string[]>; body?: Buffer | string;
  timeoutMs?: number; maxBodyBytes?: number; path?: string;
} = {}): Promise<Exchange> {
  const url = explicitTarget(target);
  const method = (options.method ?? 'GET').toUpperCase();
  if (!/^[A-Z]+$/.test(method)) throw new Error('Invalid HTTP method');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) throw new Error('Timeout must be 1-300000ms');
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > 10_000_000) throw new Error('Body limit must be 1-10000000 bytes');
  const body = options.body === undefined ? undefined : Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body);
  if (body && body.length > maxBodyBytes) throw new Error(`Request body exceeds ${maxBodyBytes} bytes`);
  return new Promise<Exchange>((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const fail = (error: Error): void => { if (!settled) { settled = true; reject(error); } };
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method, headers: options.headers, path: options.path ?? `${url.pathname}${url.search}`,
    }, response => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let truncated = false;
      response.on('data', (chunk: Buffer) => {
        if (truncated) return;
        bytes += chunk.length;
        if (bytes > maxBodyBytes) {
          const remaining = Math.max(0, chunk.length - (bytes - maxBodyBytes));
          if (remaining) chunks.push(chunk.subarray(0, remaining));
          truncated = true;
          // Stop the transport at the boundary; do not download an unbounded
          // response merely to discover that only a prefix is wanted.
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      const finish = (): void => {
        if (settled) return;
        settled = true;
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks), bodyTruncated: truncated, durationMs: Date.now() - started });
      };
      response.on('end', finish);
      response.on('close', finish);
      response.on('error', error => { if (!truncated) fail(error); });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
    request.on('error', fail);
    if (body) request.write(body);
    request.end();
  });
}

/** Make one explicit outbound request and save its redacted request and response. */
export async function capture(options: RecordOptions): Promise<Recording> {
  const target = explicitTarget(options.target);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const requestHeaders = normalizeHeaders(options.headers ?? {});
  const exchange = await requestTarget(target.toString(), {
    method: options.method ?? 'GET', headers: requestHeaders, body: options.body ?? '',
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxBodyBytes,
  });
  const responseBody = truncateUtf8(exchange.body, maxBodyBytes, exchange.bodyTruncated);
  const recording: Recording = {
    version: REPLAY_VERSION,
    id: options.name ? safeName(options.name) : `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
    name: options.name ?? 'capture',
    recordedAt: new Date().toISOString(), durationMs: exchange.durationMs,
    request: {
      method: (options.method ?? 'GET').toUpperCase(), target: redactSecrets(target.toString()),
      headers: redactHeaders(requestHeaders, options.redactHeaders),
      body: sanitizeBody(options.body ?? '', options.redactFields), bodyTruncated: false,
    },
    response: {
      status: exchange.status, headers: redactHeaders(normalizeHeaders(exchange.headers), options.redactHeaders),
      body: sanitizeBody(responseBody.body, options.redactFields), bodyTruncated: responseBody.truncated,
    },
  };
  await saveRecording(recording, options.cwd);
  await prune(options.cwd, options.maxRecordings ?? DEFAULT_MAX_RECORDINGS);
  return recording;
}

/** Start a loopback reverse proxy. Each inbound exchange is recorded independently. */
export async function startRecordingProxy(options: RecordOptions): Promise<{ url: string; close: () => Promise<void> }> {
  const target = explicitTarget(options.target);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const server = http.createServer((incoming, outgoing) => { void (async () => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of incoming) {
      const buffer = Buffer.from(chunk as Buffer);
      size += buffer.length;
      if (size > maxBodyBytes) {
        outgoing.writeHead(413, { connection: 'close' }).end('Request body limit exceeded');
        incoming.destroy();
        return;
      }
      chunks.push(buffer);
    }
    try {
      const body = Buffer.concat(chunks);
      const headers = normalizeHeaders(incoming.headers);
      delete headers.host;
      delete headers['content-length'];
      const exchange = await requestTarget(target.toString(), {
        method: incoming.method ?? 'GET', headers, body, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxBodyBytes, path: splitPath(target, incoming.url ?? '/'),
      });
      const responseBody = truncateUtf8(exchange.body, maxBodyBytes, exchange.bodyTruncated);
      const requestHeaders = normalizeHeaders(incoming.headers);
      const recording: Recording = {
        version: REPLAY_VERSION,
        id: `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`,
        name: options.name ?? 'proxy', recordedAt: new Date().toISOString(), durationMs: exchange.durationMs,
        request: {
          method: incoming.method ?? 'GET', target: redactSecrets(new URL(splitPath(target, incoming.url ?? '/'), target).toString()),
          headers: redactHeaders(requestHeaders, options.redactHeaders),
          body: sanitizeBody(body.toString('utf8'), options.redactFields), bodyTruncated: false,
        },
        response: {
          status: exchange.status, headers: redactHeaders(normalizeHeaders(exchange.headers), options.redactHeaders),
          body: sanitizeBody(responseBody.body, options.redactFields), bodyTruncated: responseBody.truncated,
        },
      };
      await saveRecording(recording, options.cwd);
      await prune(options.cwd, options.maxRecordings ?? DEFAULT_MAX_RECORDINGS);
      const sent = Buffer.from(responseBody.body);
      const responseHeaders = { ...exchange.headers, 'content-length': String(sent.length) };
      delete responseHeaders['transfer-encoding'];
      outgoing.writeHead(exchange.status, responseHeaders);
      outgoing.end(sent);
    } catch (error) {
      if (!outgoing.headersSent) outgoing.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      outgoing.end(`Replay proxy error: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    }
  })().catch((error: unknown) => { outgoing.destroy(error instanceof Error ? error : new Error(String(error))); });
  });
  const port = options.listenPort ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('Invalid proxy port');
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine proxy address');
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise(resolve => server.close(() => resolve())) };
}

function validateRecording(value: unknown): Recording {
  if (!value || typeof value !== 'object') throw new Error('Invalid recording');
  const recording = value as Partial<Recording>;
  if (recording.version !== REPLAY_VERSION || typeof recording.id !== 'string' || !recording.request || !recording.response ||
      typeof recording.request.target !== 'string' || typeof recording.response.status !== 'number') throw new Error('Unsupported or invalid recording');
  return recording as Recording;
}
export async function loadRecording(id: string, cwd?: string): Promise<Recording> {
  const raw = await readText(path.resolve(cwd ?? process.cwd()), path.join('.craftkit', 'recordings', `${safeName(id)}.json`), 20_000_000);
  return validateRecording(JSON.parse(raw) as unknown);
}
export async function saveRecording(recording: Recording, cwd?: string): Promise<void> {
  await writeAtomic(recordingPath(recording.id, cwd), `${JSON.stringify(recording, null, 2)}\n`, { root: path.resolve(cwd ?? process.cwd()) });
}
export async function listRecordings(cwd?: string): Promise<Array<Pick<Recording, 'id' | 'name' | 'recordedAt' | 'durationMs'> & { method: string; target: string; status: number }>> {
  const names = (await fs.readdir(directory(cwd)).catch(() => [] as string[])).filter(name => name.endsWith('.json')).sort().reverse();
  return Promise.all(names.slice(0, DEFAULT_MAX_RECORDINGS).map(async name => {
    const recording = await loadRecording(name.slice(0, -5), cwd);
    return { id: recording.id, name: recording.name, recordedAt: recording.recordedAt, durationMs: recording.durationMs,
      method: recording.request.method, target: recording.request.target, status: recording.response.status };
  }));
}
export async function playRecording(id: string, options: PlayOptions = {}): Promise<ReplayResponse> {
  const recording = await loadRecording(id, options.cwd);
  const target = explicitTarget(options.target ?? recording.request.target);
  // An explicit target is a deliberate trust-boundary crossing and may replace
  // the complete URL, including its path. Redacted credentials are never restored.
  const maxBodyBytes = Math.max(DEFAULT_MAX_BODY_BYTES, Buffer.byteLength(recording.request.body));
  const exchange = await requestTarget(target.toString(), {
    method: recording.request.method, headers: { ...recording.request.headers, ...options.headers },
    body: recording.request.body, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxBodyBytes,
  });
  const body = truncateUtf8(exchange.body, DEFAULT_MAX_BODY_BYTES, exchange.bodyTruncated);
  return { status: exchange.status, headers: redactHeaders(normalizeHeaders(exchange.headers)),
    body: sanitizeBody(body.body), bodyTruncated: body.truncated };
}
export async function compareRecordings(leftId: string, rightId: string, cwd?: string): Promise<CompareResult> {
  const [left, right] = await Promise.all([loadRecording(leftId, cwd), loadRecording(rightId, cwd)]);
  const canonical = (headers: Record<string, string | string[]>): Record<string, string | string[]> => Object.fromEntries(Object.entries(redactHeaders(headers)).filter(([key]) => !['date', 'content-length', 'etag', 'last-modified'].includes(key.toLowerCase())).sort(([a], [b]) => a.localeCompare(b)));
  const requestChanged = left.request.method !== right.request.method || left.request.target !== right.request.target || left.request.body !== right.request.body;
  const statusChanged = left.response.status !== right.response.status;
  const responseHeadersChanged = JSON.stringify(canonical(left.response.headers)) !== JSON.stringify(canonical(right.response.headers));
  const responseBodyChanged = left.response.body !== right.response.body;
  return { ids: [left.id, right.id], equal: !(requestChanged || statusChanged || responseHeadersChanged || responseBodyChanged), statusChanged, requestChanged, responseHeadersChanged, responseBodyChanged, left, right };
}

function parseHeaders(values: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const value of values) {
    const colon = value.indexOf(':');
    if (colon < 1) throw new Error(`Invalid header (expected Name: value): ${value}`);
    result[value.slice(0, colon).trim()] = value.slice(colon + 1).trim();
  }
  return result;
}
function addRecordOptions(command: ReturnType<Command['command']>): void {
  command.requiredOption('--target <url>', 'explicit absolute HTTP(S) target URL')
    .option('--name <name>', 'recording name (capture ID when supplied)')
    .option('-H, --header <header...>', 'request header, Name: value (repeat or supply multiple)', [])
    .option('--max-body-bytes <bytes>', 'per-request/response body limit', DEFAULT_MAX_BODY_BYTES.toString())
    .option('--max-recordings <count>', 'maximum stored recordings', DEFAULT_MAX_RECORDINGS.toString())
    .option('--timeout <ms>', 'outbound timeout', DEFAULT_TIMEOUT_MS.toString())
    .option('--redact-header <name...>', 'additional header names to redact', [])
    .option('--redact-field <name...>', 'additional JSON body fields to redact', []);
}
interface RecordCliOptions { target: string; name?: string; header: string[]; maxBodyBytes: string; maxRecordings: string; timeout: string; redactHeader: string[]; redactField: string[]; method?: string; body?: string; listenPort: string; }
function recordOptions(options: RecordCliOptions): RecordOptions {
  return { target: options.target, ...(options.name ? { name: options.name } : {}), headers: parseHeaders(options.header),
    maxBodyBytes: boundedInteger(options.maxBodyBytes, 'Body limit'), maxRecordings: boundedInteger(options.maxRecordings, 'Recording limit', 1, 1000),
    timeoutMs: boundedInteger(options.timeout, 'Timeout', 1, 300_000), redactHeaders: options.redactHeader, redactFields: options.redactField,
    ...(options.method ? { method: options.method } : {}), ...(options.body !== undefined ? { body: options.body } : {}) };
}
export function registerReplay(program: Command): Command {
  const replay = program.command('replay').description('Record, replay and compare HTTP interactions');
  const captureCommand = replay.command('capture').description('make one explicit outbound request and record it');
  addRecordOptions(captureCommand);
  captureCommand.option('-X, --method <method>', 'HTTP method', 'GET').option('--body <text>', 'request body')
    .action(async (options: RecordCliOptions) => emit(captureCommand, await capture(recordOptions(options))));
  const record = replay.command('record').description('run a localhost reverse proxy that records exchanges');
  addRecordOptions(record);
  record.option('--listen-port <port>', 'loopback port; 0 chooses a free port', '8788')
    .action(async (options: RecordCliOptions) => {
      const proxy = await startRecordingProxy({ ...recordOptions(options), listenPort: boundedInteger(options.listenPort, 'Port', 0, 65_535) });
      console.log(`Recording proxy listening at ${proxy.url}; target ${new URL(options.target).origin}. Ctrl-C to stop.`);
      const close = (): void => { void proxy.close().then(() => process.exit(0)); };
      process.once('SIGINT', close); process.once('SIGTERM', close);
    });
  replay.command('list').description('list saved recordings').action(async () => emit(replay, await listRecordings()));
  replay.command('play <id>').description('send a saved request; target is explicit or comes from the recording')
    .option('--target <url>', 'explicit URL on the same origin').option('--timeout <ms>', 'timeout', DEFAULT_TIMEOUT_MS.toString())
    .option('-H, --header <header...>', 'additional/replacement headers', [])
    .action(async (id: string, options: { target?: string; timeout: string; header: string[] }, command: Command) => emit(command, await playRecording(id, { ...(options.target ? { target: options.target } : {}), timeoutMs: boundedInteger(options.timeout, 'Timeout', 1, 300_000), headers: parseHeaders(options.header) })));
  replay.command('compare <left> <right>').description('compare two saved recordings')
    .action(async (left: string, right: string, command: Command) => emit(command, await compareRecordings(left, right)));
  replay.addHelpText('after', '\nCapture from an existing command: craftkit replay capture --target http://127.0.0.1:3000/health -H "Accept: application/json"\nProxy capture: craftkit replay record --target https://api.example.com, then point your local client at the printed loopback URL.');
  return replay;
}
export default registerReplay;
