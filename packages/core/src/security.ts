const SENSITIVE = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|access-token|refresh-token)$/i;
export function redactHeaders(headers: Record<string, string | string[] | undefined>, extra: string[] = []): Record<string, string | string[]> {
  const sensitive = new Set(extra.map(x => x.toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter((e): e is [string, string | string[]] => e[1] !== undefined).map(([key, value]) => [key, SENSITIVE.test(key) || sensitive.has(key.toLowerCase()) ? '[REDACTED]' : value]));
}
export function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/([?&](?:access_token|api_key|apikey|token|secret|password)=)[^&#\s]+/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z\d._~+/=-]+/gi, '$1 [REDACTED]')
    // Replace complete quoted/unquoted assignment values, not just their prefix.
    .replace(/\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|authorization)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;&}]+)/gi, (_match, prefix: string) => `${prefix}[REDACTED]`);
}
export function redactBody(body: string, fields: string[] = ['password', 'token', 'secret', 'apiKey', 'authorization']): string {
  try { const value: unknown = JSON.parse(body); return JSON.stringify(redactValue(value, new Set(fields.map(f => f.toLowerCase())))); }
  catch { return redactSecrets(body); }
}
function redactValue(value: unknown, fields: Set<string>): unknown {
  if (Array.isArray(value)) return value.map(v => redactValue(v, fields));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fields.has(k.toLowerCase()) ? '[REDACTED]' : redactValue(v, fields)]));
  return value;
}
