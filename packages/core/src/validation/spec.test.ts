import { describe, expect, it } from 'vitest';
import {
  applyOpenQuestionAnswers,
  extractOpenQuestions,
  normalizeSpecMarkdown,
  parseInputCheck,
  parseTestReport,
  validateSpec,
} from './spec.js';

const good = `# Overview
Add health.

# Requirements
### REQ-001 Health
Given the service is up, When a client calls /health, Then it returns 200.

# Constraints
None.

# Out of Scope
UI.

# Affected Components
src/health.ts

# Risks
Low.

# Open Questions
None.
`;

describe('input check parser', () => {
  it('reads a fenced object and ignores extra keys', () => {
    const parsed = parseInputCheck(
      '```json\n{"sufficient": true, "missing": [], "questions": [], "risk": "Low", "notes": "ok"}\n```',
    );
    expect(parsed).toEqual({
      ok: true,
      data: { sufficient: true, missing: [], questions: [], risk: 'low' },
    });
  });

  it('rejects a reply that is not the input-check object', () => {
    const prose = parseInputCheck('not json');
    const wrong = parseInputCheck('{"sufficient":"yes"}');
    expect(prose.ok).toBe(false);
    expect(wrong.ok).toBe(false);
    if (!prose.ok) expect(prose.reason).toBe('invalid input-check json');
    if (!wrong.ok) expect(wrong.reason).toBe('invalid input-check output');
  });
});

describe('test report parser', () => {
  it('reads fenced JSON and drops extra keys', () => {
    const parsed = parseTestReport(
      'Summary follows.\n```json\n{"results":[{"requirementId":"REQ-001","criterion":"Given up, When /health, Then 200","tests":["test/health.spec.ts"],"result":"Pass","note":"ok"}],"summary":"met","extra":true}\n```',
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.results[0]?.result).toBe('pass');
      expect(parsed.data.summary).toBe('met');
    }
  });
});

describe('spec validator', () => {
  it('accepts a complete spec and rejects structural problems', () => {
    expect(validateSpec(good).ok).toBe(true);
    const missing = good.replace(
      '### REQ-001 Health\nGiven the service is up, When a client calls /health, Then it returns 200.\n',
      '',
    );
    expect(validateSpec(missing).ok).toBe(false);
    const duplicate = good.replace(
      '### REQ-001 Health',
      '### REQ-001 Health\nGiven a, When b, Then c.\n### REQ-001 Again',
    );
    expect(validateSpec(duplicate).errors.join(' ')).toContain('duplicate');
    expect(validateSpec(good.replace('# Risks\nLow.', '# Risks\n')).errors.join(' ')).toContain(
      'empty section',
    );
    const listed = good.replace(
      'Given the service is up, When a client calls /health, Then it returns 200.',
      '- **Given** the service is up,\n- **When** a client calls /health,\n- **Then** it returns 200.',
    );
    expect(validateSpec(listed).ok).toBe(true);
  });

  it('normalizes plain headings and reads open questions', () => {
    const plain = good.replace(/^# /gm, '');
    expect(validateSpec(normalizeSpecMarkdown(plain)).ok).toBe(true);
    expect(extractOpenQuestions(good)).toEqual([]);
    const asked = good.replace('# Open Questions\nNone.', '# Open Questions\n- Which screen comes next?');
    expect(extractOpenQuestions(asked)).toEqual(['Which screen comes next?']);
    expect(extractOpenQuestions(applyOpenQuestionAnswers(asked, 'Show the dashboard.'))).toEqual([]);
  });
});
