import fs from 'node:fs/promises';
import path from 'node:path';
import { relativeFile } from './git.js';

export async function exists(file: string): Promise<boolean> { try { await fs.access(file); return true; } catch { return false; } }
export function safePath(root: string, input: string): string {
  const rel = relativeFile(path.resolve(root), input);
  return path.resolve(root, rel);
}
export async function assertSafeReadPath(root: string, input: string): Promise<string> {
  const target = safePath(root, input);
  const relative = path.relative(path.resolve(root), target);
  let current = path.resolve(root);
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    if (info.isSymbolicLink()) throw new Error(`Read path contains a symlink: ${input}`);
  }
  return target;
}
export async function readText(root: string, input: string, maxBytes = 2_000_000): Promise<string> {
  const target = await assertSafeReadPath(root, input);
  const realRoot = await fs.realpath(path.resolve(root));
  const real = await fs.realpath(target);
  const rel = path.relative(realRoot, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Symlink escapes allowed directory: ${input}`);
  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new Error(`Not a file: ${input}`);
  if (stat.size > maxBytes) throw new Error(`File exceeds ${maxBytes} byte limit: ${input}`);
  return fs.readFile(real, 'utf8');
}
export interface SafeWriteOptions { root?: string; mode?: number }
function resolvedRoot(root: string | undefined): string { return path.resolve(root ?? process.cwd()); }
async function prepareWrite(file: string, root: string | undefined, createDirectories = true): Promise<{ file: string; temporary: string }> {
  const target = root === undefined ? path.resolve(file) : safePath(resolvedRoot(root), file);
  if (target.includes('\0')) throw new Error('Write path contains a NUL character.');
  const parent = path.dirname(target);
  if (root !== undefined) {
    const boundary = resolvedRoot(root);
    // Do not let an existing symlinked parent redirect a write outside root.
    const relative = path.relative(boundary, parent);
    let current = boundary;
    for (const component of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, component);
      try {
        if ((await fs.lstat(current)).isSymbolicLink()) throw new Error(`Write path contains a symlink: ${file}`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    const realRoot = await fs.realpath(boundary);
    const realParent = await fs.realpath(parent).catch(() => undefined);
    if (realParent) {
      const escaped = path.relative(realRoot, realParent);
      if (escaped.startsWith('..') || path.isAbsolute(escaped)) throw new Error(`Write path escapes allowed directory: ${file}`);
    }
  }
  if (createDirectories) await fs.mkdir(parent, { recursive: true });
  try {
    if ((await fs.lstat(target)).isSymbolicLink()) throw new Error(`Refusing to replace a symbolic link: ${file}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return { file: target, temporary: path.join(parent, `.${path.basename(target)}.${process.pid}.${crypto.randomUUID()}.tmp`) };
}
/** Validate a root-confined write target without creating directories or files. */
export async function assertSafeWritePath(root: string, file: string): Promise<string> {
  return (await prepareWrite(file, resolvedRoot(root), false)).file;
}
export async function writeAtomic(file: string, content: string, modeOrOptions: number | SafeWriteOptions = 0o600): Promise<void> {
  const options = typeof modeOrOptions === 'number' ? { mode: modeOrOptions } : modeOrOptions;
  const prepared = await prepareWrite(file, options.root);
  try {
    await fs.writeFile(prepared.temporary, content, { flag: 'wx', mode: options.mode ?? 0o600 });
    // rename replaces the directory entry, not the contents of an existing target
    // symlink. prepareWrite rejects symlinks immediately before this operation.
    await fs.rename(prepared.temporary, prepared.file);
  } finally { await fs.rm(prepared.temporary, { force: true }); }
}
export async function writeNew(file: string, content: string, options: SafeWriteOptions = {}): Promise<boolean> {
  const prepared = await prepareWrite(file, options.root);
  try { await fs.writeFile(prepared.file, content, { flag: 'wx', mode: options.mode ?? 0o600 }); return true; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
}
/** Delete only a regular, non-symlink file whose entire path stays below root. */
export async function unlinkSafe(root: string, input: string): Promise<void> {
  const target = await assertSafeReadPath(root, input);
  const info = await fs.lstat(target);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Refusing to delete a non-regular file: ${input}`);
  await fs.unlink(target);
}
export async function listFiles(root: string, options: { extensions?: string[]; ignore?: RegExp; limit?: number } = {}): Promise<string[]> {
  const result: string[] = [], ignore = options.ignore ?? /(^|\/)(node_modules|\.git|dist|coverage|build)(\/|$)/;
  async function walk(dir: string): Promise<void> {
    if (result.length >= (options.limit ?? 10_000)) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name), relative = path.relative(root, absolute).split(path.sep).join('/');
      if (ignore.test(relative) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile() && (!options.extensions || options.extensions.includes(path.extname(entry.name)))) result.push(relative);
      if (result.length >= (options.limit ?? 10_000)) break;
    }
  }
  await walk(root);
  return result.sort();
}
