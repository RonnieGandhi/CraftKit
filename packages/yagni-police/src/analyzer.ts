import { parseUnifiedDiff, report, type Finding, type RiskReport, type SourceLocation } from '@craftkit/core';

interface AddedLine { text: string; line: number }
interface Segment { lines: AddedLine[]; text: string }
interface FunctionBlock {
  name: string;
  parameters: string;
  body: string;
  bodyStart: number;
  parameterLine: number;
  declaration: string;
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|java|cs|go|rs|py|rb|php|swift|kt|kts|scala)$/i;
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?)$/i;
const FUTURE_NOTE = /\b(?:for|reserved for|kept for)\s+(?:the\s+)?future\b|\bfuture[\s-]+(?:use|proof(?:ing)?|expansion|extensibility)\b|\bnot\s+(?:currently\s+|yet\s+)?used\b|\bwill\s+be\s+used\s+(?:later|soon)\b|\bjust\s+in\s+case\b/i;
const PLACEHOLDER = /\bthrow\s+new\s+(?:Error|Error\.|NotImplementedError)\s*\(\s*['"`](?:not implemented|unimplemented|coming soon|todo)\b/i;
const COMMENTED_SCRIPT = /^\s*\/\/\s*(?:(?:export\s+|default\s+|async\s+)*(?:const|let|var|function|class|interface|type|enum)\s+[A-Za-z_$]|import\s+[\w{'"]|return(?:\s|\()|(?:if|for|while|switch|catch)\s*\(|console\.[A-Za-z_$]+\s*\(|[A-Za-z_$][\w$]*(?:\.[\w$]+)*\s*=[^=])/;
const COMMENTED_OTHER = /^\s*#\s*(?:(?:async\s+)?def\s+[A-Za-z_]|class\s+[A-Za-z_]|(?:from\s+\S+\s+)?import\s+|return(?:\s|$)|(?:if|for|while)\s+[^:]+:|print\s*\(|[A-Za-z_]\w*\s*=[^=])/;

/**
 * Analyze added lines in a unified diff. This intentionally uses local textual
 * evidence only; it does not infer repository-wide reachability or intent.
 */
export function analyzeYagni(text: string): RiskReport {
  const files = parseUnifiedDiff(text.replace(/\r\n?/g, '\n'));
  const findings: Finding[] = [];
  for (const file of files) {
    if (file.kind === 'deleted' || file.binary || file.path === '/dev/null' || !CODE_FILE.test(file.path)) continue;
    const additions = file.additions.map(line => ({ text: line.content, line: line.line }));
    findings.push(...findCommentedCode(file.path, additions));
    findings.push(...findFutureNotes(file.path, additions));
    findings.push(...findPlaceholders(file.path, additions));
    if (!SCRIPT_FILE.test(file.path)) continue;
    const segments = addedSegments(additions);
    findings.push(...findUnusedTypeParameters(file.path, segments));
    for (const segment of segments) {
      const functions = extractFunctions(segment);
      for (const fn of functions) {
        findings.push(...findUnusedParameters(file.path, fn));
        findings.push(...findUnusedLocals(file.path, segment, fn));
        if (!fn.body.trim()) findings.push(makeFinding('yagni/empty-implementation', 'Added empty implementation', file.path, fn.parameterLine, `The added function “${fn.name}” has an empty body. Empty handlers and extension points can be speculative surface area.`, fn.declaration, 'Remove the function until behavior is required, or implement the current requirement.'));
      }
    }
  }
  findings.sort(compareFindings);
  const limitations = [
    'Heuristics inspect only added, non-binary diff lines; surrounding files, callers, runtime behavior, and requirement documents were not reviewed.',
    'A finding is a review prompt, not proof that code is unused or safe to delete. Public APIs, reflection, dependency injection, and side effects need human verification.',
    'Absence of findings does not establish that the change follows YAGNI.'
  ];
  if (!files.length) limitations.unshift('No parseable unified-diff file entries were found; no code was analyzed.');
  return report('yagni-police', findings, limitations, findings.length
    ? `${findings.length} YAGNI heuristic finding${findings.length === 1 ? '' : 's'} in added diff lines.`
    : 'No YAGNI heuristic findings in the added diff lines; this is not a semantic design review.');
}

function addedSegments(lines: AddedLine[]): Segment[] {
  const segments: Segment[] = [];
  let current: AddedLine[] = [];
  let previous = -2;
  for (const line of lines) {
    if (line.line !== previous + 1 && current.length) {
      segments.push(toSegment(current));
      current = [];
    }
    current.push(line);
    previous = line.line;
  }
  if (current.length) segments.push(toSegment(current));
  return segments;
}

function toSegment(lines: AddedLine[]): Segment { return { lines, text: lines.map(line => line.text).join('\n') }; }

function findCommentedCode(file: string, lines: AddedLine[]): Finding[] {
  const pattern = SCRIPT_FILE.test(file) ? COMMENTED_SCRIPT : COMMENTED_OTHER;
  return lines.filter(line => pattern.test(line.text)).map(line => makeFinding(
    'yagni/commented-out-code', 'Added commented-out code', file, line.line,
    'The change adds code inside a comment rather than executable behavior. Version control already preserves removed implementations.',
    line.text, 'Remove the commented-out implementation; keep an explanatory comment only if it documents a current constraint.'
  ));
}

function findFutureNotes(file: string, lines: AddedLine[]): Finding[] {
  return lines.filter(line => /^\s*(?:\/\/|#|\/\*+|\*)/.test(line.text) && FUTURE_NOTE.test(line.text)).map(line => makeFinding(
    'yagni/speculative-marker', 'Explicitly speculative addition', file, line.line,
    'An added comment describes code as future-facing, not currently used, or “just in case”. That is direct textual evidence worth checking against the current requirement.',
    line.text, 'Confirm a current caller and requirement; otherwise defer the speculative code.'
  ));
}

function findPlaceholders(file: string, lines: AddedLine[]): Finding[] {
  return lines.filter(line => PLACEHOLDER.test(line.text)).map(line => makeFinding(
    'yagni/placeholder', 'Added placeholder implementation', file, line.line,
    'The added path explicitly reports that it is not implemented. An unimplemented extension point may be unnecessary API surface.',
    line.text, 'Defer the path until needed, or implement and test the behavior required now.'
  ));
}

function extractFunctions(segment: Segment): FunctionBlock[] {
  const text = segment.text;
  const functions: FunctionBlock[] = [];
  const declaration = /(?:^|\n)([ \t]*)(?:(?:export|default|async|static|public|protected|private|override)\s+)*(?:function\s+)?([A-Za-z_$][\w$]*)\s*(?:<([^<>\n]+)>)?\s*\(([^()]*)\)\s*(?::[^{=\n]+)?\s*(?:=>)?\s*\{/g;
  const excluded = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'constructor']);
  let match: RegExpExecArray | null;
  while ((match = declaration.exec(text))) {
    const name = match[2];
    if (!name || excluded.has(name)) continue;
    const parameters = match[4] ?? '';
    const openBrace = declaration.lastIndex - 1;
    const closeBrace = matchingBrace(text, openBrace);
    if (closeBrace < 0) continue;
    const parameterLine = lineAt(segment, match.index + match[0].indexOf('('));
    functions.push({ name, parameters, body: text.slice(openBrace + 1, closeBrace), bodyStart: openBrace + 1, parameterLine, declaration: compact(text.slice(match.index, openBrace + 1)) });
    declaration.lastIndex = openBrace + 1;
  }

  const arrow = /(?:^|\n)[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\(([^()]*)\)|([A-Za-z_$][\w$]*))\s*=>\s*([^;\n]+)/g;
  while ((match = arrow.exec(text))) {
    const body = match[4]?.trim() ?? '';
    if (body.startsWith('{')) continue;
    const name = match[1];
    if (!name) continue;
    functions.push({ name, parameters: match[2] ?? match[3] ?? '', body, bodyStart: match.index, parameterLine: lineAt(segment, match.index), declaration: compact(match[0]) });
  }
  return functions;
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = open; i < text.length; i++) {
    const char = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '/' && next === '/') { const end = text.indexOf('\n', i + 2); if (end < 0) return -1; i = end; continue; }
    if (char === '/' && next === '*') { const end = text.indexOf('*/', i + 2); if (end < 0) return -1; i = end + 1; continue; }
    if (char === '{') depth++;
    if (char === '}' && --depth === 0) return i;
  }
  return -1;
}

function findUnusedParameters(file: string, fn: FunctionBlock): Finding[] {
  if (!fn.body.trim()) return [];
  const findings: Finding[] = [];
  for (const parameter of splitParameters(fn.parameters)) {
    const match = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)\s*\??\s*(?::|=|$)/.exec(parameter.trim());
    const name = match?.[1];
    if (!name || name.startsWith('_') || new RegExp(`\\b${escapeRegExp(name)}\\b`).test(fn.body)) continue;
    findings.push(makeFinding('yagni/unused-parameter', 'Added parameter is unused in its added body', file, fn.parameterLine,
      `Parameter “${name}” of “${fn.name}” does not appear in the added implementation. This may be speculative option surface; interfaces and required signatures still need verification.`,
      parameter.trim(), `If no contract requires “${name}”, remove it and update callers. Prefixing alone does not remove unnecessary API surface.`));
  }
  return findings;
}

function findUnusedLocals(file: string, segment: Segment, fn: FunctionBlock): Finding[] {
  const findings: Finding[] = [];
  const declaration = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=/g;
  let match: RegExpExecArray | null;
  while ((match = declaration.exec(fn.body))) {
    const name = match[1];
    if (!name || name.startsWith('_')) continue;
    const occurrences = fn.body.match(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g'))?.length ?? 0;
    if (occurrences !== 1) continue;
    findings.push(makeFinding('yagni/unused-local', 'Added local variable is never read', file, lineAt(segment, fn.bodyStart + match.index),
      `Local “${name}” in “${fn.name}” occurs only at its declaration within the added implementation.`, match[0],
      'Remove the unused binding after checking the initializer for side effects; evaluate a needed initializer without assigning it.'));
  }
  return findings;
}

function findUnusedTypeParameters(file: string, segments: Segment[]): Finding[] {
  const findings: Finding[] = [];
  for (const segment of segments) {
    const declaration = /\b(?:function|class|interface|type)\s+([A-Za-z_$][\w$]*)\s*<([^<>\n]+)>/g;
    let match: RegExpExecArray | null;
    while ((match = declaration.exec(segment.text))) {
      const declarationName = match[1] ?? 'declaration';
      for (const parameter of splitParameters(match[2] ?? '')) {
        const name = /^([A-Za-z_$][\w$]*)\b/.exec(parameter.trim())?.[1];
        if (!name) continue;
        const occurrences = segment.text.match(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g'))?.length ?? 0;
        if (occurrences !== 1) continue;
        findings.push(makeFinding('yagni/unused-type-parameter', 'Generic type parameter is unused', file, lineAt(segment, match.index),
          `Type parameter “${name}” on “${declarationName}” occurs only in its declaration in this added segment. It adds generic API surface without describing a type relationship.`,
          compact(match[0]), `Remove “${name}” unless a current type contract requires it.`));
      }
    }
  }
  return findings;
}

function splitParameters(parameters: string): string[] {
  const parts: string[] = [];
  let start = 0, depth = 0;
  for (let i = 0; i < parameters.length; i++) {
    const char = parameters[i];
    if (char === '<' || char === '(' || char === '[' || char === '{') depth++;
    else if (char === '>' || char === ')' || char === ']' || char === '}') depth--;
    else if (char === ',' && depth === 0) { parts.push(parameters.slice(start, i)); start = i + 1; }
  }
  parts.push(parameters.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

function lineAt(segment: Segment, offset: number): number {
  const index = segment.text.slice(0, offset).split('\n').length - 1;
  return segment.lines[index]?.line ?? segment.lines[0]?.line ?? 1;
}

function makeFinding(id: string, title: string, file: string, line: number, message: string, evidence: string, suggestion: string): Finding {
  const location: SourceLocation = { file, line };
  return { id, title, severity: 'low', message, evidence: compact(evidence), suggestion, location, confidence: 'heuristic' };
}

function compact(value: string): string {
  const result = value.replace(/\s+/g, ' ').trim();
  return result.length > 240 ? `${result.slice(0, 237)}...` : result;
}
function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function compareFindings(a: Finding, b: Finding): number {
  const file = (a.location?.file ?? '').localeCompare(b.location?.file ?? '');
  return file || (a.location?.line ?? 0) - (b.location?.line ?? 0) || a.id.localeCompare(b.id) || (a.evidence ?? '').localeCompare(b.evidence ?? '');
}
