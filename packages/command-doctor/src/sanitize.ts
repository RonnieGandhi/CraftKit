// Control characters are intentional here: ANSI styling must not enter reports.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g;
const PRIVATE_KEY = /-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/gi;
const URL_CREDENTIALS = /\b([a-z][a-z\d+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi;
const AUTHORIZATION = /\b(Bearer|Basic)\s+[A-Za-z\d._~+/=-]+/gi;
const ASSIGNMENT = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|_?auth(?:orization|token)?|token|password|passwd|secret|cookie|session|credential(?:s)?)(["']?\s*[:=]\s*)(["']?)[^\s,"';}]+/gi;
const CLI_SECRET = /((?:--(?:api[-_]?key|auth(?:orization)?|token|password|passwd|secret|credential(?:s)?))\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi;
const INLINE_CLI_SECRET = /(--(?:api[-_]?key|auth(?:orization)?|token|password|passwd|secret|credential(?:s)?)=)[^\s]+/gi;
const COMMON_TOKEN = /\b(?:gh[pousr]_[A-Za-z\d]{20,}|github_pat_[A-Za-z\d_]{20,}|npm_[A-Za-z\d]{20,}|sk-[A-Za-z\d_-]{16,}|AKIA[A-Z\d]{16})\b/g;
const JWT = /\beyJ[A-Za-z\d_-]{8,}\.[A-Za-z\d_-]{8,}\.[A-Za-z\d_-]{8,}\b/g;

/** Redact common credentials before any user-controlled text is returned. */
export function sanitizeText(text: string): string {
  return text
    .replace(ANSI, '')
    .replace(/\0/g, '[NUL]')
    .replace(PRIVATE_KEY, '[REDACTED PRIVATE KEY]')
    .replace(AUTHORIZATION, '$1 [REDACTED]')
    .replace(ASSIGNMENT, match => {
      const separator = match.search(/[:=]/);
      return `${match.slice(0, separator + 1)}[REDACTED]`;
    })
    .replace(URL_CREDENTIALS, '$1[REDACTED]@')
    .replace(CLI_SECRET, '$1[REDACTED]')
    .replace(INLINE_CLI_SECRET, '$1[REDACTED]')
    .replace(COMMON_TOKEN, '[REDACTED]')
    .replace(JWT, '[REDACTED]');
}

export function excerpt(text: string, maximum = 240): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maximum) return collapsed;
  return `${collapsed.slice(0, maximum - 1)}…`;
}
