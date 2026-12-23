interface AdfMark {
  type: string;
  attrs?: Record<string, unknown>;
}

interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: AdfMark[];
  content?: AdfNode[];
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

function text(value: string, marks?: AdfMark[]): AdfNode {
  return marks && marks.length > 0
    ? { type: 'text', text: value, marks }
    : { type: 'text', text: value };
}

function inline(source: string): AdfNode[] {
  const nodes: AdfNode[] = [];
  const pattern = /(`[^`]+`)|\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) nodes.push(text(source.slice(cursor, index)));
    if (match[1]) nodes.push(text(match[1].slice(1, -1), [{ type: 'code' }]));
    else if (match[2] && match[3])
      nodes.push(text(match[2], [{ type: 'link', attrs: { href: match[3] } }]));
    cursor = index + match[0].length;
  }
  if (cursor < source.length) nodes.push(text(source.slice(cursor)));
  if (nodes.length === 0) nodes.push(text(''));
  return nodes;
}

export function markdownToAdf(markdown: string): AdfDoc {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const content: AdfNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.startsWith('```')) {
      const language = line.slice(3).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').startsWith('```')) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      content.push({
        type: 'codeBlock',
        ...(language ? { attrs: { language } } : {}),
        content: [text(body.join('\n'))],
      });
      index += 1;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('|')) {
        const cells = (lines[index] ?? '')
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim());
        if (!cells.every((cell) => /^:?-+:?$/.test(cell))) rows.push(cells);
        index += 1;
      }
      content.push({
        type: 'table',
        content: rows.map((row, rowIndex) => ({
          type: 'tableRow',
          content: row.map((cell) => ({
            type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
            content: [{ type: 'paragraph', content: inline(cell) }],
          })),
        })),
      });
      continue;
    }
    if (line.startsWith('- ')) {
      const items: AdfNode[] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('- ')) {
        items.push({
          type: 'listItem',
          content: [{ type: 'paragraph', content: inline((lines[index] ?? '').slice(2)) }],
        });
        index += 1;
      }
      content.push({ type: 'bulletList', content: items });
      continue;
    }
    const heading = /^(#{1,3}) /.exec(line);
    if (heading?.[1]) {
      content.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: inline(line.slice(heading[1].length + 1)),
      });
      index += 1;
      continue;
    }
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }
    content.push({ type: 'paragraph', content: inline(line) });
    index += 1;
  }
  return { type: 'doc', version: 1, content };
}

function marksToMarkdown(node: AdfNode): string {
  const value = node.text ?? '';
  const link = node.marks?.find((mark) => mark.type === 'link');
  const href = link?.attrs?.href;
  if (typeof href === 'string') return `[${value}](${href})`;
  if (node.marks?.some((mark) => mark.type === 'code')) return `\`${value}\``;
  return value;
}

function nodeToMarkdown(node: AdfNode): string {
  if (node.type === 'text') return marksToMarkdown(node);
  if (node.type === 'paragraph') return (node.content ?? []).map(nodeToMarkdown).join('');
  if (node.type === 'heading') {
    const level = typeof node.attrs?.level === 'number' ? node.attrs.level : 1;
    return `${'#'.repeat(level)} ${(node.content ?? []).map(nodeToMarkdown).join('')}`;
  }
  if (node.type === 'codeBlock') {
    const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
    return `\`\`\`${language}\n${(node.content ?? []).map(nodeToMarkdown).join('')}\n\`\`\``;
  }
  if (node.type === 'bulletList') {
    return (node.content ?? [])
      .map((item) => `- ${(item.content ?? []).map(nodeToMarkdown).join('').trim()}`)
      .join('\n');
  }
  if (node.type === 'table') {
    const rows = (node.content ?? []).map((row) =>
      (row.content ?? []).map((cell) => (cell.content ?? []).map(nodeToMarkdown).join('').trim()),
    );
    if (rows.length === 0) return '';
    const header = rows[0] ?? [];
    const body = rows.slice(1);
    return [
      `| ${header.join(' | ')} |`,
      `| ${header.map(() => '---').join(' | ')} |`,
      ...body.map((row) => `| ${row.join(' | ')} |`),
    ].join('\n');
  }
  if (node.type === 'media' || node.type === 'mediaSingle') {
    const name = node.attrs?.alt ?? node.attrs?.id ?? 'attachment';
    return `Attachment: ${String(name)}`;
  }
  return (node.content ?? []).map(nodeToMarkdown).join('\n');
}

export function adfToMarkdown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const doc = value as Partial<AdfDoc>;
  if (!Array.isArray(doc.content)) return '';
  return doc.content
    .map((node) => nodeToMarkdown(node))
    .filter((part) => part.length > 0)
    .join('\n\n');
}
