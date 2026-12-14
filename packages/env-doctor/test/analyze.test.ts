import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeEnv } from '../src/analyze.js';
import { writeExample } from '../src/example.js';

const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'craftkit-env-'));
  temporary.push(dir);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}
const schema = JSON.stringify({ version: 1, variables: {
  PORT: { type: 'number', example: '3000' },
  MODE: { type: 'enum', values: ['dev', 'prod'] },
  OPTIONAL: { type: 'boolean', optional: true },
  API_SECRET: { type: 'string', secret: true }
} });

describe('analyzeEnv', () => {
  it('reports missing and invalid values, example differences, and unused variables', async () => {
    const cwd = await project({
      '.craftkit/env.schema.json': schema,
      '.env': 'PORT=nope\nAPI_TOKEN=actual-token\nUNUSED=yes\n',
      '.env.example': 'PORT=3000\nAPI_TOKEN=placeholder\nONLY_EXAMPLE=value\n',
      'src/app.ts': 'const port = process.env.PORT; const token = process.env.API_TOKEN;'
    });
    const report = await analyzeEnv({ cwd });
    expect(report.data.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'invalid-value', variable: 'PORT' }),
      expect.objectContaining({ code: 'required-missing', variable: 'MODE' }),
      expect.objectContaining({ code: 'required-missing', variable: 'API_SECRET' })
    ]));
    expect(report.data.issues.some(issue => issue.variable === 'OPTIONAL')).toBe(false);
    expect(report.data.differences).toEqual(expect.arrayContaining([
      expect.objectContaining({ variable: 'PORT', kind: 'different' }),
      expect.objectContaining({ variable: 'UNUSED', kind: 'missing-example' }),
      expect.objectContaining({ variable: 'ONLY_EXAMPLE', kind: 'missing-actual' })
    ]));
    expect(report.data.unusedVariables).toEqual(['UNUSED']);
    expect(report.data.codeReferences.PORT).toEqual(['src/app.ts:1']);
    expect(JSON.stringify(report)).not.toContain('actual-token');
    expect(report.data.actual.API_TOKEN).toBe('[REDACTED]');
  });

  it('honors explicit schema secret markers for otherwise ordinary names', async () => {
    const cwd = await project({
      '.craftkit/env.schema.json': JSON.stringify({ variables: { CREDENTIAL: { type: 'string', secret: true } } }),
      '.env': 'CREDENTIAL=do-not-print\n', '.env.example': 'CREDENTIAL=old-secret\n'
    });
    const text = JSON.stringify(await analyzeEnv({ cwd }));
    expect(text).not.toContain('do-not-print');
    expect(text).not.toContain('old-secret');
  });

  it('does not use .env contents as source references', async () => {
    const cwd = await project({ '.env': 'ONLY_HERE=value\n' });
    const report = await analyzeEnv({ cwd });
    expect(report.data.unusedVariables).toEqual(['ONLY_HERE']);
    expect(report.data.codeReferences.ONLY_HERE).toEqual([]);
  });

  it('surfaces malformed schema as a non-secret diagnostic', async () => {
    const cwd = await project({ '.craftkit/env.schema.json': '{bad', '.env': 'PASSWORD=private\n' });
    const report = await analyzeEnv({ cwd });
    expect(report.data.issues[0]).toMatchObject({ code: 'schema-invalid' });
    expect(JSON.stringify(report)).not.toContain('private');
  });
});

describe('writeExample', () => {
  it('creates a redacted example from schema and actual values', async () => {
    const cwd = await project({
      '.craftkit/env.schema.json': schema,
      '.env': 'PORT=8080\nAPI_SECRET=very-private\nAPI_TOKEN=also-private\nEXTRA=value\n',
      'src/app.ts': 'process.env.API_SECRET;'
    });
    const result = await writeExample({ cwd });
    expect(result.created).toBe(true);
    expect(result.content).toContain('PORT="8080"');
    expect(result.content).toContain('API_SECRET="[REDACTED]"');
    expect(result.content).toContain('API_TOKEN="[REDACTED]"');
    expect(result.content).not.toContain('very-private');
    expect(result.content).not.toContain('also-private');
    expect(result.content).toContain('MODE="[REDACTED]"');
    expect(await readFile(path.join(cwd, '.env'), 'utf8')).toContain('very-private');
  });

  it('redacts existing sensitive declarations while preserving export syntax', async () => {
    const syntheticValue = ['already', 'exposed'].join('-');
    const cwd = await project({ '.env': 'OTHER=new\n', '.env.example': `# keep\nexport API_TOKEN="first-line\n${syntheticValue}"\nPUBLIC=safe\n` }); // craftkit-ignore: synthetic multiline redaction fixture
    const result = await writeExample({ cwd });
    expect(result.content).toContain('# keep\nexport API_TOKEN="[REDACTED]"');
    expect(result.content).toContain('PUBLIC=safe');
    expect(result.content).toContain('OTHER="new"');
    expect(result.content).not.toContain(syntheticValue);
    expect(result.content).not.toContain(syntheticValue);
  });

  it('rejects example destinations outside the project', async () => {
    const cwd = await project({ '.env': 'A=value\n' });
    await expect(writeExample({ cwd, exampleFile: '../outside.env' })).rejects.toThrow(/escapes/);
  });

  it('copies non-secret actual values and preserves existing example values', async () => {
    const cwd = await project({ '.env': 'HOST=localhost\nTOKEN=private\nNEW=value\n', '.env.example': '# keep me\nHOST=example.test\n' });
    const result = await writeExample({ cwd });
    expect(result.content).toContain('# keep me\nHOST=example.test');
    expect(result.content).toContain('TOKEN="[REDACTED]"');
    expect(result.content).toContain('NEW="value"');
    expect(result.content).not.toContain('private');
  });
});
