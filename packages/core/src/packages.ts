import fs from 'node:fs/promises';
import path from 'node:path';
export interface PackageInfo { name: string; version: string; directory: string; private: boolean }
/** Discover direct workspace package manifests; does not execute package code. */
export async function discoverPackages(root: string): Promise<PackageInfo[]> {
  const directory = path.join(root, 'packages');
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const packages: PackageInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(directory, entry.name, 'package.json');
    try {
      const value = JSON.parse(await fs.readFile(manifest, 'utf8')) as { name?: unknown; version?: unknown; private?: unknown };
      if (typeof value.name !== 'string' || typeof value.version !== 'string') throw new Error(`Invalid package manifest: ${manifest}`);
      packages.push({ name: value.name, version: value.version, directory: path.join(directory, entry.name), private: value.private === true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      if (e instanceof SyntaxError) throw new Error(`Invalid JSON in ${manifest}: ${e.message}`);
      throw e;
    }
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name));
}
