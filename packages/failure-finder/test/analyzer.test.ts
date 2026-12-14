import { describe, expect, it } from 'vitest';
import { analyzeFailures } from '../src/index.js';

const ids = (source: string, filename = 'sample.ts'): string[] => analyzeFailures(source, filename).findings.map(finding => finding.id);

describe('analyzeFailures', () => {
  it('does not flag ordinary functions or propagated errors', () => {
    const source = `
      export function add(a: number, b: number) { return a + b; }
      export async function load() { return fetch('/health', { signal: AbortSignal.timeout(1000) }); }
      export async function save() { await db.query('UPDATE things SET done = true'); }
      export async function create() { return await stripe.charges.create({ amount: 10 }); }
    `;
    expect(analyzeFailures(source, 'service.ts').findings).toEqual([]);
  });

  it('finds detached external promises and missing network cancellation with evidence', () => {
    const source = `export function notify() {\n  fetch('/notify', { method: 'POST' });\n}`;
    const result = analyzeFailures(source, 'notify.ts');
    expect(ids(source, 'notify.ts')).toEqual(expect.arrayContaining(['failure-finder.unhandled-promise', 'failure-finder.network-timeout']));
    const promise = result.findings.find(finding => finding.id === 'failure-finder.unhandled-promise');
    expect(promise).toMatchObject({
      severity: 'high', confidence: 'confirmed',
      location: { file: 'notify.ts', line: 2 },
      evidence: "fetch('/notify', { method: 'POST' });",
    });
    expect(promise?.suggestion).toMatch(/await|return/i);
  });

  it('accepts catch, then rejection handlers, fallbacks and explicit abort options', () => {
    const source = `
      async function a() { try { await db.query('SELECT 1'); } catch (error) { throw error; } }
      function b() { return fetch('/a', { timeout: 2000 }).catch(error => { throw error; }); }
      async function c() { try { await db.query('SELECT 1'); } catch { return []; } }
      function d() { return axios.get('/a', { signal: controller.signal }).then(response => response.data); }
      function e() { return fetch('/a', { signal }).catch(() => defaultValue); }
      function f() { return fetch('/a', { signal }).then(response => response.json(), error => fallback); }
      async function g() { await Promise.all([db.query('SELECT 1'), db.query('SELECT 2')]); }
    `;
    expect(analyzeFailures(source, 'handled.ts').findings).toEqual([]);
  });

  it('reports empty, comment-only and logging-only catches', () => {
    const source = `
      async function first() { try { await db.query('x'); } catch (error) {} }
      async function second() { try { await db.query('x'); } catch (error) { /* ignore */ } }
      async function third() { try { await db.query('x'); } catch (error) { console.error(error); } }
      function fourth() { return fetch('/x', { signal }).catch(error => logger.error(error)); }
    `;
    const result = analyzeFailures(source, 'catches.ts');
    expect(result.findings.filter(finding => finding.id === 'failure-finder.catch-swallowed')).toHaveLength(2);
    expect(result.findings.filter(finding => finding.id === 'failure-finder.catch-log-only')).toHaveLength(2);
    expect(result.findings.every(finding => finding.confidence === 'confirmed')).toBe(true);
    expect(result.findings.every(finding => finding.suggestion && !/retry/i.test(finding.suggestion))).toBe(true);
  });

  it('detects the queue.publish retry-loop regression without throwing', () => {
    const source = 'async function run() { for(let i=0;i<3;i++){try { await queue.publish(msg); }catch(e) {}} }';
    const result = analyzeFailures(source, 'retry.ts');
    expect(result.findings.map(finding => finding.id)).toEqual(expect.arrayContaining(['failure-finder.retry-non-idempotent', 'failure-finder.catch-swallowed']));
    expect(result.findings.find(finding => finding.id === 'failure-finder.retry-non-idempotent')?.suggestion).toMatch(/idempotency/i);
    expect(result.findings.find(finding => finding.id === 'failure-finder.retry-non-idempotent')?.suggestion).not.toMatch(/add.*retry/i);
  });

  it('does not mistake detached then chains or callback failures for handled rejections', () => {
    const detached = `db.query('SELECT 1').then(rows => console.log(rows));`;
    expect(ids(detached)).toEqual(expect.arrayContaining(['failure-finder.unhandled-promise', 'failure-finder.then-no-rejection']));
    const callback = `fetch('/x', { signal }).then(() => db.save(item));`;
    expect(ids(callback)).toEqual(expect.arrayContaining(['failure-finder.unhandled-promise', 'failure-finder.then-no-rejection']));
  });

  it('flags unbounded, tight and wrapper retries but not a safe classified read retry', () => {
    const dangerous = `
      async function publish() { while (true) { try { await queue.publish(message); } catch (error) { logger.error(error); } } }
      async function read() { for (let i = 0; i < 3; i++) { try { return await db.query('SELECT 1'); } catch (error) { if (error.code !== 'ECONNRESET') throw error; } } }
      const charge = retry(() => stripe.charges.create(request));
    `;
    const result = analyzeFailures(dangerous, 'retries.ts');
    expect(ids(dangerous, 'retries.ts')).toEqual(expect.arrayContaining(['failure-finder.retry-non-idempotent', 'failure-finder.retry-tight-loop']));
    expect(result.findings.filter(finding => finding.id === 'failure-finder.retry-non-idempotent')).toHaveLength(2);
    const safe = `async function read() { for (let i = 0; i < 3; i++) { try { return await db.query('SELECT 1'); } catch (error) { if (error.retryable) { await delay(2 ** i); continue; } throw error; } } throw new Error('attempts exhausted'); }`;
    expect(analyzeFailures(safe, 'safe-retry.ts').findings).toEqual([]);
  });

  it('flags crash handlers which only log or exit successfully', () => {
    const source = `
      process.on('uncaughtException', error => console.error(error));
      process.once('unhandledRejection', () => process.exit(0));
      process.on('unhandledRejection', () => {});
      process.on('uncaughtException', error => { console.error(error); process.exit(1); });
      process.on('uncaughtException', () => { close(() => process.exit(0)); });
    `;
    const result = analyzeFailures(source, 'process.js');
    expect(result.findings.filter(finding => finding.id === 'failure-finder.crash-handler-swallows')).toHaveLength(2);
    expect(result.findings.filter(finding => finding.id === 'failure-finder.crash-handler-success-exit')).toHaveLength(1);
    expect(result.findings).toHaveLength(3);
  });

  it('detects partial side effects in Promise.all but not read-only aggregation', () => {
    const writes = `await Promise.all([db.create(user), queue.publish(event)]);`;
    const mapped = `await Promise.all(orders.map(order => stripe.charges.create(order)));`;
    expect(ids(writes)).toContain('failure-finder.promise-all-partial');
    expect(ids(mapped)).toContain('failure-finder.promise-all-partial');
    expect(analyzeFailures(`await Promise.all([fetch('/a', { signal }), fetch('/b', { signal })]);`, 'reads.ts').findings).toEqual([]);
    expect(ids(`await Promise.all([fetch('/a'), fetch('/b')]);`, 'reads.ts')).toEqual(['failure-finder.network-timeout', 'failure-finder.network-timeout']);
    expect(ids(`await Promise.all([queue.publishMessage(message), payments.createPayment(order)]);`)).toContain('failure-finder.promise-all-partial');
  });

  it('flags discarded allSettled outcomes and Promise executors without reject', () => {
    expect(ids(`Promise.allSettled([db.query('x'), db.query('y')]);`)).toContain('failure-finder.settled-results-discarded');
    expect(analyzeFailures(`const result = await Promise.allSettled([db.query('x')]); for (const item of result) { if (item.status === 'rejected') throw item.reason; }`, 'settled.ts').findings).toEqual([]);
    expect(ids(`function later() { return new Promise(resolve => setTimeout(resolve, 10)); }`)).toContain('failure-finder.promise-no-reject');
  });

  it('reports unsupported languages and syntax problems as limitations', () => {
    const unsupported = analyzeFailures('def broken(:', 'script.py');
    expect(unsupported.findings).toEqual([]);
    expect(unsupported.limitations[0]).toMatch(/Unsupported source file/);
    const invalid = analyzeFailures('const = ;', 'invalid.ts');
    expect(invalid.limitations[0]).toMatch(/parse error/i);
    expect(invalid.overallRisk).toBe('low');
  });

  it('supports JSX and common external module aliases', () => {
    const source = `import axios from 'axios';\nexport function View() { axios.get('/items'); return <div />; }`;
    const result = analyzeFailures(source, 'view.tsx');
    expect(ids(source, 'view.tsx')).toEqual(expect.arrayContaining(['failure-finder.unhandled-promise', 'failure-finder.network-timeout']));
    expect(result.limitations).toEqual([]);
  });
});
