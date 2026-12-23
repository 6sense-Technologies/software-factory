import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { adfToMarkdown, markdownToAdf } from './adf.js';

const fixture = readFileSync(
  fileURLToPath(new URL('../../../../test/fixtures/jira-rich.md', import.meta.url)),
  'utf8',
);

describe('jira ADF', () => {
  it('round-trips headings, code, links, lists, tables, and attachments', () => {
    const adf = markdownToAdf(fixture);
    const markdown = adfToMarkdown(adf);
    expect(markdown).toContain('# Health check');
    expect(markdown).toContain('[docs](https://example.com/docs)');
    expect(markdown).toContain('const ok = true');
    expect(markdown).toContain('| status | code |');
    expect(markdown).toContain('- returns 200');
    const withMedia = adfToMarkdown({
      type: 'doc',
      version: 1,
      content: [{ type: 'media', attrs: { alt: 'diagram.png' } }],
    });
    expect(withMedia).toContain('Attachment: diagram.png');
  });
});
