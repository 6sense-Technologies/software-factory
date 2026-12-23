import { describe, expect, it } from 'vitest';
import { formatDoctor, runDoctor } from './doctor.js';

describe('factory doctor', () => {
  it('reports each connection and the missing credential', async () => {
    const report = await runDoctor({
      database: async () => {},
      jira: async () => {
        throw new Error('set JIRA_API_TOKEN and confirm the bot can read the project');
      },
      pricing: async () => {
        throw new Error('add LLM_MODEL_STRONG to config/pricing.yaml');
      },
    });
    expect(report.ok).toBe(false);
    const text = formatDoctor(report);
    expect(text).toContain('PASS database');
    expect(text).toContain('FAIL jira: set JIRA_API_TOKEN');
    expect(text).toContain('FAIL pricing');
  });
});
