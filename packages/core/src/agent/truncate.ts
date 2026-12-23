import type { LlmMessage } from '../ports/llm.js';

export function truncateMiddle(
  text: string,
  maxChars: number,
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const markerBudget = 48;
  const body = Math.max(0, maxChars - markerBudget);
  const head = Math.ceil(body / 2);
  const tail = Math.floor(body / 2);
  const omitted = text.length - head - tail;
  return {
    text: `${text.slice(0, head)}\n...[truncated ${omitted} chars]...\n${text.slice(-tail)}`,
    truncated: true,
  };
}

export function compactMessages(messages: LlmMessage[], keep = 40): LlmMessage[] {
  if (messages.length <= keep + 1) return messages;
  const task = messages[0];
  if (!task) return messages;
  let start = Math.max(1, messages.length - keep);
  while (start > 1 && messages[start]?.toolCallId) start -= 1;
  const recent = messages.slice(start);
  const omitted = messages.length - 1 - recent.length;
  return [
    task,
    { role: 'user', content: `[${omitted} earlier tool results omitted after compaction]` },
    ...recent,
  ];
}

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
}
