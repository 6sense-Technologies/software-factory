import { z } from 'zod';

const SECTIONS = [
  'Overview',
  'Requirements',
  'Constraints',
  'Out of Scope',
  'Affected Components',
  'Risks',
  'Open Questions',
] as const;

export const inputCheckSchema = z.object({
  sufficient: z.boolean(),
  missing: z.array(z.string()),
  questions: z.array(z.string()),
  risk: z.enum(['low', 'medium', 'high']),
});

export type InputCheckOutput = z.infer<typeof inputCheckSchema>;

function jsonObject(text: string): unknown {
  const withoutFence = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  const body = start >= 0 && end > start ? withoutFence.slice(start, end + 1) : withoutFence;
  return JSON.parse(body) as unknown;
}

export function parseInputCheck(
  text: string,
): { ok: true; data: InputCheckOutput } | { ok: false; reason: string } {
  let value: unknown;
  try {
    value = jsonObject(text);
  } catch {
    return { ok: false, reason: 'invalid input-check json' };
  }
  if (value && typeof value === 'object' && 'risk' in value && typeof value.risk === 'string') {
    value = { ...value, risk: value.risk.toLowerCase() };
  }
  const parsed = inputCheckSchema.safeParse(value);
  if (!parsed.success) return { ok: false, reason: 'invalid input-check output' };
  return { ok: true, data: parsed.data };
}

export const testReportSchema = z
  .object({
    results: z.array(
      z
        .object({
          requirementId: z.string(),
          criterion: z.string(),
          tests: z.array(z.string()),
          result: z.enum(['pass', 'fail', 'flaky', 'skipped']),
        })
        .strict(),
    ),
    specIssue: z.boolean().optional(),
    summary: z.string(),
  })
  .strict();

export type TestReport = z.infer<typeof testReportSchema>;

export function parseTestReport(
  text: string,
): { ok: true; data: TestReport } | { ok: false; reason: string } {
  let value: unknown;
  try {
    value = jsonObject(text);
  } catch {
    return { ok: false, reason: 'invalid test report json' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'invalid test report' };
  }
  const record = value as Record<string, unknown>;
  const results = Array.isArray(record.results)
    ? record.results.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const row = item as Record<string, unknown>;
        return {
          requirementId: row.requirementId,
          criterion: row.criterion,
          tests: row.tests,
          result: typeof row.result === 'string' ? row.result.toLowerCase() : row.result,
        };
      })
    : record.results;
  const parsed = testReportSchema.safeParse({
    results,
    summary: record.summary,
    ...(typeof record.specIssue === 'boolean' ? { specIssue: record.specIssue } : {}),
  });
  if (!parsed.success) return { ok: false, reason: 'invalid test report' };
  return { ok: true, data: parsed.data };
}

export interface SpecValidation {
  ok: boolean;
  errors: string[];
}

export function normalizeSpecMarkdown(markdown: string): string {
  let next = markdown.replace(/\r\n/g, '\n');
  for (const section of SECTIONS) {
    const heading = new RegExp(`^#{1,3}\\s*${section}\\s*$`, 'im');
    const plain = new RegExp(`^${section}\\s*$`, 'im');
    next = next.replace(heading, `# ${section}`).replace(plain, `# ${section}`);
  }
  next = next.replace(/^#{0,3}\s*(REQ-\d+)\b(.*)$/gim, '### $1$2');
  return next;
}

export function extractOpenQuestions(markdown: string): string[] {
  const match = /^# Open Questions\s*$/m.exec(markdown);
  if (!match) return [];
  const rest = markdown.slice((match.index ?? 0) + match[0].length);
  const next = /^# /m.exec(rest);
  const body = (next ? rest.slice(0, next.index) : rest).trim();
  if (body.length === 0) return [];
  if (/^(none|n\/a|no open questions)\.?$/i.test(body)) return [];
  if (/^answered\b/i.test(body)) return [];
  return body
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length > 0 && !/^(none|n\/a)\.?$/i.test(line));
}

export function applyOpenQuestionAnswers(markdown: string, answers: string): string {
  const match = /^# Open Questions\s*$/m.exec(markdown);
  const answered = `Answered:\n${answers.trim()}`;
  if (!match) return `${markdown.trim()}\n\n# Open Questions\n${answered}\n`;
  const start = (match.index ?? 0) + match[0].length;
  const rest = markdown.slice(start);
  const next = /^# /m.exec(rest);
  const after = next ? rest.slice(next.index) : '';
  return `${markdown.slice(0, start)}\n${answered}\n${after}`.trimEnd() + '\n';
}

export function validateSpec(markdown: string, maxChars = 100_000): SpecValidation {
  const errors: string[] = [];
  if (markdown.length === 0 || markdown.length > maxChars)
    errors.push('spec size is out of bounds');
  for (const section of SECTIONS) {
    const match = new RegExp(`^# ${section}\\s*$`, 'm').exec(markdown);
    if (!match) {
      errors.push(`missing section ${section}`);
      continue;
    }
    const rest = markdown.slice((match.index ?? 0) + match[0].length);
    const next = /^# /m.exec(rest);
    const body = (next ? rest.slice(0, next.index) : rest).trim();
    if (body.length === 0) errors.push(`empty section ${section}`);
  }
  const ids = [...markdown.matchAll(/^###\s+(REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b.*$/gm)].map(
    (match) => match[1] ?? '',
  );
  if (ids.length === 0) errors.push('no requirements');
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) errors.push(`duplicate requirement ${id}`);
    seen.add(id);
    const block = markdown.split(`### ${id}`)[1] ?? '';
    const untilNext = block.split(/^###\s+REQ-/m)[0] ?? '';
    const plain = untilNext.replace(/[*_`]/g, '');
    if (!/Given\b[\s\S]+?\bWhen\b[\s\S]+?\bThen\b/.test(plain)) {
      errors.push(`${id} needs a Given/When/Then acceptance criterion`);
    }
  }
  return { ok: errors.length === 0, errors };
}
