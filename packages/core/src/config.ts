import path from 'node:path';
import { z } from 'zod';
import { readText } from './fs.js';
import { exists } from './fs.js';

export const configSchema = z.object({
  version: z.literal(1),
  general: z.object({ output: z.enum(['human', 'json', 'markdown']).default('human'), failOnHighRisk: z.boolean().default(false) }).default({ output: 'human', failOnHighRisk: false }),
  diffDoctor: z.object({ baseBranch: z.string().default('main'), severityThreshold: z.enum(['low', 'medium', 'high', 'critical']).default('medium') }).default({ baseBranch: 'main', severityThreshold: 'medium' }),
  yagni: z.object({ enabled: z.boolean().default(true) }).default({ enabled: true }),
  seatbelt: z.object({ enabled: z.boolean().default(true), mode: z.enum(['audit', 'enforce']).default('audit') }).default({ enabled: true, mode: 'audit' }),
  secretGuard: z.object({ enabled: z.boolean().default(true), exclusions: z.array(z.string()).default([]), suppressions: z.array(z.string()).default([]) }).default({ enabled: true, exclusions: [], suppressions: [] }),
  scopeGuard: z.object({ enabled: z.boolean().default(true), allow: z.array(z.string()).default([]) }).default({ enabled: true, allow: [] }),
  complexity: z.object({ maxComplexity: z.number().int().positive().default(10), maxNesting: z.number().int().positive().default(4), maxLines: z.number().int().positive().default(80), maxParameters: z.number().int().positive().default(5) }).default({ maxComplexity: 10, maxNesting: 4, maxLines: 80, maxParameters: 5 }),
  onboarding: z.object({ version: z.literal(1), utilities: z.array(z.enum(['diff-doctor', 'handoff', 'yagni-police', 'test-me-maybe', 'breadcrumbs'])).default(['diff-doctor', 'handoff', 'yagni-police', 'test-me-maybe', 'breadcrumbs']) }).default({ version: 1, utilities: ['diff-doctor', 'handoff', 'yagni-police', 'test-me-maybe', 'breadcrumbs'] }),
  exclusions: z.array(z.string()).default(['node_modules/**', 'dist/**'])
}).strict();
export type CraftKitConfig = z.infer<typeof configSchema>;
export const defaultConfig: CraftKitConfig = configSchema.parse({ version: 1 });
export async function loadConfig(cwd = process.cwd()): Promise<CraftKitConfig> {
  const file = path.join(cwd, '.craftkitrc.json');
  if (!(await exists(file))) return defaultConfig;
  let raw: unknown;
  try { raw = JSON.parse(await readText(cwd, '.craftkitrc.json', 100_000)); }
  catch (e) { throw new Error(`Invalid .craftkitrc.json: ${e instanceof Error ? e.message : String(e)}`); }
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Invalid .craftkitrc.json: ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}
export function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\0/g, '.*');
  return new RegExp(`^${escaped}$`);
}
