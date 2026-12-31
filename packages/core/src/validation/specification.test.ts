import { describe, expect, it } from 'vitest';
import { validateSpec } from './spec.js';
import {
  parseSpecification,
  renderSpecificationMarkdown,
  validateSpecification,
} from './specification.js';

export const healthSpecification = {
  architect: {
    requirement: {
      id: 'REQ-001',
      statement: 'WHEN a client calls /health THE SYSTEM SHALL return 200.',
      rationale: 'Operators need a liveness check.',
    },
    scope: { inScope: ['GET /health'], outOfScope: ['UI'] },
    interfaceContract: { backend: 'GET /health returns 200 when the service is up.' },
    businessRules: {
      rules: [{ id: 'BR-001', text: 'The health endpoint does not require auth.' }],
    },
    dataModel: { fields: [] },
    nonFunctionalRequirements: { performance: 'Respond within 200 ms.' },
    acceptanceCriteria: {
      criteria: [
        {
          id: 'AC-001',
          given: 'the service is up',
          when: 'a client calls /health',
          then: 'it returns 200',
        },
      ],
    },
    testSpecification: {
      tests: [
        {
          id: 'T-001',
          level: 'integration',
          scenario: 'Call /health on a running service',
          expected: 'HTTP 200',
        },
      ],
    },
    traceability: {
      rows: [
        {
          requirementId: 'REQ-001',
          sections: ['acceptanceCriteria', 'testSpecification'],
          acceptanceIds: ['AC-001'],
          testIds: ['T-001'],
        },
      ],
    },
    openQuestions: [],
  },
  summary: 'Add a health check endpoint that returns 200 when the service is up.',
  requirements: [
    {
      id: 'FR-001',
      priority: 'P0',
      kind: 'behavioral',
      statement: 'WHEN a client calls /health THE SYSTEM SHALL return 200.',
    },
  ],
  nonGoals: ['UI'],
  requestCoverage: [{ id: 'RI-001', requirementIds: ['FR-001'] }],
  testIntent: ['Verify GET /health returns 200.'],
};

describe('specification parser', () => {
  it('accepts write-specification JSON and renders a pipeline spec', () => {
    const parsed = parseSpecification(JSON.stringify(healthSpecification));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(validateSpecification(parsed.data).ok).toBe(true);
    const markdown = renderSpecificationMarkdown(parsed.data);
    expect(validateSpec(markdown).ok).toBe(true);
    expect(markdown).toContain('### REQ-001');
    expect(markdown).toContain(
      'Given the service is up, When a client calls /health, Then it returns 200.',
    );
    expect(markdown).toContain('# Open Questions\nNone.');
  });

  it('rejects a reply that is not specification JSON', () => {
    expect(parseSpecification('# Overview\nNope.').ok).toBe(false);
  });
});
