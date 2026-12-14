import { spawn } from 'node:child_process';
import path from 'node:path';

export class GitError extends Error { constructor(message: string, readonly exitCode?: number) { super(message); this.name = 'GitError'; } }
export function runProcess(command: string, args: string[], options: { cwd?: string; input?: string; timeout?: number } = {}): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = options.timeout ? setTimeout(() => { child.kill(); reject(new Error(`Command timed out after ${options.timeout}ms`)); }, options.timeout) : undefined;
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
    child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
    child.on('error', e => { if (timer) clearTimeout(timer); reject(e); });
    child.on('close', code => { if (timer) clearTimeout(timer); resolve({ stdout, stderr, code: code ?? 1 }); });
    child.stdin.end(options.input);
  });
}
export async function git(args: string[], cwd = process.cwd(), allowFailure = false): Promise<string> {
  let result;
  try { result = await runProcess('git', args, { cwd }); }
  catch (e) { throw new GitError(`Could not execute Git: ${e instanceof Error ? e.message : String(e)}`); }
  if (result.code !== 0 && !allowFailure) throw new GitError(result.stderr.trim() || `git ${args.join(' ')} failed`, result.code);
  return result.stdout;
}
export async function requireRepository(cwd = process.cwd()): Promise<string> {
  const root = (await git(['rev-parse', '--show-toplevel'], cwd)).trim();
  if (!root) throw new GitError('Not inside a Git repository.');
  return root;
}
export interface DiffLine { content: string; line: number }
export interface DiffFile { path: string; oldPath?: string; kind: 'added' | 'modified' | 'deleted' | 'renamed'; binary: boolean; additions: DiffLine[]; deletions: DiffLine[] }
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined, oldLine = 0, newLine = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = { path: '', kind: 'modified', binary: false, additions: [], deletions: [] };
      files.push(file); continue;
    }
    if (!file) continue;
    if (line.startsWith('rename from ')) { file.kind = 'renamed'; file.oldPath = line.slice(12); }
    else if (line.startsWith('+++ ')) file.path = cleanDiffPath(line.slice(4));
    else if (line.startsWith('--- ')) { const p = cleanDiffPath(line.slice(4)); if (p !== '/dev/null') file.oldPath = p; }
    else if (line.startsWith('new file mode')) file.kind = 'added';
    else if (line.startsWith('deleted file mode')) file.kind = 'deleted';
    else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) file.binary = true;
    else if (line.startsWith('@@ ')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) { oldLine = Number(m[1]); newLine = Number(m[2]); }
    } else if (line.startsWith('+')) { file.additions.push({ content: line.slice(1), line: newLine++ }); }
    else if (line.startsWith('-')) { file.deletions.push({ content: line.slice(1), line: oldLine++ }); }
    else if (line.startsWith(' ')) { oldLine++; newLine++; }
  }
  for (const f of files) { if (f.kind === 'deleted') f.path = f.oldPath ?? f.path; if (!f.path) f.path = f.oldPath ?? 'unknown'; }
  return files;
}
function cleanDiffPath(p: string): string { return p === '/dev/null' ? p : p.replace(/^"|"$/g, '').replace(/^[ab]\//, ''); }
export async function getDiff(cwd = process.cwd(), base?: string): Promise<string> {
  await requireRepository(cwd);
  const args = base ? ['diff', '--find-renames', '--binary', `${base}...HEAD`, '--'] : ['diff', '--find-renames', '--binary', 'HEAD', '--'];
  if (base?.startsWith('-')) throw new GitError(`Base revision may not begin with "-": ${base}`);
  const hasHead = base !== undefined || (await runProcess('git', ['rev-parse', '--verify', 'HEAD'], { cwd })).code === 0;
  let text = hasHead ? await git(args, cwd) : '';
  if (!base && !hasHead) {
    // git diff HEAD already includes the index when HEAD exists. Only an
    // unborn repository needs a separate empty-tree index diff.
    const tree = (await git(['hash-object', '-t', 'tree', '/dev/null'], cwd)).trim();
    text = await git(['diff', '--find-renames', '--binary', '--cached', tree, '--'], cwd);
  }
  return text;
}
export async function changedFiles(cwd = process.cwd(), base?: string): Promise<string[]> {
  const text = await getDiff(cwd, base);
  return parseUnifiedDiff(text).map(f => f.path).filter(p => p !== '/dev/null');
}
export function relativeFile(root: string, file: string): string {
  const resolved = path.resolve(root, file);
  const relative = path.relative(root, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Path escapes repository: ${file}`);
  return relative;
}
